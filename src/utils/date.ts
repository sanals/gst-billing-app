/**
 * Dates as printed on documents: always day/month/year ("06/12/2026"), whatever
 * language the phone is set to. `toLocaleDateString()` without a fixed format prints
 * month first on a phone set to US English.
 */
const pad2 = (n: number): string => String(n).padStart(2, '0');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "06/12/2026" in the phone's own time zone. */
export const formatDateDMY = (date: Date): string =>
  `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;

/** "06-Dec-2026" in the phone's own time zone. */
export const formatDateDMonY = (date: Date): string =>
  `${pad2(date.getDate())}-${MONTHS[date.getMonth()]}-${date.getFullYear()}`;

/** "06-Dec-2026, 4:05 pm" in the phone's own time zone. */
export const formatDateTime = (date: Date): string => {
  const hours24 = date.getHours();
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${formatDateDMonY(date)}, ${hours12}:${pad2(date.getMinutes())} ${hours24 < 12 ? 'am' : 'pm'}`;
};

/** "2026-12-06" in the phone's own time zone (used in file names). */
export const formatDateISO = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
