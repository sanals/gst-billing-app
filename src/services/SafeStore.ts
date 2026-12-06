/**
 * SafeStore - the only safe way to do "read, change, write back" on AsyncStorage.
 *
 * Why this exists: the old services read a list with a getter that swallowed every
 * error and returned an empty list, then pushed one item and wrote the list back.
 * One failed read therefore replaced the whole stored list with a single item.
 *
 * Rules:
 *  - `readJsonStrict` THROWS when the read fails or the stored text is damaged.
 *    Anything that is going to write back must use it.
 *  - `withLock` runs read-modify-write sections one at a time per key, so two saves
 *    started together cannot overwrite each other (or hand out the same number).
 *  - `RecordStore` keeps one storage row per record. Adding a record never rewrites
 *    the others, and no row can grow past Android's ~2 MB per-row read limit.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export class StorageReadError extends Error {
  constructor(key: string, cause?: unknown) {
    super(
      `Could not read saved data (${key}). Nothing was changed. Please close the app and try again.` +
        (cause instanceof Error && cause.message ? ` [${cause.message}]` : '')
    );
    this.name = 'StorageReadError';
  }
}

export class StorageDamagedError extends Error {
  constructor(key: string) {
    super(
      `Saved data (${key}) is damaged and could not be read. Nothing was changed. ` +
        'A copy of the damaged data was kept on this phone.'
    );
    this.name = 'StorageDamagedError';
  }
}

const locks = new Map<string, Promise<unknown>>();

/** Runs `task` after every earlier task queued under the same name has finished. */
export function withLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(name) || Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.then(
    () => undefined,
    () => undefined
  );
  locks.set(name, tail);
  tail.then(() => {
    if (locks.get(name) === tail) locks.delete(name);
  });
  return run;
}

/** Keeps a copy of text that could not be parsed, so it can still be rescued by hand. */
async function keepDamagedCopy(key: string, raw: string): Promise<void> {
  try {
    await AsyncStorage.setItem(`${key}__damaged_${Date.now()}`, raw);
  } catch (error) {
    console.error(`SafeStore: could not keep a copy of damaged ${key}`, error);
  }
}

/**
 * Reads and parses a JSON value. Returns `fallback` only when nothing is stored.
 * Throws StorageReadError / StorageDamagedError otherwise.
 */
export async function readJsonStrict<T>(
  key: string,
  fallback: T,
  isValid: (value: unknown) => boolean = () => true
): Promise<T> {
  let raw: string | null;
  try {
    raw = await AsyncStorage.getItem(key);
  } catch (error) {
    console.error(`SafeStore: read failed for ${key}`, error);
    throw new StorageReadError(key, error);
  }
  if (raw === null || raw === undefined) {
    return fallback;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    await keepDamagedCopy(key, raw);
    throw new StorageDamagedError(key);
  }
  if (parsed === null || !isValid(parsed)) {
    await keepDamagedCopy(key, raw);
    throw new StorageDamagedError(key);
  }
  return parsed as T;
}

/** Reads a JSON value for display only: any problem gives `fallback`. Never use before a write. */
export async function readJsonLenient<T>(
  key: string,
  fallback: T,
  isValid: (value: unknown) => boolean = () => true
): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw === null || raw === undefined) return fallback;
    const parsed = JSON.parse(raw);
    return parsed !== null && isValid(parsed) ? (parsed as T) : fallback;
  } catch (error) {
    console.error(`SafeStore: lenient read failed for ${key}`, error);
    return fallback;
  }
}

export async function writeJson(key: string, value: unknown): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

export const isArray = (value: unknown): boolean => Array.isArray(value);
export const isPlainObject = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

interface StoredRecord {
  id: string;
  createdAt?: string;
}

/**
 * One storage row per record, under `${prefix}${id}`.
 * `legacyKey` is the old single-row JSON array; it is moved over once, and only
 * removed after every record has been written to its own row.
 */
export class RecordStore<T extends StoredRecord> {
  constructor(
    private readonly prefix: string,
    private readonly legacyKey: string,
    private readonly label: string
  ) {}

  private keyFor(id: string): string {
    return `${this.prefix}${id}`;
  }

  /**
   * Moves the old single-row list into one row per record. Runs before every
   * operation; once the old list is gone it costs one read of a missing key.
   * If it fails part-way the old list is still intact and the next call tries again.
   */
  private migrate(): Promise<void> {
    return withLock(this.legacyKey, async () => {
        const legacy = await readJsonStrict<T[] | null>(this.legacyKey, null, isArray);
        if (legacy === null) return;

        // Rows already present: normally none. They exist only if an earlier upgrade
        // wrote the rows but stopped before removing the old list.
        const existingKeys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(this.prefix));
        const existing = new Map<string, string | null>(
          existingKeys.length > 0 ? await AsyncStorage.multiGet(existingKeys) : []
        );
        const pairs: [string, string][] = [];
        const used = new Set<string>();
        legacy.forEach((record, index) => {
          if (!record || typeof record !== 'object') return;
          const id = String(record.id ?? '').trim() || `legacy-${index}`;
          // Two old records with the same id must both survive, but a record that
          // was already moved over must not be copied a second time.
          let unique = id;
          let n = 1;
          for (;;) {
            const text = JSON.stringify({ ...record, id: unique });
            const key = this.keyFor(unique);
            if (!used.has(unique) && existing.get(key) === text) {
              used.add(unique);
              return; // already moved
            }
            if (!used.has(unique) && !existing.has(key)) {
              used.add(unique);
              pairs.push([key, text]);
              return;
            }
            unique = `${id}-${++n}`;
          }
        });

        if (pairs.length > 0) {
          await AsyncStorage.multiSet(pairs);
          const written = new Set(
            (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(this.prefix))
          );
          const missing = pairs.filter(([k]) => !written.has(k));
          if (missing.length > 0) {
            throw new Error(`${this.label}: ${missing.length} records were not written during upgrade`);
          }
        }
        await AsyncStorage.removeItem(this.legacyKey);
        console.log(`${this.label}: moved ${pairs.length} records to one row each`);
    });
  }

  /** Every record, oldest first. Throws if storage cannot be read. A damaged row is skipped, not fatal. */
  async getAll(): Promise<T[]> {
    await this.migrate();
    let rows: readonly [string, string | null][];
    try {
      const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(this.prefix));
      rows = keys.length > 0 ? await AsyncStorage.multiGet(keys) : [];
    } catch (error) {
      console.error(`${this.label}: read failed`, error);
      throw new StorageReadError(this.label, error);
    }
    const records: T[] = [];
    for (const [key, raw] of rows) {
      if (!raw) continue;
      try {
        const record = JSON.parse(raw);
        if (record && typeof record === 'object') records.push(record as T);
      } catch (error) {
        console.error(`${this.label}: skipping damaged row ${key}`);
      }
    }
    return records.sort((a, b) => {
      const at = Date.parse(a.createdAt || '') || 0;
      const bt = Date.parse(b.createdAt || '') || 0;
      return at - bt || String(a.id).localeCompare(String(b.id));
    });
  }

  async getById(id: string): Promise<T | null> {
    await this.migrate();
    let raw: string | null;
    try {
      raw = await AsyncStorage.getItem(this.keyFor(id));
    } catch (error) {
      throw new StorageReadError(this.label, error);
    }
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch (error) {
      return null;
    }
  }

  /** Adds the record, or replaces the one with the same id. Other records are never touched. */
  async put(record: T): Promise<void> {
    if (!record || !record.id) {
      throw new Error(`${this.label}: record has no id`);
    }
    await this.migrate();
    await AsyncStorage.setItem(this.keyFor(record.id), JSON.stringify(record));
  }

  /** Adds several records in one go (used by restore). Existing ids are left as they are. */
  async addMissing(records: T[]): Promise<number> {
    await this.migrate();
    const existing = new Set(
      (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(this.prefix))
    );
    const pairs: [string, string][] = [];
    const seen = new Set<string>();
    for (const record of records) {
      if (!record || typeof record !== 'object' || !record.id) continue;
      const key = this.keyFor(String(record.id));
      if (existing.has(key) || seen.has(key)) continue;
      seen.add(key);
      pairs.push([key, JSON.stringify(record)]);
    }
    if (pairs.length > 0) {
      await AsyncStorage.multiSet(pairs);
    }
    return pairs.length;
  }

  async remove(id: string): Promise<void> {
    await this.migrate();
    await AsyncStorage.removeItem(this.keyFor(id));
  }
}
