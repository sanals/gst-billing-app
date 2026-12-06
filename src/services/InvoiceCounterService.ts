import { NumberCounter } from './NumberCounter';

const counter = new NumberCounter('@invoice_counter', 'INV');

type Numbered = { number: string; fullNumber: string };

const numbered = (prefix: string, n: number): Numbered => ({
  number: n.toString(),
  fullNumber: counter.format(prefix, n),
});

/** Invoice numbering. All the real work is in NumberCounter. */
export class InvoiceCounterService {
  /** The prefix as printed (trimmed; "INV" when blank). */
  static cleanPrefix(prefix: string | null | undefined): string {
    return counter.cleanPrefix(prefix);
  }

  /**
   * The next invoice number, WITHOUT reserving it. For showing on screen only.
   * Gives "<prefix>-1" if storage cannot be read; the save step checks again strictly.
   */
  static async getNextInvoiceNumber(prefix: string): Promise<Numbered> {
    return numbered(prefix, (await counter.getCurrent(prefix)) + 1);
  }

  /** The next invoice number, WITHOUT reserving it. THROWS if storage cannot be read. */
  static async getNextInvoiceNumberStrict(prefix: string): Promise<Numbered> {
    return numbered(prefix, (await counter.getCurrentStrict(prefix)) + 1);
  }

  /** Takes the next number and records it as used, as one step. */
  static async reserveNextInvoiceNumber(prefix: string): Promise<Numbered> {
    return numbered(prefix, await counter.reserveNext(prefix));
  }

  /**
   * Records that this invoice number has been used. The counter only moves up, so it
   * is safe to call again when a save is retried.
   */
  static async useInvoiceNumber(prefix: string, number: number): Promise<void> {
    await counter.markUsed(prefix, number);
  }

  /** Last number used (0 if none, or if storage cannot be read). */
  static async getCurrentCounter(prefix: string): Promise<number> {
    return counter.getCurrent(prefix);
  }

  /** Sets the counter to exactly `value`. THROWS on storage failure. */
  static async setCounter(prefix: string, value: number): Promise<void> {
    await counter.set(prefix, value);
  }

  /** Restarts numbering for a prefix. Numbers already issued will be issued again. */
  static async resetCounter(prefix: string, startFrom: number = 0): Promise<void> {
    await counter.set(prefix, startFrom);
  }

  static async deleteCounter(prefix: string): Promise<void> {
    await counter.remove(prefix);
  }

  /** Every counter (for backups). THROWS if storage cannot be read. */
  static async getAllCounters(): Promise<Record<string, number>> {
    return counter.getAllStrict();
  }

  /** Brings in counters from a backup; each ends up as the higher of the two values. */
  static async mergeCounters(incoming: unknown): Promise<void> {
    await counter.mergeFrom(incoming);
  }

  /**
   * Format invoice number with padding
   * e.g., formatInvoiceNumber("KTMVS", 5, 3) => "KTMVS-005"
   */
  static formatInvoiceNumber(prefix: string, number: number, padding: number = 0): string {
    const clean = counter.cleanPrefix(prefix);
    return padding > 0 ? `${clean}-${number.toString().padStart(padding, '0')}` : `${clean}-${number}`;
  }

  /**
   * Parse invoice number to extract prefix and number
   * e.g., "KTMVS-101" => { prefix: "KTMVS", number: 101 }
   */
  static parseInvoiceNumber(fullNumber: string): { prefix: string; number: number } | null {
    return NumberCounter.parse(fullNumber);
  }
}
