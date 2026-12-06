import { Receipt } from '../types/receipt';
import { RecordStore } from './SafeStore';

/**
 * Receipt records. One storage row per receipt (see SafeStore.RecordStore), so saving
 * a receipt can never overwrite the others. The old single list under '@receipts'
 * is moved over automatically the first time this is used.
 */
const store = new RecordStore<Receipt>('@receipt:', '@receipts', 'Receipts');

export class ReceiptStorageService {
    /**
     * Save a receipt. Saving the same receipt (same id) again replaces it, so a
     * retry after a failed step never creates a second copy.
     */
    static async saveReceipt(receipt: Receipt): Promise<void> {
        await store.put(receipt);
        console.log('Receipt saved:', receipt.fullReceiptNumber);
    }

    /**
     * Get all receipts, oldest first.
     * THROWS if storage cannot be read: callers must not treat a failure as "no receipts".
     */
    static async getAllReceipts(): Promise<Receipt[]> {
        return store.getAll();
    }

    static async getReceiptById(id: string): Promise<Receipt | null> {
        return store.getById(id);
    }

    /** Receipts that carry this full number (normally one; more only if a number was reused). */
    static async findByFullNumber(fullReceiptNumber: string): Promise<Receipt[]> {
        const wanted = fullReceiptNumber.trim().toLowerCase();
        const receipts = await store.getAll();
        return receipts.filter(r => String(r.fullReceiptNumber || '').trim().toLowerCase() === wanted);
    }

    static async deleteReceipt(id: string): Promise<void> {
        await store.remove(id);
        console.log('Receipt deleted:', id);
    }

    /** Adds receipts that are not on this phone yet (used when restoring a backup). */
    static async addMissingReceipts(receipts: Receipt[]): Promise<number> {
        return store.addMissing(receipts);
    }

    /**
     * Get recent receipts (last N), newest first
     */
    static async getRecentReceipts(count: number = 10): Promise<Receipt[]> {
        const receipts = await store.getAll();
        return receipts.reverse().slice(0, count);
    }
}
