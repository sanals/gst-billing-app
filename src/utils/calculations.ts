import { InvoiceItem } from '../types/invoice';
import { Product } from '../types/product';

/** A typed value that is not a real, non-negative number counts as 0. */
const safeNumber = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/*
 * All money is worked out in whole paise (integers) and turned back into rupees
 * only at the end, so every printed figure is exact to the paisa and the totals
 * are always the sum of the printed lines.
 */

/** Rounds half up, ignoring float noise such as 100.49999999999999 for 100.5. */
const roundClean = (value: number): number => Math.round(parseFloat(value.toPrecision(12)));

/** Rupees to whole paise (1.005 -> 101). */
const toPaise = (rupees: unknown): number => roundClean(safeNumber(rupees) * 100);

/** CGST (= SGST) in paise on a taxable amount in paise: half of the GST rate. */
const halfTaxPaise = (taxablePaise: number, gstRate: number): number =>
  roundClean((taxablePaise * gstRate) / 200);

export const calculateLineItem = (
  product: Product,
  billedQuantity: number,
  unitPrice: number
): Omit<InvoiceItem, 'id' | 'product' | 'actualQuantity'> => {
  billedQuantity = safeNumber(billedQuantity);
  unitPrice = safeNumber(unitPrice);
  const gstRate = safeNumber(product.gstRate);
  const taxable = toPaise(billedQuantity * unitPrice);
  const half = halfTaxPaise(taxable, gstRate);

  return {
    billedQuantity,
    unitPrice,
    taxableAmount: taxable / 100,
    cgstAmount: half / 100,
    sgstAmount: half / 100,
    totalAmount: (taxable + 2 * half) / 100,
    rotPercent: gstRate, // Rate of Tax for display
  };
};

export interface InvoiceTotalsParams {
  items: InvoiceItem[];
  discountType?: 'none' | 'flat' | 'percent';
  discountValue?: number;
  enableRoundOff?: boolean;
}

export interface InvoiceTotals {
  subtotal: number;
  discountAmount: number;
  subtotalAfterDiscount: number;
  totalCGST: number;
  totalSGST: number;
  totalTax: number;
  totalBeforeRoundOff: number;
  roundOff: number;
  grandTotal: number;
}

/**
 * Works out a new invoice: the lines as they are printed and the totals.
 *
 * The discount is shared out over the lines in proportion to their taxable
 * amounts (to the paisa, the shares add up to the discount exactly). Each line's
 * CGST, SGST and Amount are worked out on its amount after discount, and the
 * totals are the sums of those printed line figures, so the columns always add
 * up to the totals. Without a discount the lines equal calculateLineItem's.
 *
 * Returned items carry the after-discount figures in cgstAmount, sgstAmount and
 * totalAmount, plus taxableAfterDiscount; taxableAmount stays qty x rate.
 */
export const calculateInvoice = ({
  items,
  discountType = 'none',
  discountValue = 0,
  enableRoundOff = true,
}: InvoiceTotalsParams): { totals: InvoiceTotals; items: InvoiceItem[] } => {
  // Subtotal (before discount)
  const taxable = items.map((item) => toPaise(item.taxableAmount));
  const subtotal = taxable.reduce((sum, t) => sum + t, 0);

  // Discount (a blank, negative or non-numeric discount is no discount), never above the subtotal
  discountValue = safeNumber(discountValue);
  let discount = 0;
  if (discountType === 'flat') {
    discount = toPaise(discountValue);
  } else if (discountType === 'percent') {
    discount = roundClean((subtotal * Math.min(discountValue, 100)) / 100);
  }
  discount = Math.min(discount, subtotal);

  // Share the discount over the lines: whole paise by proportion, then the
  // paise left over go one each to the lines with the largest remainders.
  const exact = taxable.map((t) => (subtotal > 0 ? (discount * t) / subtotal : 0));
  const shares = exact.map((x) => Math.floor(parseFloat(x.toPrecision(12))));
  let left = discount - shares.reduce((sum, s) => sum + s, 0);
  const byRemainder = exact
    .map((x, i) => ({ i, rest: x - shares[i] }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (let k = 0; left > 0 && byRemainder.length > 0; k = (k + 1) % byRemainder.length) {
    shares[byRemainder[k].i] += 1;
    left -= 1;
  }

  // Each line's tax on its amount after discount
  let halfTaxTotal = 0;
  const lines = items.map((item, i) => {
    const after = taxable[i] - shares[i];
    const half = halfTaxPaise(after, safeNumber(item.rotPercent ?? item.product?.gstRate));
    halfTaxTotal += half;
    return {
      ...item,
      taxableAfterDiscount: after / 100,
      cgstAmount: half / 100,
      sgstAmount: half / 100,
      totalAmount: (after + 2 * half) / 100,
    };
  });

  const subtotalAfterDiscount = subtotal - discount;
  const totalBeforeRoundOff = subtotalAfterDiscount + 2 * halfTaxTotal;
  // Round to the nearest rupee, 50 paise and up rounds up (amounts are never negative)
  const grandTotal = enableRoundOff
    ? Math.floor((totalBeforeRoundOff + 50) / 100) * 100
    : totalBeforeRoundOff;

  return {
    totals: {
      subtotal: subtotal / 100,
      discountAmount: discount / 100,
      subtotalAfterDiscount: subtotalAfterDiscount / 100,
      totalCGST: halfTaxTotal / 100,
      totalSGST: halfTaxTotal / 100,
      totalTax: (2 * halfTaxTotal) / 100,
      totalBeforeRoundOff: totalBeforeRoundOff / 100,
      roundOff: (grandTotal - totalBeforeRoundOff) / 100,
      grandTotal: grandTotal / 100,
    },
    items: lines,
  };
};

/** The totals of calculateInvoice alone. */
export const calculateInvoiceTotals = (params: InvoiceTotalsParams): InvoiceTotals =>
  calculateInvoice(params).totals;

// Helper function to format discount display
export const formatDiscount = (type: 'none' | 'flat' | 'percent', value: number): string => {
  if (type === 'none' || !Number.isFinite(value) || value === 0) return '-';
  if (type === 'flat') return `₹${value.toFixed(2)}`;
  if (type === 'percent') return `${value}%`;
  return '-';
};

// Helper function to validate discount
export const validateDiscount = (
  type: 'none' | 'flat' | 'percent',
  value: number,
  subtotal: number
): { valid: boolean; message?: string } => {
  if (type === 'none') return { valid: true };

  if (!Number.isFinite(value)) {
    return { valid: false, message: 'Please enter the discount as a number' };
  }

  if (value < 0) {
    return { valid: false, message: 'Discount cannot be negative' };
  }

  if (type === 'flat' && value > subtotal) {
    return { valid: false, message: 'Discount cannot exceed subtotal' };
  }

  if (type === 'percent' && value > 100) {
    return { valid: false, message: 'Discount percentage cannot exceed 100%' };
  }

  return { valid: true };
};

