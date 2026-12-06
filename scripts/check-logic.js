/**
 * Logic checks for the data layer (no phone needed).
 *
 *   node scripts/check-logic.js        (add -v to list every check)
 *
 * Loads the app's real TypeScript through sucrase (already in node_modules via Expo)
 * with AsyncStorage and the Expo file/print/share modules replaced by in-memory fakes.
 * Exit code 1 if any check fails.
 */
const path = require('path');
const Module = require('module');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));

// ---------- fakes ----------
const store = new Map();
const fail = { get: null, set: null }; // set to a RegExp to make matching keys fail
const boom = (kind, key) => {
  if (fail[kind] && fail[kind].test(key)) throw new Error(`fake ${kind} failure for ${key}`);
};
const AsyncStorage = {
  getItem: async (k) => { boom('get', k); return store.has(k) ? store.get(k) : null; },
  setItem: async (k, v) => { boom('set', k); if (typeof v !== 'string') throw new Error('value must be string'); store.set(k, v); },
  removeItem: async (k) => { boom('set', k); store.delete(k); },
  multiGet: async (ks) => ks.map((k) => { boom('get', k); return [k, store.has(k) ? store.get(k) : null]; }),
  multiSet: async (pairs) => { pairs.forEach(([k]) => boom('set', k)); pairs.forEach(([k, v]) => store.set(k, v)); },
  multiRemove: async (ks) => ks.forEach((k) => store.delete(k)),
  getAllKeys: async () => { boom('get', '*keys*'); return [...store.keys()]; },
};
const files = new Map();
const FileSystem = {
  documentDirectory: 'file:///doc/',
  cacheDirectory: 'file:///cache/',
  getInfoAsync: async (p) => ({ exists: files.has(p) || [...files.keys()].some((f) => f.startsWith(p)), isDirectory: p.endsWith('/'), uri: p, size: (files.get(p) || '').length, modificationTime: 1 }),
  makeDirectoryAsync: async () => {},
  writeAsStringAsync: async (p, s) => { files.set(p, s); },
  readAsStringAsync: async (p) => { if (!files.has(p)) throw new Error('no such file'); return files.get(p); },
  readDirectoryAsync: async (d) => [...files.keys()].filter((f) => f.startsWith(d)).map((f) => f.slice(d.length)),
  deleteAsync: async (p) => { files.delete(p); },
  copyAsync: async ({ from, to }) => { files.set(to, files.get(from) || ''); },
  moveAsync: async ({ from, to }) => { files.set(to, files.get(from) || ''); files.delete(from); },
};
const drive = { uploaded: null };
const origLoad = Module._load;
Module._load = function (request) {
  if (request === '@react-native-async-storage/async-storage') return { __esModule: true, default: AsyncStorage };
  if (request === 'expo-file-system/legacy') return FileSystem;
  if (request === 'expo-sharing') return { isAvailableAsync: async () => true, shareAsync: async () => {} };
  if (request === 'expo-print') return { printToFileAsync: async ({ html }) => { const uri = `file:///cache/print-${files.size}.pdf`; files.set(uri, html); return { uri }; } };
  if (/GoogleDriveService$/.test(request)) {
    return { GoogleDriveService: {
      uploadBackup: async (_t, data) => { drive.uploaded = JSON.parse(JSON.stringify(data)); return { success: true, message: 'ok' }; },
      downloadBackup: async () => ({ success: !!drive.uploaded, message: drive.uploaded ? 'ok' : 'none', data: drive.uploaded }),
    } };
  }
  return origLoad.apply(this, arguments);
};
const realLog = console.log;
console.log = () => {}; console.warn = () => {}; console.error = () => {};

const req = (p) => require(path.join(root, p));
const calc = req('src/utils/calculations.ts');
const { numberToWords } = req('src/utils/numberToWords.ts');
const num = req('src/utils/numberInput.ts');
const { withLock } = req('src/services/SafeStore.ts');
const { StorageService } = req('src/services/StorageService.ts');
const { OutletService } = req('src/services/OutletService.ts');
const { StockService } = req('src/services/StockService.ts');
const { InvoiceCounterService } = req('src/services/InvoiceCounterService.ts');
const { ReceiptCounterService } = req('src/services/ReceiptCounterService.ts');
const { InvoiceStorageService } = req('src/services/InvoiceStorageService.ts');
const { ReceiptStorageService } = req('src/services/ReceiptStorageService.ts');
const { CompanySettingsService } = req('src/services/CompanySettingsService.ts');
const { BackupService } = req('src/services/BackupService.ts');

let fails = 0, passes = 0;
const check = (name, ok, detail) => {
  if (ok) passes++; else fails++;
  if (!ok || process.argv.includes('-v')) realLog(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  -> ' + detail : ''}`);
};
const throws = async (fn) => { try { await fn(); return false; } catch (e) { return true; } };
const reset = () => { store.clear(); files.clear(); fail.get = fail.set = null; drive.uploaded = null; };

const product = (id, extra = {}) => ({ id, name: 'P' + id, hsnCode: '1', basePrice: 100, gstRate: 18, unit: 'Pcs', stock: 10, ...extra });
const line = (p, qty, price = p.basePrice) => ({ id: 'L' + p.id + Math.random(), product: p, actualQuantity: qty, ...calc.calculateLineItem(p, qty, price) });
const invoice = (id, n, items, extra = {}) => ({
  id, invoiceNumber: String(n), invoicePrefix: 'INV', fullInvoiceNumber: `INV-${n}`, date: '01/01/2026',
  outletName: 'Shop', outletAddress: 'Addr', state: 'Kerala', stateCode: '32', items,
  discountType: 'none', discountValue: 0, ...calc.calculateInvoiceTotals({ items }),
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, Number(n) || 0)).toISOString(), ...extra,
});
const receipt = (id, n) => ({ id, receiptNumber: String(n), receiptPrefix: 'REC', fullReceiptNumber: `REC-${n}`, date: '01/01/2026', paymentMode: 'CASH', payeeName: 'Shop', amount: 100, amountInWords: 'x', balanceAmount: 0, createdAt: new Date(Date.UTC(2026, 0, 2, 0, 0, n)).toISOString() });

(async () => {
  // ---------- typed numbers ----------
  check('parseAmount "1,500" is 1500', num.parseAmount('1,500') === 1500);
  check('parseAmount "₹ 1,23,456.50"', num.parseAmount('₹ 1,23,456.50') === 123456.5);
  check('parseAmount "Rs. 250"', num.parseAmount('Rs. 250') === 250);
  check('parseAmount "12." is 12', num.parseAmount('12.') === 12);
  check('parseAmount ".5" is 0.5', num.parseAmount('.5') === 0.5);
  check('parseAmount rejects text, minus, two dots, blank', ['abc', '-5', '1.2.3', '', '.', '12abc'].every((t) => Number.isNaN(num.parseAmount(t))));
  check('sanitizeDecimalText keeps "12." while typing', num.sanitizeDecimalText('12.') === '12.');
  check('sanitizeDecimalText "12.756" to 2 places', num.sanitizeDecimalText('12.756') === '12.75');
  check('sanitizeDecimalText whole numbers', num.sanitizeDecimalText('1,2.5', 0) === '125');
  check('roundToPaise 1.005 is 1.01', num.roundToPaise(1.005) === 1.01);

  // ---------- amount in words ----------
  check('words 10.999', numberToWords(10.999) === 'Eleven Rupees Only', numberToWords(10.999));
  check('words 0.50', numberToWords(0.5) === 'Fifty Paise Only', numberToWords(0.5));
  check('words 1', numberToWords(1) === 'One Rupee Only', numberToWords(1));
  check('words 1234.05', numberToWords(1234.05) === 'One Thousand Two Hundred Thirty Four Rupees and Five Paise Only', numberToWords(1234.05));
  check('words 12345678', numberToWords(12345678) === 'One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Rupees Only', numberToWords(12345678));
  check('words negative has no "undefined"', numberToWords(-5) === 'Minus Five Rupees Only', numberToWords(-5));
  check('words NaN / Infinity / text do not crash', [NaN, Infinity, 'abc', undefined, null].every((v) => numberToWords(v) === 'Zero Rupees Only'));
  check('words 0', numberToWords(0) === 'Zero Rupees Only');
  check('words 99.995 rolls to 100', numberToWords(99.995) === 'One Hundred Rupees Only', numberToWords(99.995));

  // ---------- invoice maths guards ----------
  const p18 = product('a'), p5 = product('b', { gstRate: 5, basePrice: 250 });
  const items = [line(p18, 10), line(p5, 4)];
  const base = calc.calculateInvoiceTotals({ items });
  for (const bad of [-500, NaN, undefined, null, 'x']) {
    const t = calc.calculateInvoiceTotals({ items, discountType: 'flat', discountValue: bad });
    check(`flat discount ${String(bad)} is treated as none`, t.grandTotal === base.grandTotal && t.discountAmount === 0, JSON.stringify(t));
  }
  const over = calc.calculateInvoiceTotals({ items, discountType: 'percent', discountValue: 250 });
  check('percent discount above 100 is capped', over.grandTotal === 0 && over.discountAmount === base.subtotal, JSON.stringify(over));
  const nanLine = calc.calculateLineItem(p18, NaN, 100);
  check('NaN quantity gives a zero line, not NaN', Object.values(nanLine).every((v) => Number.isFinite(v)) && nanLine.totalAmount === 0, JSON.stringify(nanLine));
  const zeroGst = calc.calculateLineItem(product('z', { gstRate: 0 }), 2, 50);
  check('0% GST line', zeroGst.cgstAmount === 0 && zeroGst.totalAmount === 100 && zeroGst.rotPercent === 0);
  check('validateDiscount rejects NaN', calc.validateDiscount('flat', NaN, 100).valid === false);

  // ---------- printed lines add up to the totals (to the paisa) ----------
  const paise = (x) => Math.round(x * 100);
  const sumP = (lines, f) => lines.reduce((s, l) => s + paise(l[f]), 0);
  const addsUp = (res) => {
    const t = res.totals, L = res.items;
    return sumP(L, 'taxableAfterDiscount') === paise(t.subtotalAfterDiscount)
      && sumP(L, 'taxableAmount') === paise(t.subtotal)
      && paise(t.subtotal) - paise(t.discountAmount) === paise(t.subtotalAfterDiscount)
      && sumP(L, 'cgstAmount') === paise(t.totalCGST)
      && sumP(L, 'sgstAmount') === paise(t.totalSGST)
      && sumP(L, 'totalAmount') === paise(t.totalBeforeRoundOff)
      && paise(t.totalBeforeRoundOff) + paise(t.roundOff) === paise(t.grandTotal)
      && L.every((l) => l.taxableAfterDiscount >= 0 && l.taxableAfterDiscount <= l.taxableAmount);
  };
  const one = calc.calculateInvoice({ items: [line(product('d', { basePrice: 1000 }), 1)], discountType: 'percent', discountValue: 10 });
  check('10% off Rs 1000 at 18%: line prints CGST 81, total CGST 81', one.items[0].cgstAmount === 81 && one.totals.totalCGST === 81 && one.items[0].totalAmount === 1062, JSON.stringify(one.items[0]));
  const three = [line(product('x', { basePrice: 33.33 }), 3), line(product('y', { gstRate: 5, basePrice: 12.5 }), 7), line(product('w', { gstRate: 12, basePrice: 0.99 }), 1)];
  for (const [type, value] of [['flat', 10.01], ['percent', 7.5], ['flat', 0.01], ['percent', 100], ['none', 0]]) {
    const res = calc.calculateInvoice({ items: three, discountType: type, discountValue: value });
    check(`three lines, ${type} ${value}: columns add up to the totals`, addsUp(res), JSON.stringify(res.totals));
  }
  const plain = calc.calculateInvoice({ items: three });
  check('no discount: printed lines equal the line calculation', plain.items.every((l, i) => l.cgstAmount === three[i].cgstAmount && l.totalAmount === three[i].totalAmount && l.taxableAfterDiscount === three[i].taxableAmount));
  // Old maths rounded the summed tax: 10.03 at 18% twice printed 0.90 + 0.90 but a total of 1.81.
  const half = calc.calculateInvoice({ items: [line(product('h', { basePrice: 10.03 }), 1), line(product('k', { basePrice: 10.03 }), 1)], enableRoundOff: false });
  check('total CGST is the sum of the printed line CGST (0.90 + 0.90 = 1.80)', half.totals.totalCGST === 1.8 && half.items[0].cgstAmount === 0.9, JSON.stringify(half.totals));
  check('1.005 rupees rounds to 1.01, not 1.00', calc.calculateLineItem(product('r', { gstRate: 0 }), 1, 1.005).taxableAmount === 1.01);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let random = 0;
  for (let n = 0; n < 500; n++) {
    const rates = [0, 0.25, 3, 5, 12, 18, 28];
    const ls = Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, i) =>
      line(product('q' + i, { gstRate: rates[Math.floor(rnd() * rates.length)] }), Math.round(rnd() * 50000) / 1000, Math.round(rnd() * 5000000) / 10000));
    const type = ['none', 'flat', 'percent'][Math.floor(rnd() * 3)];
    const value = type === 'flat' ? Math.round(rnd() * 200000) / 100 : Math.round(rnd() * 10000) / 100;
    const res = calc.calculateInvoice({ items: ls, discountType: type, discountValue: value, enableRoundOff: rnd() < 0.8 });
    if (addsUp(res) && Math.abs(res.totals.roundOff) <= 0.5) random++;
  }
  check('500 random invoices: every one adds up to the paisa', random === 500, `${random} of 500`);

  // ---------- products: a failed read must never wipe the list ----------
  reset();
  await StorageService.addProduct(product('1')); await StorageService.addProduct(product('2'));
  fail.get = /@products/;
  check('getProducts throws when storage read fails', await throws(() => StorageService.getProducts()));
  check('addProduct refuses when the list cannot be read', await throws(() => StorageService.addProduct(product('3'))));
  check('stock deduction refuses when the list cannot be read', await throws(() => StockService.deductStockForInvoice([line(product('1'), 1)])));
  const v = await StockService.validateStockForInvoice([line(product('1'), 1)]);
  check('stock check says "could not check", not "ok", on a failed read', v.valid === false);
  fail.get = null;
  check('both products are still there afterwards', (await StorageService.getProducts()).length === 2);
  store.set('@products', '{not json');
  check('damaged product data: read throws', await throws(() => StorageService.getProducts()));
  check('damaged product data: add refuses and a copy is kept', (await throws(() => StorageService.addProduct(product('9')))) && [...store.keys()].some((k) => k.startsWith('@products__damaged_')) && store.get('@products') === '{not json');

  // ---------- products: two saves at once ----------
  reset();
  await Promise.all(Array.from({ length: 20 }, (_, i) => StorageService.addProduct(product('c' + i))));
  check('20 products added at the same moment are all kept', (await StorageService.getProducts()).length === 20);
  check('adding the same product id twice is refused', await throws(() => StorageService.addProduct(product('c1'))));

  // ---------- stock ----------
  reset();
  await StorageService.saveProducts([product('s', { stock: 10 }), product('u', { stock: undefined }), product('n', { stock: null })]);
  const s = product('s');
  let r = await StockService.validateStockForInvoice([line(s, 7), line(s, 7)]);
  check('same product on two lines: 7 + 7 of 10 is refused', r.valid === false, r.message);
  r = await StockService.validateStockForInvoice([line(s, 4), line(s, 6)]);
  check('same product on two lines: 4 + 6 of 10 is allowed', r.valid === true);
  await StockService.deductStockForInvoice([line(s, 4), line(s, 3)]);
  check('deduct 4 + 3 leaves 3', (await StockService.getProductStock('s')) === 3);
  await StockService.restoreStockForInvoice([line(s, 4), line(s, 3)]);
  check('restore puts back exactly 7 (10 again)', (await StockService.getProductStock('s')) === 10);
  await StockService.deductStockForInvoice([line(s, NaN), line(product('gone'), 2)]);
  check('NaN quantity and unknown product leave stock a number', (await StockService.getProductStock('s')) === 10);
  await StockService.deductStockForInvoice([line(s, 0.1), line(s, 0.2)]);
  check('decimal stock has no float dust (10 - 0.3 = 9.7)', (await StockService.getProductStock('s')) === 9.7, String(await StockService.getProductStock('s')));
  check('updateProductStock rejects NaN', await throws(() => StockService.updateProductStock('s', NaN)));
  check('isOutOfStock(null/NaN/undefined) is true, no crash', [null, NaN, undefined].every((x) => StockService.isOutOfStock(x)));
  await Promise.all(Array.from({ length: 10 }, () => StockService.deductStockForInvoice([line(s, 0.5)])));
  check('10 deductions at once all count (9.7 - 5 = 4.7)', (await StockService.getProductStock('s')) === 4.7, String(await StockService.getProductStock('s')));

  // ---------- which quantity leaves stock: Actual on new invoices, Billed on old ones ----------
  reset();
  await StorageService.saveProducts([product('s', { stock: 20 })]);
  const twoQty = (actual, billed) => ({ ...line(s, billed), actualQuantity: actual });
  check('Actual 12, Billed 8.5 takes out 12', StockService.quantityToTakeOut(twoQty(12, 8.5)) === 12);
  check('no Actual typed: Billed 5 is taken out', StockService.quantityToTakeOut(twoQty(0, 5)) === 5);
  const fresh = StockService.withStockQuantities([twoQty(12, 8.5)]);
  check('new invoice line records 12 as its stock quantity', fresh[0].stockQuantity === 12);
  r = await StockService.validateStockForInvoice(StockService.withStockQuantities([twoQty(25, 1)]));
  check('Actual 25 of stock 20 is refused although Billed is 1', r.valid === false, r.message);
  await StockService.deductStockForInvoice(fresh);
  check('new invoice: stock 20 - Actual 12 = 8', (await StockService.getProductStock('s')) === 8);
  await StockService.restoreStockForInvoice(fresh);
  check('deleting it gives back 12 (20 again)', (await StockService.getProductStock('s')) === 20);
  const oldLine = twoQty(12, 8.5); // saved by an older version: no stockQuantity
  await StockService.deductStockForInvoice([oldLine]);
  await StockService.restoreStockForInvoice([oldLine]);
  check('old invoice: delete gives back what it took (Billed), stock 20 again', (await StockService.getProductStock('s')) === 20);
  await StockService.restoreStockForInvoice([oldLine]);
  check('old invoice restore gives back Billed 8.5, not Actual 12', (await StockService.getProductStock('s')) === 28.5, String(await StockService.getProductStock('s')));

  // ---------- numbering ----------
  reset();
  const got = await Promise.all(Array.from({ length: 25 }, () => InvoiceCounterService.reserveNextInvoiceNumber('INV')));
  check('25 numbers reserved at the same moment are all different', new Set(got.map((g) => g.fullNumber)).size === 25);
  check('blank prefix falls back to INV, never "-1"', (await InvoiceCounterService.getNextInvoiceNumber('   ')).fullNumber === 'INV-26', (await InvoiceCounterService.getNextInvoiceNumber('   ')).fullNumber);
  check('"inv " and "INV" share one counter', (await InvoiceCounterService.getNextInvoiceNumber('inv ')).number === '26');
  store.set('@invoice_counter', JSON.stringify({ 'KTM ': 40, ktm: '55', KTM: 12 }));
  check('old counters stored under variants: highest wins', (await InvoiceCounterService.getCurrentCounter('KTM')) === 55);
  await InvoiceCounterService.useInvoiceNumber('KTM', 30);
  check('using a lower manual number does not move the counter down', (await InvoiceCounterService.getCurrentCounter('KTM')) === 55);
  await InvoiceCounterService.useInvoiceNumber('KTM', 60); await InvoiceCounterService.useInvoiceNumber('KTM', 60);
  check('using a higher number moves it up, once', (await InvoiceCounterService.getCurrentCounter('KTM')) === 60);
  await InvoiceCounterService.resetCounter('KTM', 0);
  check('reset really resets (no stale variant left)', (await InvoiceCounterService.getCurrentCounter('KTM')) === 0 && Object.keys(JSON.parse(store.get('@invoice_counter'))).length === 1);
  fail.get = /@invoice_counter/;
  check('reserve refuses when the counter cannot be read (no restart from 1)', await throws(() => InvoiceCounterService.reserveNextInvoiceNumber('INV')));
  check('preview number does not crash on a failed read', (await InvoiceCounterService.getNextInvoiceNumber('INV')).number === '1');
  check('strict preview throws on a failed read', await throws(() => InvoiceCounterService.getNextInvoiceNumberStrict('INV')));
  fail.get = null;
  check('parse "KTM-24-101"', JSON.stringify(InvoiceCounterService.parseInvoiceNumber('KTM-24-101')) === '{"prefix":"KTM-24","number":101}');
  check('parse rejects "INV-", "INV", "INV-1a"', ['INV-', 'INV', 'INV-1a', '-5'].every((t) => InvoiceCounterService.parseInvoiceNumber(t) === null));
  check('receipt blank prefix falls back to REC', (await ReceiptCounterService.reserveNextReceiptNumber('')).fullNumber === 'REC-1');

  // ---------- invoices: one row each, upgrade from the old single list ----------
  reset();
  const old = [invoice('100', 1, items), invoice('101', 2, items), invoice('101', 3, items), invoice('', 4, items)];
  store.set('@invoices', JSON.stringify(old));
  let all = await InvoiceStorageService.getAllInvoices();
  check('upgrade keeps all 4 old invoices (even two with the same id and one with none)', all.length === 4 && new Set(all.map((i) => i.id)).size === 4, all.map((i) => i.id).join(','));
  check('upgrade removes the old list only after copying', !store.has('@invoices') && [...store.keys()].filter((k) => k.startsWith('@invoice:')).length === 4);
  check('order is oldest first', all.map((i) => i.invoiceNumber).join(',') === '1,2,3,4');
  await InvoiceStorageService.saveInvoice(invoice('200', 5, items));
  await InvoiceStorageService.saveInvoice(invoice('200', 5, items));
  check('saving the same invoice twice keeps one copy', (await InvoiceStorageService.getAllInvoices()).length === 5);
  fail.get = /@invoice:|\*keys\*/;
  check('a failed read is an error, not "no invoices"', await throws(() => InvoiceStorageService.getAllInvoices()));
  await InvoiceStorageService.saveInvoice(invoice('300', 6, items)).catch(() => {});
  fail.get = null;
  all = await InvoiceStorageService.getAllInvoices();
  check('saving during a read failure does not wipe the others', all.length >= 5, String(all.length));
  store.set('@invoice:bad', '{oops');
  check('one damaged row is skipped, the rest still load', (await InvoiceStorageService.getAllInvoices()).length === all.length);
  store.delete('@invoice:bad');
  await InvoiceStorageService.deleteInvoice('200');
  check('delete removes exactly one', (await InvoiceStorageService.getAllInvoices()).length === all.length - 1);
  check('findByFullNumber ignores case and spaces', (await InvoiceStorageService.findByFullNumber(' inv-2 ')).length === 1);

  // upgrade interrupted: rows written, old list not yet removed -> no doubles
  reset();
  store.set('@invoices', JSON.stringify([invoice('1', 1, items), invoice('2', 2, items)]));
  fail.set = /^@invoices$/; // removal of the old list fails
  await InvoiceStorageService.getAllInvoices().catch(() => {});
  fail.set = null;
  check('upgrade interrupted before cleanup: second try does not duplicate', (await InvoiceStorageService.getAllInvoices()).length === 2 && !store.has('@invoices'));

  // upgrade when the old list cannot be read: nothing lost, nothing written
  reset();
  store.set('@invoices', JSON.stringify([invoice('1', 1, items)]));
  fail.get = /^@invoices$/;
  check('old list unreadable: save refuses', await throws(() => InvoiceStorageService.saveInvoice(invoice('9', 9, items))));
  fail.get = null;
  check('old list unreadable: afterwards the old invoice is still there', (await InvoiceStorageService.getAllInvoices()).length === 1);

  // many invoices: far beyond the 2 MB single-row limit of the old layout
  reset();
  const big = Array.from({ length: 3000 }, (_, i) => invoice('b' + i, i + 1, items));
  store.set('@invoices', JSON.stringify(big));
  all = await InvoiceStorageService.getAllInvoices();
  const largestRow = Math.max(...[...store.entries()].filter(([k]) => k.startsWith('@invoice:')).map(([, val]) => val.length));
  check('3000 invoices upgrade and load; largest row stays small', all.length === 3000 && largestRow < 20000, `largest row ${largestRow} bytes`);

  // receipts
  reset();
  store.set('@receipts', JSON.stringify([receipt('r1', 1), receipt('r2', 2)]));
  await ReceiptStorageService.saveReceipt(receipt('r3', 3));
  check('receipts upgrade and add', (await ReceiptStorageService.getAllReceipts()).length === 3 && !store.has('@receipts'));
  await ReceiptStorageService.deleteReceipt('r2');
  check('receipt delete', (await ReceiptStorageService.getAllReceipts()).map((x) => x.id).join(',') === 'r1,r3');

  // ---------- company settings ----------
  reset();
  store.set('@company_settings', '{}');
  let cs = await CompanySettingsService.getSettings();
  check('empty stored settings still have bank details and every field', cs.bankDetails && cs.bankDetails.accountHolder === '' && cs.name === '');
  store.set('@company_settings', JSON.stringify({ name: 'ACME', bankDetails: { bankName: 'SBI' } }));
  cs = await CompanySettingsService.getSettingsStrict();
  check('partial settings are completed, saved values kept', cs.name === 'ACME' && cs.bankDetails.bankName === 'SBI' && cs.bankDetails.ifscCode === '');
  fail.get = /@company_settings/;
  check('strict settings read throws on failure (no blank letterhead)', await throws(() => CompanySettingsService.getSettingsStrict()));
  fail.get = null;

  // ---------- backup and restore ----------
  reset();
  await StorageService.saveProducts([product('1'), product('2')]);
  await OutletService.addOutlet({ name: 'Shop A', address: 'x' });
  await CompanySettingsService.saveSettings({ ...(await CompanySettingsService.getSettings()), name: 'ACME', invoicePrefix: 'INV', receiptPrefix: 'REC' });
  for (let i = 1; i <= 5; i++) { await InvoiceStorageService.saveInvoice(invoice('i' + i, i, items)); await InvoiceCounterService.useInvoiceNumber('INV', i); }
  for (let i = 1; i <= 3; i++) { await ReceiptStorageService.saveReceipt(receipt('r' + i, i)); await ReceiptCounterService.useReceiptNumber('REC', i); }
  check('no backup yet: status is null (no false "last backup")', (await BackupService.getBackupStatus()) === null);
  store.set('backup_metadata', JSON.stringify({ lastBackupDate: '2026-01-01T00:00:00Z', totalInvoices: 9, totalProducts: 2 }));
  check('stamp written by the old app is not shown as a real backup', (await BackupService.getBackupStatus()) === null);
  const filePath = await BackupService.exportData();
  const file = JSON.parse(files.get(filePath));
  check('backup file holds invoices, receipts and both counters', file.invoices.length === 5 && file.receipts.length === 3 && file.invoiceCounters.INV === 5 && file.receiptCounters.REC === 3 && file.products.length === 2 && file.outlets.length === 1 && file.companySettings.name === 'ACME');
  const status = await BackupService.getBackupStatus();
  check('after a real backup the status has date and counts', !!status && !!status.lastBackupDate && status.totalInvoices === 5 && status.totalReceipts === 3);
  fail.get = /@invoice:|\*keys\*/;
  check('backup refuses (throws) if invoices cannot be read', await throws(() => BackupService.exportData()));
  fail.get = null;

  // restore on a new, empty phone
  const snapshot = files.get(filePath);
  reset(); files.set('file:///pick/backup.json', snapshot);
  let res = await BackupService.restoreFromBackup('file:///pick/backup.json');
  check('restore on an empty phone succeeds', res.success, res.message);
  check('restore brings back invoices, receipts, products, outlets, settings', (await InvoiceStorageService.getAllInvoices()).length === 5 && (await ReceiptStorageService.getAllReceipts()).length === 3 && (await StorageService.getProducts()).length === 2 && (await OutletService.getOutlets()).length === 1 && (await CompanySettingsService.getSettings()).name === 'ACME');
  check('next invoice after restore is INV-6, receipt REC-4', (await InvoiceCounterService.getNextInvoiceNumber('INV')).fullNumber === 'INV-6' && (await ReceiptCounterService.getNextReceiptNumber('REC')).fullNumber === 'REC-4');

  // restore an OLD backup onto a phone that has moved on
  for (let i = 6; i <= 9; i++) { await InvoiceStorageService.saveInvoice(invoice('i' + i, i, items)); await InvoiceCounterService.useInvoiceNumber('INV', i); }
  res = await BackupService.restoreFromBackup('file:///pick/backup.json');
  check('restoring an older backup keeps newer invoices', res.success && (await InvoiceStorageService.getAllInvoices()).length === 9, res.message);
  check('restoring an older backup does not wind numbering back', (await InvoiceCounterService.getNextInvoiceNumber('INV')).fullNumber === 'INV-10');

  // counters lower than the documents in the backup
  reset();
  files.set('file:///pick/b2.json', JSON.stringify({ version: '3.0', invoices: [invoice('x', 77, items)], receipts: [receipt('y', 12)], invoiceCounters: { INV: 3 }, receiptCounters: {} }));
  res = await BackupService.restoreFromBackup('file:///pick/b2.json');
  check('numbering is at least the highest restored document', res.success && (await InvoiceCounterService.getCurrentCounter('INV')) === 77 && (await ReceiptCounterService.getCurrentCounter('REC')) === 12);

  // old-format backup (made before invoices were included)
  reset();
  await InvoiceStorageService.saveInvoice(invoice('keep', 4, items)); await InvoiceCounterService.useInvoiceNumber('INV', 4);
  files.set('file:///pick/old.json', JSON.stringify({ version: '2.0', products: [product('1')], companySettings: { name: 'OLD' }, invoiceCounters: { INV: 2 }, outlets: [], invoiceCounter: 2 }));
  res = await BackupService.restoreFromBackup('file:///pick/old.json');
  check('old-format backup restores, keeps invoices, does not lower numbering, says it has no invoices', res.success && /older version/.test(res.message) && (await InvoiceStorageService.getAllInvoices()).length === 1 && (await InvoiceCounterService.getCurrentCounter('INV')) === 4 && (await CompanySettingsService.getSettings()).bankDetails.bankName === '', res.message);

  // bad files: nothing may be written
  for (const [label, text] of [['{}', '{}'], ['not json', 'hello'], ['a list', '[1,2]'], ['products not a list', '{"products":"x"}'], ['product without id', '{"products":[{"name":"a"}]}'], ['invoice without items', '{"invoices":[{"id":"1","fullInvoiceNumber":"INV-1"}]}'], ['companySettings {} only', '{"companySettings":{}}']]) {
    reset(); await StorageService.saveProducts([product('mine')]);
    const before = JSON.stringify([...store.entries()]);
    files.set('file:///pick/bad.json', text);
    res = await BackupService.restoreFromBackup('file:///pick/bad.json');
    check(`bad backup (${label}) is refused and changes nothing`, res.success === false && JSON.stringify([...store.entries()]) === before, res.message);
  }

  // Google Drive round trip uses the same data and rules
  reset();
  await StorageService.saveProducts([product('1')]);
  await InvoiceStorageService.saveInvoice(invoice('g1', 1, items)); await InvoiceCounterService.useInvoiceNumber('INV', 1);
  res = await BackupService.syncToGoogleDrive('token');
  check('Drive upload includes invoices and stamps the sync', res.success && drive.uploaded.invoices.length === 1 && !!(await BackupService.getBackupStatus()).lastSyncDate);
  const up = drive.uploaded; reset(); drive.uploaded = up;
  res = await BackupService.restoreFromGoogleDrive('token');
  check('Drive restore brings invoices back', res.success && (await InvoiceStorageService.getAllInvoices()).length === 1 && (await InvoiceCounterService.getCurrentCounter('INV')) === 1, res.message);

  // ---------- lock helper ----------
  const order = [];
  await Promise.all([withLock('k', async () => { await new Promise((done) => setTimeout(done, 20)); order.push(1); }), withLock('k', async () => { order.push(2); })]);
  const afterThrow = await withLock('k', async () => { throw new Error('x'); }).catch(() => withLock('k', async () => 'ok'));
  check('lock runs tasks in order and survives a failing task', order.join() === '1,2' && afterThrow === 'ok');

  // ---------- saved PDF files joined to their records ----------
  {
    const { linkFilesToRecords } = req('src/services/SavedDocuments.ts');
    const { parseDocumentFileName, documentFileBase } = req('src/services/PDFService.ts');
    const rec = (id, number, createdAt, pdfFileName) => ({ id, fullInvoiceNumber: number, createdAt, pdfFileName });
    const file = (name, iso) => ({ uri: `file:///docs/invoices/${name}`, size: 10, modificationTime: Math.floor(Date.parse(iso) / 1000) });
    const numberOf = (r) => r.fullInvoiceNumber;
    const find = (list, name) => list.find((e) => e.uri && e.uri.endsWith('/' + name));

    check('file name carries number and day', documentFileBase('KTM-12') === 'KTM_12' && parseDocumentFileName('KTM_12_2026-01-25.pdf').base === 'KTM_12' && parseDocumentFileName('KTM_12_2026-01-25_r2.pdf').date === '2026-01-25', JSON.stringify(parseDocumentFileName('KTM_12_2026-01-25_r2.pdf')));

    // exact link wins even when number and day point elsewhere
    let list = linkFilesToRecords(
      [file('INV_5_2026-12-06.pdf', '2026-12-06T05:00:00Z'), file('INV_5_2026-12-06_r2.pdf', '2026-12-06T06:00:00Z')],
      [rec('a', 'INV-5', '2026-12-06T05:00:00Z', 'INV_5_2026-12-06.pdf'), rec('b', 'INV-5', '2026-12-06T06:00:00Z', 'INV_5_2026-12-06_r2.pdf')],
      numberOf
    );
    check('PDF is joined to the record that names it', list.length === 2 && find(list, 'INV_5_2026-12-06.pdf').record.id === 'a' && find(list, 'INV_5_2026-12-06_r2.pdf').record.id === 'b');

    // older documents: number + day; same number on two days must not be mixed up
    list = linkFilesToRecords(
      [file('CINV_1_2026-03-31.pdf', '2026-03-31T18:07:50Z'), file('CINV_1_2026-04-02.pdf', '2026-04-02T14:22:36Z')],
      [rec('m', 'CINV-1', '2026-03-31T18:07:49Z'), rec('early', 'CINV-1', '2026-04-02T14:02:10Z'), rec('late', 'CINV-1', '2026-04-02T14:22:35Z')],
      numberOf
    );
    const noPdf = list.filter((e) => e.uri === null);
    check('old PDFs are joined by number and day', find(list, 'CINV_1_2026-03-31.pdf').record.id === 'm');
    check('two old invoices sharing one file: the file goes to the later one', find(list, 'CINV_1_2026-04-02.pdf').record.id === 'late' && noPdf.length === 1 && noPdf[0].record.id === 'early' && noPdf[0].key === 'record:early');

    // a record that names a missing file must not grab another invoice's file
    list = linkFilesToRecords(
      [file('INV_7_2026-12-06.pdf', '2026-12-06T05:00:00Z')],
      [rec('new', 'INV-7', '2026-12-06T09:00:00Z', 'INV_7_2026-12-06_r2.pdf'), rec('old', 'INV-7', '2026-12-06T05:00:00Z')],
      numberOf
    );
    check('a record whose own PDF is missing does not take another PDF', find(list, 'INV_7_2026-12-06.pdf').record.id === 'old' && list.filter((e) => e.uri === null)[0].record.id === 'new');

    // a PDF made again months later still shows and sorts by the invoice's own time
    list = linkFilesToRecords(
      [file('INV_1_2026-12-06.pdf', '2026-12-06T05:00:00Z'), file('INV_2_2026-02-01.pdf', '2026-02-01T05:00:00Z')],
      [rec('jan', 'INV-1', '2026-01-25T05:00:00Z', 'INV_1_2026-12-06.pdf'), rec('feb', 'INV-2', '2026-02-01T05:00:00Z')],
      numberOf
    );
    check('a PDF created again later keeps the invoice in date order', list[0].record.id === 'feb' && list[1].modificationTime === Date.parse('2026-01-25T05:00:00Z') / 1000);

    // summaries, stray files and nothing stored
    list = linkFilesToRecords([file('Summary_Jan-2026_1769367922681.pdf', '2026-01-26T00:00:00Z'), file('notes.txt', '2026-01-26T00:00:00Z'), file('ODD.pdf', '2026-01-27T00:00:00Z')], [], numberOf);
    check('summaries are listed as summaries, other files are ignored or left unlinked', list.length === 2 && list.find((e) => e.kind === 'summary').name === 'Summary Jan-2026' && find(list, 'ODD.pdf').record === undefined, JSON.stringify(list.map((e) => e.name)));

    // every record appears exactly once
    const many = []; const manyFiles = [];
    for (let n = 1; n <= 50; n++) { many.push(rec('r' + n, 'INV-' + n, new Date(Date.UTC(2026, 0, 1 + (n % 5), 6, n)).toISOString())); if (n % 3) manyFiles.push(file(`INV_${n}_2026-01-0${1 + (n % 5)}.pdf`, new Date(Date.UTC(2026, 0, 1 + (n % 5), 6, n)).toISOString())); }
    list = linkFilesToRecords(manyFiles, many, numberOf);
    const ids = list.filter((e) => e.record).map((e) => e.record.id);
    check('every record is listed once, with its own PDF', ids.length === 50 && new Set(ids).size === 50 && list.every((e) => !e.uri || e.uri.includes(`/${e.record.fullInvoiceNumber.replace('-', '_')}_`)));
  }

  realLog(`\n${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { realLog('CRASH', e); process.exit(2); });
