const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const teens = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];

const convert = (n: number): string => {
  if (n < 10) return ones[n];
  if (n < 20) return teens[n - 10];
  if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + ones[n % 10] : '');
  if (n < 1000) return ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 !== 0 ? ' ' + convert(n % 100) : '');
  if (n < 100000) return convert(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 !== 0 ? ' ' + convert(n % 1000) : '');
  if (n < 10000000) return convert(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 !== 0 ? ' ' + convert(n % 100000) : '');
  return convert(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 !== 0 ? ' ' + convert(n % 10000000) : '');
};

/**
 * Amount in words, Indian style: 1234.5 -> "One Thousand Two Hundred Thirty Four Rupees and Fifty Paise Only".
 * Works in whole paise so 10.999 becomes "Eleven Rupees Only" (never "One Hundred Paise").
 * Anything that is not a real amount (NaN, text, infinity) gives "Zero Rupees Only".
 */
export const numberToWords = (num: number): string => {
  const value = Number(num);
  if (!Number.isFinite(value)) return 'Zero Rupees Only';

  const totalPaise = Math.round(Math.abs(value) * 100);
  if (totalPaise === 0) return 'Zero Rupees Only';

  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;

  const parts: string[] = [];
  if (rupees > 0) {
    parts.push(convert(rupees) + (rupees === 1 ? ' Rupee' : ' Rupees'));
  }
  if (paise > 0) {
    parts.push(convert(paise) + ' Paise');
  }
  return (value < 0 ? 'Minus ' : '') + parts.join(' and ') + ' Only';
};
