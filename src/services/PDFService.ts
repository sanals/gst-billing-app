import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import { Invoice } from '../types/invoice';
import { Receipt } from '../types/receipt';
import { CompanySettings, DEFAULT_COMPANY_SETTINGS } from '../types/company';
import { numberToWords } from '../utils/numberToWords';
import { LOGO_BASE64, QRCODE_BASE64, SEAL_BASE64 } from '../constants/assets';

/** Text typed by the user must not be read as HTML ("A & B", "<5kg") inside the PDF. */
export const esc = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** "1234.50" for any value; old records can lack a field. */
const money = (value: unknown): string => {
  const n = Number(value);
  return (Number.isFinite(n) ? n : 0).toFixed(2);
};

/** Company settings with every field present, so a missing one never crashes a PDF. */
const completeCompany = (settings: CompanySettings | null): CompanySettings => ({
  ...DEFAULT_COMPANY_SETTINGS,
  ...(settings || {}),
  bankDetails: {
    ...DEFAULT_COMPANY_SETTINGS.bankDetails,
    ...((settings && settings.bankDetails) || {}),
  },
});

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** The part of a PDF file name that comes from the document number: "KTM-12" -> "KTM_12". */
export const documentFileBase = (fullNumber: string): string =>
  String(fullNumber ?? '').replace(/[^a-zA-Z0-9]/g, '_');

/**
 * Copies a freshly printed PDF into `folder` as "<number>_<YYYY-MM-DD>.pdf".
 * Never overwrites: a second PDF for the same number on the same day gets "_r2", "_r3"...
 * THROWS if the copy fails (the old code silently handed back the temporary file,
 * which Android deletes later).
 */
const storePdf = async (tempUri: string, folder: string, fullNumber: string): Promise<string> => {
  const dir = `${FileSystem.documentDirectory}${folder}/`;
  const dirInfo = await FileSystem.getInfoAsync(dir);
  if (!dirInfo.exists) {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  }
  const now = new Date();
  const date = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const base = `${documentFileBase(fullNumber)}_${date}`;
  let savedPath = `${dir}${base}.pdf`;
  for (let n = 2; (await FileSystem.getInfoAsync(savedPath)).exists; n++) {
    savedPath = `${dir}${base}_r${n}.pdf`;
  }
  await FileSystem.copyAsync({ from: tempUri, to: savedPath });
  return savedPath;
};

/**
 * Splits a stored PDF file name back into its parts.
 * "KTM_12_2026-04-02_r2.pdf" -> { base: "KTM_12", date: "2026-04-02" }. Null for other files.
 */
export const parseDocumentFileName = (fileName: string): { base: string; date: string } | null => {
  const match = /^(.+)_(\d{4}-\d{2}-\d{2})(?:_r\d+)?\.pdf$/i.exec(fileName);
  return match ? { base: match[1], date: match[2] } : null;
};

export class PDFService {
  static async generateInvoicePDF(invoice: Invoice, companySettings: CompanySettings | null = null): Promise<string> {
    console.log('PDFService: Starting invoice PDF generation');
    console.log('PDFService: Invoice has', invoice.items.length, 'items');

    const company = completeCompany(companySettings);

    // Use pre-embedded base64 images (generated from assets at build time)
    const logoBase64 = LOGO_BASE64;
    const qrCodeBase64 = QRCODE_BASE64;
    const sealBase64 = SEAL_BASE64;

    const htmlContent = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <style>
            @page {
              margin: 0;
              padding-top: 15px;
            }
            * { margin: 0; padding: 0; box-sizing: border-box; }
            body { 
              font-family: Arial, sans-serif; 
              padding: 20px;
              padding-top: 15px;
              background-color: #FFFFFF;
              font-size: 12px;
            }
            .header { 
              display: grid;
              grid-template-columns: 140px 1fr 140px;
              align-items: flex-start;
              margin-bottom: 20px;
              border-bottom: 3px solid #333;
              padding-bottom: 15px;
              position: relative;
            }
            .header-left {
              display: flex;
              align-items: flex-start;
              justify-content: flex-start;
            }
            .logo {
              max-width: 120px;
              max-height: 120px;
              object-fit: contain;
            }
            .header-center {
              text-align: center;
              display: flex;
              flex-direction: column;
              align-items: center;
            }
            .header-right {
              /* Empty space to balance the logo on the left */
            }
            .company-name { 
              font-size: 26px; 
              font-weight: bold;
              color: #1a1a1a;
              margin-bottom: 5px;
            }
            .company-details {
              font-size: 11px;
              color: #555;
              line-height: 1.6;
            }
            .gstin {
              font-weight: bold;
              color: #000;
              margin-top: 5px;
            }
            .invoice-header {
              display: flex;
              justify-content: space-between;
              margin: 15px 0;
              padding: 10px;
              background-color: #f0f0f0;
              border: 1px solid #333;
            }
            .invoice-title { 
              font-size: 22px; 
              font-weight: bold;
              color: #000;
            }
            .state-info {
              text-align: right;
              font-size: 12px;
            }
            .customer-details { 
              margin: 15px 0;
              padding: 12px;
              background-color: #fff;
              border: 1px solid #333;
              border-left: 5px solid #333;
            }
            .customer-label {
              font-weight: bold;
              font-size: 11px;
              color: #555;
            }
            .customer-name {
              font-size: 14px;
              font-weight: bold;
              margin: 3px 0;
            }
            .customer-details > div {
              margin: 1px 0;
              line-height: 1.2;
            }
            table { 
              width: 100%; 
              border-collapse: collapse; 
              margin: 20px 0;
              font-size: 11px;
            }
            th, td { 
              border: 1px solid #333; 
              padding: 8px 6px; 
              text-align: left;
            }
            th { 
              background-color: #e0e0e0;
              font-weight: bold;
              text-align: center;
              font-size: 10px;
            }
            td { text-align: center; }
            td.left { text-align: left; }
            td.right { text-align: right; }
            .totals-container {
              display: flex;
              align-items: flex-end;
              justify-content: space-between;
              gap: 20px;
              margin: 20px 0 0 0;
            }
            .amount-words {
              padding: 15px;
              background-color: #fff;
              border: 2px dashed #fbbf24;
              font-style: italic;
              flex: 1;
              margin: 0;
            }
            .totals-table {
              width: 350px;
              border: 2px solid #333;
              flex-shrink: 0;
              margin: 0;
            }
            .totals-table td {
              padding: 8px 12px;
            }
            .grand-total-row {
              background-color: #333;
              color: white;
              font-size: 16px;
              font-weight: bold;
            }
            .bank-and-signature-container {
              display: flex;
              align-items: flex-start;
              gap: 20px;
              margin: 20px 0 0 0;
              page-break-inside: avoid;
            }
            .bank-details {
              display: flex;
              align-items: flex-start;
              padding: 15px;
              background-color: #f9f9f9;
              border: 1px solid #333;
              flex: 1;
            }
            .bank-left {
              width: 140px;
              flex-shrink: 0;
              margin-right: 20px;
              display: flex;
              align-items: center;
              justify-content: center;
              padding: 10px;
            }
            .qrcode {
              max-width: 120px;
              max-height: 120px;
              width: 100%;
              height: auto;
              object-fit: contain;
              display: block;
              margin: 0 auto;
            }
            .bank-right {
              flex: 1;
              display: flex;
              flex-direction: column;
              justify-content: flex-start;
              padding-top: 10px;
            }
            .bank-title {
              font-weight: bold;
              margin-bottom: 10px;
              font-size: 13px;
            }
            .bank-row {
              margin: 5px 0;
              font-size: 12px;
            }
            .signature-section {
              width: 350px;
              flex-shrink: 0;
              text-align: right;
              margin-top: 60px;
              padding-top: 10px;
              position: relative;
              page-break-inside: avoid;
            }
            .for-company {
              font-weight: bold;
              margin-bottom: 20px;
              position: relative;
              text-align: right;
              z-index: 0;
            }
            .seal-container {
              position: absolute;
              right: 110px;
              top: -35px;
              z-index: 2;
              pointer-events: none;
            }
            .seal {
              width: 143px;
              height: 143px;
              object-fit: contain;
              opacity: 0.9;
            }
            .signature-line {
              border-top: 2px solid #000;
              width: 200px;
              margin: 70px 0 5px auto;
            }
            .authorised-signatory {
              margin-top: 5px;
            }
            .discount-row { color: #dc2626; }
            .roundoff-positive { color: #16a34a; }
            .roundoff-negative { color: #dc2626; }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="header-left">
              ${logoBase64 ? `<img src="${logoBase64}" alt="Company Logo" class="logo" />` : ''}
            </div>
            <div class="header-center">
              <div class="company-name">${esc(company.name)}</div>
              <div class="company-details">
                ${esc(company.address1)}<br/>
                ${esc(company.address2)}, ${esc(company.city)}-${esc(company.pincode)}<br/>
                Mobile: ${esc(company.mobile1)}${company.mobile2 ? ', ' + esc(company.mobile2) : ''}
                ${company.officePhone ? ' | Office: ' + esc(company.officePhone) : ''}<br/>
                Email: ${esc(company.email)}<br/>
                <span class="gstin">GSTIN/UIN: ${esc(company.gstin)}</span>
              </div>
            </div>
            <div class="header-right"></div>
          </div>

          <div class="invoice-header">
            <div>
              <div class="invoice-title">TAX INVOICE</div>
              <div><strong>${esc(invoice.fullInvoiceNumber)}</strong></div>
              <div>Date: ${esc(invoice.date)}</div>
            </div>
            <div class="state-info">
              <div><strong>State:</strong> ${esc(invoice.state)}</div>
              <div><strong>Code:</strong> ${esc(invoice.stateCode)}</div>
            </div>
          </div>

          <div class="customer-details">
            <div class="customer-label">Bill To:</div>
            <div class="customer-name">${esc(invoice.outletName)}</div>
            ${invoice.outletAddress ? invoice.outletAddress.split('\n').map(line => line.trim()).filter(line => line).map(line => `<div>${esc(line)}</div>`).join('') : ''}
            ${invoice.customerGSTNo ? `<div><strong>GST NO:</strong> ${esc(invoice.customerGSTNo)}</div>` : ''}
          </div>

          <table>
            <thead>
              <tr>
                <th style="width: 5%;">No</th>
                <th style="width: 28%;">Description of Goods</th>
                <th style="width: 8%;">HSN</th>
                <th style="width: 7%;">ROT%</th>
                <th style="width: 9%;">Actual</th>
                <th style="width: 9%;">Billed</th>
                <th style="width: 10%;">Rate</th>
                <th style="width: 10%;">CGST</th>
                <th style="width: 10%;">SGST</th>
                <th style="width: 10%;">Amount</th>
              </tr>
            </thead>
            <tbody>
              ${(invoice.items || []).map((item, index) => `
                <tr>
                  <td>${index + 1}</td>
                  <td class="left">${esc(item.product.name)}</td>
                  <td>${esc(item.product.hsnCode)}</td>
                  <td><strong>${esc(item.rotPercent)}%</strong></td>
                  <td>${esc(item.actualQuantity)}</td>
                  <td><strong>${esc(item.billedQuantity)}</strong></td>
                  <td class="right">₹${money(item.unitPrice)}</td>
                  <td class="right">₹${money(item.cgstAmount)}</td>
                  <td class="right">₹${money(item.sgstAmount)}</td>
                  <td class="right"><strong>₹${money(item.totalAmount)}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
          ${invoice.discountAmount > 0 && (invoice.items || []).some((item) => item.taxableAfterDiscount !== undefined) ? `
          <div style="font-size: 10px; color: #555; margin-top: 4px;">CGST, SGST and Amount on each line are after that line's share of the discount.</div>
          ` : ''}

          <div class="totals-container">
            <div class="amount-words">
              <strong>Total Invoice Amount in Words:</strong><br/>
              ${numberToWords(invoice.grandTotal)}
            </div>

            <table class="totals-table">
              <tr>
                <td class="left">Subtotal (Taxable Amount):</td>
                <td class="right"><strong>₹${money(invoice.subtotal)}</strong></td>
              </tr>
              ${invoice.discountType !== 'none' && invoice.discountAmount > 0 ? `
              <tr class="discount-row">
                <td class="left">Discount (${invoice.discountType === 'flat' ? '₹' + esc(invoice.discountValue) : esc(invoice.discountValue) + '%'}):</td>
                <td class="right"><strong>-₹${money(invoice.discountAmount)}</strong></td>
              </tr>
              <tr>
                <td class="left">After Discount:</td>
                <td class="right"><strong>₹${money(invoice.subtotalAfterDiscount)}</strong></td>
              </tr>
              ` : ''}
              <tr>
                <td class="left">Total CGST:</td>
                <td class="right"><strong>₹${money(invoice.totalCGST)}</strong></td>
              </tr>
              <tr>
                <td class="left">Total SGST:</td>
                <td class="right"><strong>₹${money(invoice.totalSGST)}</strong></td>
              </tr>
              ${invoice.roundOff !== 0 ? `
              <tr class="${invoice.roundOff > 0 ? 'roundoff-positive' : 'roundoff-negative'}">
                <td class="left">Round Off:</td>
                <td class="right"><strong>${invoice.roundOff > 0 ? '+' : ''}₹${money(invoice.roundOff)}</strong></td>
              </tr>
              ` : ''}
              <tr class="grand-total-row">
                <td class="left">GRAND TOTAL:</td>
                <td class="right">₹${money(invoice.grandTotal)}</td>
              </tr>
            </table>
          </div>

          <div class="bank-and-signature-container">
            <div class="bank-details">
              <div class="bank-left">
                ${qrCodeBase64 ? `<img src="${qrCodeBase64}" alt="QR Code" class="qrcode" />` : ''}
              </div>
              <div class="bank-right">
                <div class="bank-title">Company's Bank Details:</div>
                <div class="bank-row"><strong>A/c Holder's Name:</strong> ${esc(company.bankDetails.accountHolder)}</div>
                <div class="bank-row"><strong>Bank Name:</strong> ${esc(company.bankDetails.bankName)}</div>
                <div class="bank-row"><strong>A/c No.:</strong> ${esc(company.bankDetails.accountNumber)}</div>
                <div class="bank-row"><strong>Branch & IFSC Code:</strong> ${esc(company.bankDetails.branch)} & ${esc(company.bankDetails.ifscCode)}</div>
              </div>
            </div>
            <div class="signature-section">
              <div class="for-company">
                For ${esc(company.name)}
                ${sealBase64 ? `<div class="seal-container"><img src="${sealBase64}" alt="Seal" class="seal" /></div>` : ''}
              </div>
              <div class="signature-line"></div>
              <div class="authorised-signatory">Authorised Signatory</div>
            </div>
          </div>
        </body>
      </html>
    `;

    try {
      console.log('PDFService: Calling expo-print...');
      console.log('PDFService: HTML length:', htmlContent.length);

      const { uri } = await Print.printToFileAsync({
        html: htmlContent,
      });

      console.log('PDFService: PDF created successfully at:', uri);

      // Save PDF to permanent storage
      const savedPath = await PDFService.savePDF(uri, invoice.fullInvoiceNumber);
      console.log('PDFService: PDF saved to permanent location:', savedPath);

      return savedPath;
    } catch (error) {
      console.error('PDFService: PDF Generation Error:', error);
      if (error instanceof Error) {
        console.error('PDFService: Error message:', error.message);
        console.error('PDFService: Error stack:', error.stack);
      }
      throw error;
    }
  }

  /**
   * Saves PDF to permanent storage in the app's document directory
   * @param tempUri Temporary URI from expo-print
   * @param invoiceNumber Invoice number for filename
   * @returns Path to saved PDF file
   */
  static async savePDF(tempUri: string, invoiceNumber: string): Promise<string> {
    const savedPath = await storePdf(tempUri, 'invoices', invoiceNumber);
    console.log('PDFService: PDF saved successfully to:', savedPath);
    return savedPath;
  }

  /**
   * Gets list of all saved invoices
   * @returns Array of file info objects
   */
  static async getSavedInvoices(): Promise<FileSystem.FileInfo[]> {
    try {
      const invoicesDir = `${FileSystem.documentDirectory}invoices/`;
      const dirInfo = await FileSystem.getInfoAsync(invoicesDir);

      if (!dirInfo.exists) {
        return [];
      }

      const files = await FileSystem.readDirectoryAsync(invoicesDir);
      const fileInfos = await Promise.all(
        files.map(async (file) => {
          const filePath = `${invoicesDir}${file}`;
          const info = await FileSystem.getInfoAsync(filePath);
          return info;
        })
      );

      // Filter out directories and return only files, sorted by modification time (newest first)
      return fileInfos
        .filter((info): info is FileSystem.FileInfo & { exists: true; modificationTime?: number } =>
          info.exists && !info.isDirectory
        )
        .sort((a, b) => {
          const aTime = a.modificationTime || 0;
          const bTime = b.modificationTime || 0;
          return bTime - aTime; // Newest first
        });
    } catch (error) {
      console.error('PDFService: Error getting saved invoices:', error);
      return [];
    }
  }

  /**
   * Deletes a saved invoice PDF
   * @param filePath Path to the PDF file
   */
  static async deletePDF(filePath: string): Promise<void> {
    try {
      const fileInfo = await FileSystem.getInfoAsync(filePath);
      if (fileInfo.exists) {
        await FileSystem.deleteAsync(filePath, { idempotent: true });
        console.log('PDFService: PDF deleted:', filePath);
      }
    } catch (error) {
      console.error('PDFService: Error deleting PDF:', error);
      throw error;
    }
  }

  static async sharePDF(filePath: string): Promise<void> {
    try {
      // Check if sharing is available
      const isAvailable = await Sharing.isAvailableAsync();

      if (!isAvailable) {
        throw new Error('Sharing is not available on this device');
      }

      // Share the PDF
      await Sharing.shareAsync(filePath, {
        mimeType: 'application/pdf',
        dialogTitle: 'Share Invoice',
        UTI: 'com.adobe.pdf',
      });
    } catch (error) {
      console.error('Share Error:', error);
      throw error;
    }
  }

  /**
   * Generate Receipt Voucher PDF
   */
  static async generateReceiptPDF(receipt: Receipt, companySettings: CompanySettings | null = null): Promise<string> {
    console.log('PDFService: Starting receipt PDF generation');

    const company = completeCompany(companySettings);
    const sealBase64 = SEAL_BASE64;

    // Format date for display (DD/MM/YYYY)
    const dateParts = String(receipt.date || '').split('/');
    const day = dateParts[0] || '';
    const month = dateParts[1] || '';
    const year = dateParts[2] || '';

    // Payment mode display
    const getCashDisplay = () => receipt.paymentMode === 'CASH' ? 'CASH' : '';
    const getBankDisplay = () => receipt.paymentMode === 'BANK' ? `BANK - ${receipt.bankName || ''}` : '';
    const getChequeDisplay = () => receipt.paymentMode === 'CHEQUE' ? `CHEQUE - ${receipt.chequeNumber || ''}` : '';
    const paymentModeText = getCashDisplay() || getBankDisplay() || getChequeDisplay();

    const htmlContent = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <style>
            @page {
              margin: 20px;
              size: A4;
            }
            body { 
              font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
              color: #333;
              padding: 20px 40px;
              position: relative;
            }
            .header {
              text-align: center;
              margin-bottom: 20px;
            }
            .company-name {
              font-size: 24px;
              font-weight: bold;
              margin-bottom: 5px;
              text-transform: uppercase;
            }
            .company-details {
              font-size: 10px;
              color: #666;
              margin-bottom: 5px;
            }
            .title {
              font-size: 16px;
              font-weight: bold;
              text-transform: uppercase;
              margin-top: 10px;
              letter-spacing: 1px;
            }
            .divider {
              border-bottom: 2px solid #000;
              margin-bottom: 10px;
            }
            .info-row {
              display: flex;
              justify-content: space-between;
              margin-bottom: 15px;
              font-size: 12px;
              font-weight: bold;
            }
            table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 0;
            }
            th, td {
              border: 1px solid #000;
              padding: 8px;
              text-align: left;
              font-size: 12px;
              vertical-align: top;
            }
            .col-label {
              width: 150px;
              font-weight: bold;
              background-color: #f9f9f9;
              text-transform: uppercase;
            }
            .payee-name {
              font-size: 16px;
              font-weight: 900;
              text-transform: uppercase;
            }
            .amount-wrapper {
              display: flex;
              align-items: center;
              gap: 5px;
            }
            .amount-value {
              font-size: 20px;
              font-weight: 900;
              letter-spacing: 0.5px;
            }
            .rupee-symbol {
              font-family: DejaVu Sans, sans-serif;
              font-weight: bold;
              font-size: 18px;
              margin-right: 2px;
            }
            .footer-cell {
              height: 60px;
              vertical-align: middle;
            }
            .signature-cell {
              height: 60px;
              vertical-align: bottom;
              position: relative;
            }
            .seal {
              position: absolute; 
              bottom: -20px; 
              right: 10px; 
              width: 90px; 
              height: 90px; 
              transform: rotate(-10deg); 
              mix-blend-mode: multiply;
              opacity: 0.8;
              z-index: 10;
              pointer-events: none;
            }
            .date-boxes {
              display: inline-flex;
              gap: 2px;
            }
            .date-box {
              border: 1px solid #000;
              width: 20px;
              height: 20px;
              display: flex;
              align-items: center;
              justify-content: center;
              font-size: 12px;
              font-weight: bold;
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="company-name">${esc(company.name)}</div>
            <div class="company-details">
              ${esc(company.city)}, Ph. ${esc(company.mobile1)}${company.officePhone ? ', ' + esc(company.officePhone) : ''}
            </div>
            <div class="title">RECEIPT VOUCHER</div>
          </div>

          <div class="divider"></div>

          <div class="info-row">
            <div>No. ${esc(receipt.fullReceiptNumber)}</div>
            <div class="date-boxes">
              ${day.split('').map(d => `<div class="date-box">${esc(d)}</div>`).join('')}
              <div class="date-box">/</div>
              ${month.split('').map(d => `<div class="date-box">${esc(d)}</div>`).join('')}
              <div class="date-box">/</div>
              ${year.split('').map(d => `<div class="date-box">${esc(d)}</div>`).join('')}
            </div>
          </div>

          <!-- Main Details Table -->
          <table>
            <tr>
              <td class="col-label">Mode of Payment</td>
              <td>${esc(receipt.paymentMode)}</td>
            </tr>
            <tr>
              <td class="col-label">Cash / Bank / Cheque</td>
              <td>${esc(paymentModeText)}</td>
            </tr>
            ${receipt.paymentMode === 'CHEQUE' ? `
            <tr>
              <td class="col-label">Cheque Date</td>
              <td>${esc(receipt.chequeDate || '-')}</td>
            </tr>
            ` : ''}
            <tr>
              <td class="col-label">Amount in Words</td>
              <td style="text-transform: capitalize;">${esc(receipt.amountInWords)}</td>
            </tr>
          </table>

          <!-- Amount/Payee Table (Merged Look) -->
          <table style="margin-top: -1px; border-top: none;">
            <tr>
              <td class="footer-cell" style="width: 60%; border-top: none; border-right: 1px solid #000;">
                <div style="font-size: 10px; font-weight: bold; margin-bottom: 5px;">PAYEE:</div>
                <div class="payee-name">${esc(receipt.payeeName)}</div>
                ${receipt.payeeAddress ? `<div style="font-size: 11px; color: #444; margin-top: 2px;">${esc(receipt.payeeAddress.split('\n').map(line => line.trim()).filter(line => line).join(', '))}</div>` : ''}
              </td>
              <td class="footer-cell" style="width: 40%; border-top: none; vertical-align: middle;">
                <div style="font-size: 10px; font-weight: bold;">AMOUNT:</div>
                <div class="amount-wrapper">
                  <span class="rupee-symbol">₹</span> <span class="amount-value">${money(receipt.amount)}</span>
                </div>
              </td>
            </tr>
            <tr>
              <td class="footer-cell" style="border-right: 1px solid #000;">
                <div style="font-size: 10px; font-weight: bold; margin-bottom: 5px;">BALANCE AMOUNT</div>
                <div class="amount-wrapper">
                  <span class="rupee-symbol">₹</span> <span class="amount-value">${money(receipt.balanceAmount)}</span>
                </div>
              </td>
              <td class="signature-cell">
                <div style="font-size: 10px; font-weight: bold; margin-bottom: 15px;">SIGNATURE:</div>
                ${sealBase64 ? `<img src="${sealBase64}" alt="Seal" class="seal" />` : ''}
              </td>
            </tr>
          </table>
        </body>
      </html>
    `;

    try {
      console.log('PDFService: Calling expo-print for receipt...');

      const { uri } = await Print.printToFileAsync({
        html: htmlContent,
      });

      console.log('PDFService: Receipt PDF created successfully at:', uri);

      // Save PDF to permanent storage
      const savedPath = await PDFService.saveReceiptPDF(uri, receipt.fullReceiptNumber);
      console.log('PDFService: Receipt PDF saved to permanent location:', savedPath);

      return savedPath;
    } catch (error) {
      console.error('PDFService: Receipt PDF Generation Error:', error);
      throw error;
    }
  }

  /**
   * Saves Receipt PDF to permanent storage in the app's document directory
   */
  static async saveReceiptPDF(tempUri: string, receiptNumber: string): Promise<string> {
    const savedPath = await storePdf(tempUri, 'receipts', receiptNumber);
    console.log('PDFService: Receipt PDF saved successfully to:', savedPath);
    return savedPath;
  }

  /**
   * Gets list of saved receipt PDFs
   */
  static async getSavedReceipts(): Promise<{ uri: string; name: string; modificationTime?: number; size?: number }[]> {
    try {
      const receiptsDir = `${FileSystem.documentDirectory}receipts/`;
      const dirInfo = await FileSystem.getInfoAsync(receiptsDir);

      if (!dirInfo.exists) {
        return [];
      }

      const files = await FileSystem.readDirectoryAsync(receiptsDir);

      const fileInfos: { uri: string; name: string; modificationTime?: number; size?: number }[] = [];

      for (const file of files) {
        if (file.endsWith('.pdf')) {
          const uri = receiptsDir + file;
          const info = await FileSystem.getInfoAsync(uri);
          if (info.exists) {
            fileInfos.push({
              uri,
              name: file,
              modificationTime: info.modificationTime,
              size: info.size,
            });
          }
        }
      }

      return fileInfos
        .sort((a, b) => {
          const aTime = a.modificationTime || 0;
          const bTime = b.modificationTime || 0;
          return bTime - aTime; // Newest first
        });
    } catch (error) {
      console.error('PDFService: Error getting saved receipts:', error);
      return [];
    }
  }
}

