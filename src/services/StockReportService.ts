/**
 * Stock Report Service - builds the "Stock List" (item name + quantity in stock)
 * and turns it into a shareable PDF.
 */
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import { Product } from '../types/product';

export interface StockRow {
  id: string;
  name: string;
  unit: string;
  quantity: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad2 = (n: number) => String(n).padStart(2, '0');

const escapeHtml = (value: string): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export class StockReportService {
  /**
   * One row per product, sorted by name. A product with no stock figure counts as 0,
   * the same way the Products screen shows it.
   */
  static getStockRows(products: Product[]): StockRow[] {
    return products
      .map((p) => {
        const stock = Number(p.stock);
        return {
          id: p.id,
          name: (p.name || '').trim() || '(unnamed item)',
          unit: p.unit || '',
          quantity: Number.isFinite(stock) ? stock : 0,
        };
      })
      .sort((a, b) => StockReportService.compareNames(a.name, b.name));
  }

  /**
   * Alphabetical, ignoring capitals, with numbers inside names compared by value,
   * so "Oil 5" comes before "Oil 10". Written by hand so it does not depend on the
   * phone's Intl support.
   */
  static compareNames(a: string, b: string): number {
    const partsA = a.toLowerCase().match(/\d+|\D+/g) || [];
    const partsB = b.toLowerCase().match(/\d+|\D+/g) || [];
    const length = Math.min(partsA.length, partsB.length);
    for (let i = 0; i < length; i++) {
      const x = partsA[i];
      const y = partsB[i];
      if (x === y) continue;
      const xIsNumber = /^\d/.test(x);
      const yIsNumber = /^\d/.test(y);
      if (xIsNumber && yIsNumber) {
        const diff = parseInt(x, 10) - parseInt(y, 10);
        if (diff !== 0) return diff;
        if (x.length !== y.length) return x.length - y.length;
        continue;
      }
      return x < y ? -1 : 1;
    }
    return partsA.length - partsB.length;
  }

  /** 7 -> "7", 0.30000000000000004 -> "0.3", 12.5 -> "12.5" */
  static formatQuantity(quantity: number): string {
    if (!Number.isFinite(quantity)) return '0';
    return parseFloat(quantity.toFixed(3)).toString();
  }

  /** "05 Dec 2026, 8:55 PM" in the phone's own time zone */
  static formatDateTime(date: Date): string {
    const hours24 = date.getHours();
    const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
    const ampm = hours24 < 12 ? 'AM' : 'PM';
    return (
      `${pad2(date.getDate())} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ` +
      `${hours12}:${pad2(date.getMinutes())} ${ampm}`
    );
  }

  static buildStockListHtml(rows: StockRow[], companyName: string, generatedAt: Date): string {
    const outOfStock = rows.filter((r) => r.quantity <= 0).length;

    const tableRows = rows
      .map(
        (r, index) => `
          <tr>
            <td class="num">${index + 1}</td>
            <td>${escapeHtml(r.name)}</td>
            <td class="qty${r.quantity <= 0 ? ' zero' : ''}">${StockReportService.formatQuantity(r.quantity)}</td>
            <td class="unit">${escapeHtml(r.unit)}</td>
          </tr>`
      )
      .join('');

    return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="UTF-8">
          <style>
            @page { margin: 28px; }
            body { font-family: Arial, sans-serif; color: #222; font-size: 13px; }
            .header { text-align: center; border-bottom: 2px solid #007AFF; padding-bottom: 12px; margin-bottom: 16px; }
            .company { font-size: 22px; font-weight: bold; color: #007AFF; }
            .title { font-size: 17px; margin-top: 4px; color: #444; }
            .date { font-size: 12px; margin-top: 6px; color: #777; }
            .summary { margin-bottom: 12px; font-size: 13px; color: #444; }
            table { width: 100%; border-collapse: collapse; }
            thead { display: table-header-group; }
            tr { page-break-inside: avoid; }
            th { background: #007AFF; color: #fff; padding: 8px; text-align: left; font-size: 13px; }
            td { padding: 7px 8px; border-bottom: 1px solid #e3e3e3; }
            th.num, td.num { width: 36px; text-align: right; color: #777; }
            th.qty, td.qty { width: 90px; text-align: right; font-weight: bold; }
            th.num, th.qty { color: #fff; }
            td.unit { width: 60px; color: #555; }
            td.zero { color: #d32f2f; }
            .empty { text-align: center; color: #999; margin-top: 30px; }
          </style>
        </head>
        <body>
          <div class="header">
            ${companyName ? `<div class="company">${escapeHtml(companyName)}</div>` : ''}
            <div class="title">Stock List</div>
            <div class="date">As on ${StockReportService.formatDateTime(generatedAt)}</div>
          </div>
          ${rows.length > 0
        ? `
          <div class="summary">
            Total items: <strong>${rows.length}</strong>${outOfStock > 0 ? ` &nbsp;|&nbsp; Out of stock: <strong>${outOfStock}</strong>` : ''}
          </div>
          <table>
            <thead>
              <tr>
                <th class="num">#</th>
                <th>Item</th>
                <th class="qty">In stock</th>
                <th>Unit</th>
              </tr>
            </thead>
            <tbody>${tableRows}
            </tbody>
          </table>`
        : '<p class="empty">No items in stock list.</p>'}
        </body>
      </html>`;
  }

  /**
   * Creates the PDF and returns its file path. The file lives in the cache folder and
   * is replaced each time, so stock lists do not pile up on the phone.
   */
  static async generateStockListPDF(products: Product[], companyName: string): Promise<string> {
    const now = new Date();
    const rows = StockReportService.getStockRows(products);
    const html = StockReportService.buildStockListHtml(rows, companyName, now);

    const { uri } = await Print.printToFileAsync({ html });

    // Give the file a readable name; fall back to the temp file if the rename fails.
    try {
      const fileName =
        `Stock_List_${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}.pdf`;
      const target = `${FileSystem.cacheDirectory}${fileName}`;
      await FileSystem.deleteAsync(target, { idempotent: true });
      await FileSystem.moveAsync({ from: uri, to: target });
      return target;
    } catch (error) {
      console.log('StockReportService: could not rename stock list PDF, sharing temp file', error);
      return uri;
    }
  }

  static async sharePDF(uri: string): Promise<void> {
    if (!(await Sharing.isAvailableAsync())) {
      throw new Error('Sharing is not available on this device');
    }
    await Sharing.shareAsync(uri, {
      mimeType: 'application/pdf',
      dialogTitle: 'Share Stock List',
      UTI: 'com.adobe.pdf',
    });
  }
}
