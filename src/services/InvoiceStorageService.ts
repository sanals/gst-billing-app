import { Invoice } from '../types/invoice';
import { RecordStore } from './SafeStore';

/**
 * Invoice records. One storage row per invoice (see SafeStore.RecordStore), so saving
 * an invoice can never overwrite the others. The old single list under '@invoices'
 * is moved over automatically the first time this is used.
 */
const store = new RecordStore<Invoice>('@invoice:', '@invoices', 'Invoices');

export class InvoiceStorageService {
    /**
     * Save an invoice. Saving the same invoice (same id) again replaces it, so a
     * retry after a failed step never creates a second copy.
     */
    static async saveInvoice(invoice: Invoice): Promise<void> {
        await store.put(invoice);
        console.log('Invoice saved:', invoice.fullInvoiceNumber);
    }

    /**
     * Get all invoices, oldest first.
     * THROWS if storage cannot be read: callers must not treat a failure as "no invoices".
     */
    static async getAllInvoices(): Promise<Invoice[]> {
        return store.getAll();
    }

    static async getInvoiceById(id: string): Promise<Invoice | null> {
        return store.getById(id);
    }

    /** Invoices that carry this full number (normally one; more only if a number was reused). */
    static async findByFullNumber(fullInvoiceNumber: string): Promise<Invoice[]> {
        const wanted = fullInvoiceNumber.trim().toLowerCase();
        const invoices = await store.getAll();
        return invoices.filter(i => String(i.fullInvoiceNumber || '').trim().toLowerCase() === wanted);
    }

    static async deleteInvoice(id: string): Promise<void> {
        await store.remove(id);
        console.log('Invoice deleted:', id);
    }

    /** Adds invoices that are not on this phone yet (used when restoring a backup). */
    static async addMissingInvoices(invoices: Invoice[]): Promise<number> {
        return store.addMissing(invoices);
    }

    /**
     * Get recent invoices (last N), newest first
     */
    static async getRecentInvoices(count: number = 10): Promise<Invoice[]> {
        const invoices = await store.getAll();
        return invoices.reverse().slice(0, count);
    }
}
