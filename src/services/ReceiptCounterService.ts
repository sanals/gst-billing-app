import { NumberCounter } from './NumberCounter';

const counter = new NumberCounter('@receipt_counter', 'REC');

type Numbered = { number: string; fullNumber: string };

const numbered = (prefix: string, n: number): Numbered => ({
    number: n.toString(),
    fullNumber: counter.format(prefix, n),
});

/** Receipt numbering. All the real work is in NumberCounter. */
export class ReceiptCounterService {
    /** The prefix as printed (trimmed; "REC" when blank). */
    static cleanPrefix(prefix: string | null | undefined): string {
        return counter.cleanPrefix(prefix);
    }

    /**
     * The next receipt number, WITHOUT reserving it. For showing on screen only.
     * Gives "<prefix>-1" if storage cannot be read.
     */
    static async getNextReceiptNumber(prefix: string): Promise<Numbered> {
        return numbered(prefix, (await counter.getCurrent(prefix)) + 1);
    }

    /** The next receipt number, WITHOUT reserving it. THROWS if storage cannot be read. */
    static async getNextReceiptNumberStrict(prefix: string): Promise<Numbered> {
        return numbered(prefix, (await counter.getCurrentStrict(prefix)) + 1);
    }

    /** Takes the next number and records it as used, as one step. */
    static async reserveNextReceiptNumber(prefix: string): Promise<Numbered> {
        return numbered(prefix, await counter.reserveNext(prefix));
    }

    /**
     * Records that this receipt number has been used. The counter only moves up, so it
     * is safe to call again when a save is retried.
     */
    static async useReceiptNumber(prefix: string, number: number): Promise<void> {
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

    /** Every counter (for backups). THROWS if storage cannot be read. */
    static async getAllCounters(): Promise<Record<string, number>> {
        return counter.getAllStrict();
    }

    /** Brings in counters from a backup; each ends up as the higher of the two values. */
    static async mergeCounters(incoming: unknown): Promise<void> {
        await counter.mergeFrom(incoming);
    }
}
