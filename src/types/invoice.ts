import { Product } from './product';

export interface InvoiceItem {
  id: string;
  product: Product;
  actualQuantity: number;
  billedQuantity: number;
  unitPrice: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  totalAmount: number;
  rotPercent: number; // Rate of Tax (GST percentage) for display
  /**
   * Set on lines of invoices saved by newer app versions: taxableAmount after this
   * line's share of the invoice discount. On those lines cgstAmount, sgstAmount and
   * totalAmount are after the discount too. Older invoices printed them before it.
   */
  taxableAfterDiscount?: number;
  /**
   * The quantity this line took out of stock (Actual, or Billed when no Actual was
   * typed). Missing on invoices saved by older versions, which took out billedQuantity.
   */
  stockQuantity?: number;
}

export interface Invoice {
  id: string;
  invoiceNumber: string; // Just the number part (101, 102, etc.)
  invoicePrefix: string; // Prefix like "KTMVS"
  fullInvoiceNumber: string; // Complete: "KTMVS-101"
  date: string;

  // Customer/Outlet Details
  outletName: string;
  outletAddress: string;
  customerGSTNo?: string; // Optional for B2C, required for B2B

  // State Information
  state: string; // e.g., "Kerala"
  stateCode: string; // GST state code, e.g. "32" for Kerala

  // Line Items
  items: InvoiceItem[];

  // Calculations
  subtotal: number; // Sum of all taxable amounts (before discount)

  // Discount
  discountType: 'none' | 'flat' | 'percent';
  discountValue: number; // Amount or percentage
  discountAmount: number; // Calculated discount amount
  subtotalAfterDiscount: number; // Subtotal - discount

  // Taxes
  totalCGST: number;
  totalSGST: number;
  totalTax: number; // CGST + SGST

  // Final Total
  totalBeforeRoundOff: number; // Subtotal after discount + taxes
  roundOff: number; // Can be positive or negative
  grandTotal: number; // Final amount

  // Timestamps
  createdAt: string;

  /** File name of this invoice's PDF in the invoices folder (invoices saved by newer app versions). */
  pdfFileName?: string;
  /** True once this invoice's quantities were taken out of stock (so a retry or a delete acts once). */
  stockDeducted?: boolean;
}

