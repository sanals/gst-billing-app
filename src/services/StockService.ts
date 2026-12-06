import { Product } from '../types/product';
import { Invoice, InvoiceItem } from '../types/invoice';
import { StorageService } from './StorageService';

export interface StockValidationResult {
  valid: boolean;
  message?: string;
  insufficientProducts?: Array<{
    productName: string;
    available: number;
    required: number;
  }>;
}

/** Stock figures are kept to 3 decimal places (e.g. 0.125 Kg) without float dust. */
const round3 = (value: number): number => Math.round((value + Number.EPSILON) * 1000) / 1000;

const stockOf = (product: Product): number => {
  const stock = Number(product.stock);
  return Number.isFinite(stock) ? stock : 0;
};

/**
 * The quantity a line takes out of stock: the one recorded on it, or for lines of
 * invoices saved by older versions (no stockQuantity) the billed quantity, which is
 * what those versions took out. So a delete always gives back what was taken.
 */
const stockQuantityOf = (item: InvoiceItem): number => {
  const recorded = Number(item?.stockQuantity);
  if (item?.stockQuantity !== undefined && item?.stockQuantity !== null && Number.isFinite(recorded)) {
    return recorded;
  }
  return Number(item?.billedQuantity);
};

/**
 * Total stock quantity per product. If the same product is on two lines the
 * quantities are added, so the check and the deduction see the true total.
 */
const quantityByProduct = (items: InvoiceItem[]): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const item of items || []) {
    const id = item?.product?.id;
    const qty = stockQuantityOf(item);
    if (!id || !Number.isFinite(qty) || qty <= 0) continue;
    totals.set(id, round3((totals.get(id) || 0) + qty));
  }
  return totals;
};

export class StockService {
  /**
   * The quantity a line of a new invoice will take out of stock: the Actual
   * quantity (what is handed over), or the Billed quantity when no Actual was typed.
   */
  static quantityToTakeOut(item: InvoiceItem): number {
    const actual = Number(item?.actualQuantity);
    if (Number.isFinite(actual) && actual > 0) return actual;
    const billed = Number(item?.billedQuantity);
    return Number.isFinite(billed) && billed > 0 ? billed : 0;
  }

  /** Records on each line of a new invoice the quantity it takes out of stock. */
  static withStockQuantities(items: InvoiceItem[]): InvoiceItem[] {
    return (items || []).map((item) => ({ ...item, stockQuantity: StockService.quantityToTakeOut(item) }));
  }

  /**
   * Validates if there's enough stock for invoice items
   */
  static async validateStockForInvoice(items: InvoiceItem[]): Promise<StockValidationResult> {
    try {
      const products = await StorageService.getProducts();
      const insufficientProducts: Array<{
        productName: string;
        available: number;
        required: number;
      }> = [];

      for (const [productId, required] of quantityByProduct(items)) {
        const product = products.find(p => p.id === productId);

        // Skip validation if product doesn't have stock tracking enabled
        if (!product || product.stock === undefined) {
          continue;
        }

        const available = stockOf(product);
        if (available < required) {
          insufficientProducts.push({
            productName: product.name,
            available,
            required,
          });
        }
      }

      if (insufficientProducts.length > 0) {
        const messages = insufficientProducts.map(
          p => `${p.productName}: Available ${p.available}, Required ${p.required}`
        );
        return {
          valid: false,
          message: `Insufficient stock:\n${messages.join('\n')}`,
          insufficientProducts,
        };
      }

      return { valid: true };
    } catch (error) {
      console.error('StockService: Error validating stock:', error);
      return {
        valid: false,
        message: 'Could not check stock (saved products could not be read). Please try again.',
      };
    }
  }

  /**
   * Adds `sign` x stock quantity to the stock of every product on the invoice,
   * as one locked read-modify-write of the product list.
   */
  private static async adjustStock(items: InvoiceItem[], sign: 1 | -1): Promise<void> {
    const totals = quantityByProduct(items);
    if (totals.size === 0) return;

    await StorageService.updateProducts((products) => {
      for (const [productId, quantity] of totals) {
        const index = products.findIndex(p => p.id === productId);
        if (index === -1) {
          console.warn(`StockService: Product ${productId} not found`);
          continue;
        }
        const product = products[index];

        // Skip if product doesn't have stock tracking enabled
        if (product.stock === undefined) {
          continue;
        }

        const before = stockOf(product);
        const after = Math.max(0, round3(before + sign * quantity)); // never negative
        products[index] = { ...product, stock: after };
        console.log(
          `StockService: ${sign < 0 ? 'Deducted' : 'Restored'} ${quantity} ` +
          `${sign < 0 ? 'from' : 'to'} ${product.name}. Stock: ${before} -> ${after}`
        );
      }
    });
  }

  /**
   * Deducts stock when invoice is created
   */
  static async deductStockForInvoice(items: InvoiceItem[]): Promise<void> {
    try {
      await this.adjustStock(items, -1);
    } catch (error) {
      console.error('StockService: Error deducting stock:', error);
      throw error;
    }
  }

  /**
   * Restores stock when invoice is deleted or cancelled
   */
  static async restoreStockForInvoice(items: InvoiceItem[]): Promise<void> {
    try {
      await this.adjustStock(items, 1);
    } catch (error) {
      console.error('StockService: Error restoring stock:', error);
      throw error;
    }
  }

  /**
   * Updates stock for a product (manual adjustment)
   */
  static async updateProductStock(productId: string, newStock: number): Promise<void> {
    if (!Number.isFinite(newStock)) {
      throw new Error('Stock must be a number');
    }
    try {
      await StorageService.updateProducts((products) => {
        const productIndex = products.findIndex(p => p.id === productId);
        if (productIndex === -1) {
          throw new Error(`Product ${productId} not found`);
        }
        products[productIndex] = {
          ...products[productIndex],
          stock: Math.max(0, round3(newStock)), // Prevent negative stock
        };
      });
      console.log(`StockService: Updated stock for product ${productId} to ${newStock}`);
    } catch (error) {
      console.error('StockService: Error updating stock:', error);
      throw error;
    }
  }

  /**
   * Gets current stock for a product
   */
  static async getProductStock(productId: string): Promise<number | undefined> {
    try {
      const products = await StorageService.getProducts();
      const product = products.find(p => p.id === productId);
      return product?.stock;
    } catch (error) {
      console.error('StockService: Error getting stock:', error);
      return undefined;
    }
  }

  /**
   * Checks if product is low on stock (less than threshold)
   */
  static isLowStock(stock: number | null | undefined, threshold: number = 10): boolean {
    const stockValue = Number.isFinite(Number(stock)) ? Number(stock) : 0; // undefined, null, NaN count as 0
    return stockValue < threshold;
  }

  /**
   * Checks if product is out of stock
   */
  static isOutOfStock(stock: number | null | undefined): boolean {
    const stockValue = Number.isFinite(Number(stock)) ? Number(stock) : 0; // undefined, null, NaN count as 0
    return stockValue <= 0;
  }
}

