/**
 * NumberCounter - running document numbers (invoices, receipts), one counter per prefix.
 *
 * Stored as one JSON object: { "<prefix>": <last number used> }.
 *
 *  - Every change is read-modify-write under a lock, with a strict read, so two
 *    saves cannot get the same number and a failed read cannot restart numbering.
 *  - Prefixes are matched ignoring surrounding spaces and letter case ("INV", "inv"
 *    and "INV " share one counter), because those print as the same number to a person.
 *    Old counters stored under such variants are honoured: the highest one wins.
 *  - A blank prefix falls back to `defaultPrefix` instead of producing "-1".
 */
import { isPlainObject, readJsonLenient, readJsonStrict, withLock, writeJson } from './SafeStore';

type CounterData = Record<string, number | string>;

const toCount = (value: unknown): number => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export class NumberCounter {
  constructor(
    private readonly storageKey: string,
    private readonly defaultPrefix: string
  ) {}

  /** The prefix as it is printed: trimmed, or the default when blank. */
  cleanPrefix(prefix: string | null | undefined): string {
    const trimmed = String(prefix ?? '').trim();
    return trimmed || this.defaultPrefix;
  }

  private static same(a: string, b: string): boolean {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
  }

  private currentOf(counters: CounterData, prefix: string): number {
    let current = 0;
    for (const key of Object.keys(counters)) {
      if (NumberCounter.same(key, prefix)) {
        current = Math.max(current, toCount(counters[key]));
      }
    }
    return current;
  }

  private setOn(counters: CounterData, prefix: string, value: number): void {
    for (const key of Object.keys(counters)) {
      if (NumberCounter.same(key, prefix)) delete counters[key];
    }
    counters[prefix] = toCount(value);
  }

  private loadStrict(): Promise<CounterData> {
    return readJsonStrict<CounterData>(this.storageKey, {}, isPlainObject);
  }

  private change<T>(work: (counters: CounterData) => T): Promise<T> {
    return withLock(this.storageKey, async () => {
      const counters = await this.loadStrict();
      const result = work(counters);
      await writeJson(this.storageKey, counters);
      return result;
    });
  }

  format(prefix: string, number: number): string {
    return `${this.cleanPrefix(prefix)}-${number}`;
  }

  /** Last number used. For display: gives 0 if storage cannot be read. */
  async getCurrent(prefix: string): Promise<number> {
    const counters = await readJsonLenient<CounterData>(this.storageKey, {}, isPlainObject);
    return this.currentOf(counters, this.cleanPrefix(prefix));
  }

  /** Last number used. THROWS if storage cannot be read. Use before creating a document. */
  async getCurrentStrict(prefix: string): Promise<number> {
    const counters = await this.loadStrict();
    return this.currentOf(counters, this.cleanPrefix(prefix));
  }

  /** Takes the next number and records it as used, as one step. */
  async reserveNext(prefix: string): Promise<number> {
    const clean = this.cleanPrefix(prefix);
    return this.change((counters) => {
      const next = this.currentOf(counters, clean) + 1;
      this.setOn(counters, clean, next);
      return next;
    });
  }

  /**
   * Records that `number` has been used. The counter only ever moves up, so calling
   * this again for the same document (a retry) changes nothing.
   */
  async markUsed(prefix: string, number: number): Promise<void> {
    const clean = this.cleanPrefix(prefix);
    const used = toCount(number);
    await this.change((counters) => {
      if (used > this.currentOf(counters, clean)) {
        this.setOn(counters, clean, used);
      }
    });
  }

  /** Sets the counter to exactly `value` (can move it down: the next number may then repeat). */
  async set(prefix: string, value: number): Promise<void> {
    const clean = this.cleanPrefix(prefix);
    await this.change((counters) => this.setOn(counters, clean, value));
  }

  async remove(prefix: string): Promise<void> {
    const clean = this.cleanPrefix(prefix);
    await this.change((counters) => {
      for (const key of Object.keys(counters)) {
        if (NumberCounter.same(key, clean)) delete counters[key];
      }
    });
  }

  /** Every counter, for backups. THROWS if storage cannot be read. */
  async getAllStrict(): Promise<Record<string, number>> {
    const counters = await this.loadStrict();
    const result: Record<string, number> = {};
    for (const key of Object.keys(counters)) {
      result[key] = toCount(counters[key]);
    }
    return result;
  }

  /**
   * Brings in counters from a backup. Each counter becomes the HIGHER of the value on
   * this phone and the value in the backup, so restoring an old backup can never make
   * the app hand out numbers that were already used.
   */
  async mergeFrom(incoming: unknown): Promise<void> {
    if (!isPlainObject(incoming)) return;
    const source = incoming as Record<string, unknown>;
    await this.change((counters) => {
      for (const key of Object.keys(source)) {
        const prefix = key.trim();
        if (!prefix) continue;
        const value = toCount(source[key]);
        if (value > this.currentOf(counters, prefix)) {
          const existingKey = Object.keys(counters).find((k) => NumberCounter.same(k, prefix));
          this.setOn(counters, existingKey ? existingKey.trim() : prefix, value);
        }
      }
    });
  }

  /**
   * Splits "KTMVS-101" into prefix and number. The number is whatever follows the
   * LAST dash, so prefixes that contain a dash ("KTM-24-101") work too.
   */
  static parse(fullNumber: string): { prefix: string; number: number } | null {
    const text = String(fullNumber ?? '');
    const dash = text.lastIndexOf('-');
    if (dash <= 0 || dash === text.length - 1) return null;
    const numberPart = text.slice(dash + 1);
    if (!/^\d+$/.test(numberPart)) return null;
    return { prefix: text.slice(0, dash), number: parseInt(numberPart, 10) };
  }
}
