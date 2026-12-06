/**
 * SavedDocuments - joins the PDF files in a folder with the stored records
 * (invoices or receipts) they belong to.
 *
 * The Saved Invoices / Saved Receipts screens list PDF files. Deleting used to
 * remove only the file, leaving the record behind (still counted in summaries,
 * stock never returned). To delete properly the screen must know which record a
 * file belongs to, and it must also show records that have no PDF on this phone
 * (for example after restoring a backup on a new phone).
 */
import { documentFileBase, parseDocumentFileName } from './PDFService';

export interface DocumentRecord {
  id: string;
  createdAt: string;
  pdfFileName?: string;
}

export interface FileEntry {
  uri: string;
  size?: number;
  /** Seconds since 1970, as expo-file-system reports it. */
  modificationTime?: number;
}

export interface SavedDocument<T extends DocumentRecord> {
  /** Unique key for lists. The file uri, or "record:<id>" when there is no PDF. */
  key: string;
  /** The PDF file, or null when the record has no PDF on this phone. */
  uri: string | null;
  /** Text shown as the title, e.g. "KTM-12" or "Summary Jan-2026". */
  name: string;
  kind: 'document' | 'summary';
  size?: number;
  /** Seconds since 1970: when the record was made, or the file's time when there is no record. */
  modificationTime?: number;
  /** The stored record this PDF belongs to, when one was found. */
  record?: T;
}

const summaryName = (baseName: string): string =>
  baseName.replace(/_\d+$/, '').replace(/_/g, ' ');

/**
 * @param files     PDF files found in the folder
 * @param records   every stored record
 * @param numberOf  the full document number of a record ("KTM-12")
 * @returns one entry per file plus one per record without a file, newest first
 */
export function linkFilesToRecords<T extends DocumentRecord>(
  files: FileEntry[],
  records: T[],
  numberOf: (record: T) => string
): SavedDocument<T>[] {
  const unclaimed = new Map<string, T>(records.map((r) => [r.id, r]));
  const byFileName = new Map<string, T>();
  for (const record of records) {
    if (record.pdfFileName) byFileName.set(record.pdfFileName, record);
  }

  const claim = (record: T | undefined): T | undefined => {
    if (!record || !unclaimed.has(record.id)) return undefined;
    unclaimed.delete(record.id);
    return record;
  };

  const entries: SavedDocument<T>[] = [];
  const pending: Array<{ entry: SavedDocument<T>; base: string; date: string }> = [];

  for (const file of files) {
    const fileName = file.uri.split('/').pop() || '';
    if (!/\.pdf$/i.test(fileName)) continue;
    const baseName = fileName.replace(/\.pdf$/i, '');

    if (baseName.startsWith('Summary_')) {
      entries.push({
        key: file.uri,
        uri: file.uri,
        name: summaryName(baseName),
        kind: 'summary',
        size: file.size,
        modificationTime: file.modificationTime,
      });
      continue;
    }

    const parsed = parseDocumentFileName(fileName);
    const entry: SavedDocument<T> = {
      key: file.uri,
      uri: file.uri,
      name: parsed ? parsed.base.replace(/_/g, '-') : baseName,
      kind: 'document',
      size: file.size,
      modificationTime: file.modificationTime,
    };
    entries.push(entry);

    // 1. Exact link written when the document was saved (newer app versions)
    const exact = claim(byFileName.get(fileName));
    if (exact) {
      entry.record = exact;
      entry.name = numberOf(exact);
    } else if (parsed) {
      pending.push({ entry, base: parsed.base, date: parsed.date });
    }
  }

  // 2. Older documents: match on the number and the day in the file name.
  //    (Old file names carry the UTC day, newer ones the local day: try both.)
  const dayKeys = (record: T): string[] => {
    const created = new Date(record.createdAt);
    if (Number.isNaN(created.getTime())) return [];
    const pad = (n: number) => String(n).padStart(2, '0');
    return [
      created.toISOString().split('T')[0],
      `${created.getFullYear()}-${pad(created.getMonth() + 1)}-${pad(created.getDate())}`,
    ];
  };
  for (const pass of ['sameDay', 'onlyOne'] as const) {
    for (const item of pending) {
      if (item.entry.record) continue;
      const candidates = [...unclaimed.values()].filter(
        (r) => !r.pdfFileName && documentFileBase(numberOf(r)) === item.base
      );
      // Two documents with the same number on the same day shared one file name in
      // older versions, and the later one replaced the file: prefer the record whose
      // time is closest to the file's own time.
      const fileTime = (item.entry.modificationTime || 0) * 1000;
      const distance = (r: T): number =>
        fileTime > 0 ? Math.abs((Date.parse(r.createdAt) || 0) - fileTime) : 0;
      const sameDay = candidates
        .filter((r) => dayKeys(r).includes(item.date))
        .sort((a, b) => distance(a) - distance(b));
      const match =
        pass === 'sameDay' ? sameDay[0] : candidates.length === 1 ? candidates[0] : undefined;
      const record = claim(match);
      if (record) {
        item.entry.record = record;
        item.entry.name = numberOf(record);
      }
    }
  }

  // 3. Records with no PDF on this phone
  for (const record of unclaimed.values()) {
    const created = Date.parse(record.createdAt);
    entries.push({
      key: `record:${record.id}`,
      uri: null,
      name: numberOf(record),
      kind: 'document',
      modificationTime: Number.isNaN(created) ? undefined : Math.floor(created / 1000),
      record,
    });
  }

  // Show and order a document by when it was made, not by when its PDF file was
  // last written (a PDF created again later would otherwise jump to the top).
  for (const entry of entries) {
    const created = entry.record ? Date.parse(entry.record.createdAt) : NaN;
    if (!Number.isNaN(created)) entry.modificationTime = Math.floor(created / 1000);
  }

  return entries.sort((a, b) => (b.modificationTime || 0) - (a.modificationTime || 0));
}
