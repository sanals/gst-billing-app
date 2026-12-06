/**
 * Helpers for number fields that the user types into.
 *
 * Rule for every numeric TextInput in the app: keep the TEXT the user typed in
 * state and show that text back. Convert to a number only for calculations.
 * Showing `number.toString()` back into the field loses a trailing "." and
 * trailing zeros while typing ("12." becomes "12"), which turned 12.75 into 1275.
 */

/**
 * Cleans text typed into a decimal field: digits and a single dot only.
 * Commas, spaces and currency signs are dropped ("1,500" -> "1500").
 * `maxDecimals = 0` gives a whole-number field.
 */
export const sanitizeDecimalText = (text: string, maxDecimals: number = 2): string => {
  let cleaned = String(text ?? '').replace(/[^0-9.]/g, '');
  if (maxDecimals <= 0) {
    return cleaned.replace(/\./g, '');
  }
  const firstDot = cleaned.indexOf('.');
  if (firstDot !== -1) {
    const whole = cleaned.slice(0, firstDot);
    const decimals = cleaned.slice(firstDot + 1).replace(/\./g, '').slice(0, maxDecimals);
    cleaned = `${whole}.${decimals}`;
  }
  return cleaned;
};

/**
 * Turns typed text into a number. Accepts "1,500", "1 500", "₹1500", "Rs. 1500.50",
 * "12." and ".5". Returns NaN for anything that is not a plain non-negative number
 * (never a partial value such as 1 for "1,500" the way parseFloat does).
 */
export const parseAmount = (text: string | number | null | undefined): number => {
  if (typeof text === 'number') {
    return Number.isFinite(text) ? text : NaN;
  }
  const cleaned = String(text ?? '')
    .replace(/rs\.?/gi, '')
    .replace(/[₹,\s]/g, '');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(cleaned)) {
    return NaN;
  }
  return parseFloat(cleaned);
};

/** Same as parseAmount but gives `fallback` (default 0) instead of NaN. */
export const parseAmountOr = (text: string | number | null | undefined, fallback: number = 0): number => {
  const value = parseAmount(text);
  return Number.isNaN(value) ? fallback : value;
};

/** Rounds to paise, avoiding binary floating point surprises such as 1.005 -> 1.00. */
export const roundToPaise = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
};
