import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Image,
  Platform,
  Linking,
  BackHandler,
} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { StatusBar } from 'expo-status-bar';
import { useTheme } from '../contexts/ThemeContext';
import { Invoice } from '../types/invoice';
import { CompanySettings } from '../types/company';
import { PDFService } from '../services/PDFService';
import { CompanySettingsService } from '../services/CompanySettingsService';
import { InvoiceCounterService } from '../services/InvoiceCounterService';
import { InvoiceStorageService } from '../services/InvoiceStorageService';
import { StockService } from '../services/StockService';
import { numberToWords } from '../utils/numberToWords';
import { withLock } from '../services/SafeStore';

const PDF_TIMEOUT_MS = 15000; // a print that takes longer than this is treated as failed

/** How far saving this invoice has got, so "Try Again" continues instead of starting over. */
type SaveProgress = {
  invoice: Invoice | null; // the invoice with its final number, once that is decided
  pdfPath: string | null;
  recordSaved: boolean;
  numberUsed: boolean;
  stockDone: boolean;
};

/**
 * One attempt at printing. If it runs past the time limit the attempt counts as failed,
 * and the PDF it may still produce later is thrown away so no stray file is left.
 */
const printOnce = (invoice: Invoice, settings: CompanySettings): Promise<string> =>
  new Promise((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      reject(new Error('PDF generation timed out. Please try again.'));
    }, PDF_TIMEOUT_MS);
    PDFService.generateInvoicePDF(invoice, settings).then(
      (path) => {
        clearTimeout(timer);
        if (timedOut) {
          PDFService.deletePDF(path).catch(() => undefined);
        } else {
          resolve(path);
        }
      },
      (error) => {
        clearTimeout(timer);
        if (!timedOut) reject(error);
      }
    );
  });

/** Printing sometimes fails the first time on a cold start: try once more before giving up. */
const printWithRetry = async (invoice: Invoice, settings: CompanySettings): Promise<string> => {
  try {
    return await printOnce(invoice, settings);
  } catch (error) {
    console.log('PDF generation failed, retrying once...', error);
    await new Promise((resolve) => setTimeout(resolve, 500));
    return printOnce(invoice, settings);
  }
};

const InvoicePreviewScreen = ({ route, navigation }: any) => {
  const { theme, themeMode } = useTheme();
  const styles = getStyles(theme);
  const { invoice: draftInvoice, isManualNumber } = route.params as {
    invoice: Invoice;
    isManualNumber?: boolean;
    manualNumberValue?: number;
  };
  // The number is checked again when saving and can move on if another invoice took it.
  const [invoice, setInvoice] = React.useState<Invoice>(draftInvoice);
  const [generating, setGenerating] = React.useState(false);
  const [savedFilePath, setSavedFilePath] = React.useState<string | null>(null);
  // True once the invoice record is stored: from then on "back" must not return to the form.
  const [recordSaved, setRecordSaved] = React.useState(false);
  const savingRef = React.useRef(false);
  const progressRef = React.useRef<SaveProgress>({
    invoice: null,
    pdfPath: null,
    recordSaved: false,
    numberUsed: false,
    stockDone: false,
  });
  const [companySettings, setCompanySettings] = React.useState<CompanySettings | null>(null);

  React.useEffect(() => {
    loadCompanySettings();
  }, []);

  // While the invoice is being saved, leaving the screen is blocked. Going back to the
  // form in the middle of a save let the same invoice be generated a second time.
  React.useEffect(() => {
    return navigation.addListener('beforeRemove', (e: any) => {
      if (savingRef.current) {
        e.preventDefault();
      }
    });
  }, [navigation]);

  React.useEffect(() => {
    if (savedFilePath || recordSaved) {
      // Disable the header back button and swipe back gesture
      navigation.setOptions({
        headerLeft: () => (
          <TouchableOpacity
            onPress={() => navigation.popToTop()}
            style={{ marginLeft: 15, padding: 5 }}
          >
            <Text style={{ fontSize: 22 }}>🏠</Text>
          </TouchableOpacity>
        ),
        gestureEnabled: false,
      });

      // Override hardware back button to go to Home instead of previous screen
      const backAction = () => {
        navigation.popToTop();
        return true;
      };

      const backHandler = BackHandler.addEventListener(
        'hardwareBackPress',
        backAction
      );

      return () => backHandler.remove();
    }
  }, [savedFilePath, recordSaved, navigation, theme]);

  const loadCompanySettings = async () => {
    const settings = await CompanySettingsService.getSettings();
    setCompanySettings(settings);
  };

  const handleGeneratePDF = async () => {
    const showSuccessAlert = (path: string, savedNumber: string) => {
      Alert.alert(
        'Success',
        `Invoice ${savedNumber} has been saved and generated successfully!`,
        [
          {
            text: 'Share',
            onPress: async () => {
              try {
                await PDFService.sharePDF(path);
              } catch (error) {
                Alert.alert('Error', 'Failed to share invoice');
              }
            },
          },
          {
            text: 'Open PDF',
            onPress: async () => {
              try {
                if (Platform.OS === 'android') {
                  const contentUri = await FileSystem.getContentUriAsync(path);
                  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
                    data: contentUri,
                    flags: 67108865, // FLAG_ACTIVITY_CLEAR_TOP | FLAG_GRANT_READ_URI_PERMISSION
                    type: 'application/pdf',
                  });
                } else {
                  await Linking.openURL(path);
                }
              } catch (e) {
                console.error('Error opening PDF:', e);
                Alert.alert('Error', 'Could not open PDF');
              }
            },
          },
          {
            text: 'Done',
            onPress: () => navigation.popToTop(),
            style: 'cancel',
          },
        ]
      );
    };

    if (savedFilePath) {
      showSuccessAlert(savedFilePath, invoice.fullInvoiceNumber);
      return;
    }
    if (savingRef.current) return; // a second tap while saving
    savingRef.current = true;
    setGenerating(true);

    const progress = progressRef.current;
    try {
      // One invoice is saved at a time, start to finish.
      await withLock('invoice-save', async () => {
        const settings = await CompanySettingsService.getSettingsStrict();

        // 1. Decide the final number and re-check stock (only before a PDF exists)
        if (!progress.invoice) {
          let finalInvoice = draftInvoice;
          if (!isManualNumber) {
            const next = await InvoiceCounterService.getNextInvoiceNumberStrict(draftInvoice.invoicePrefix);
            if (next.number !== draftInvoice.invoiceNumber) {
              finalInvoice = {
                ...draftInvoice,
                invoiceNumber: next.number,
                fullInvoiceNumber: next.fullNumber,
              };
            }
          }
          const stock = await StockService.validateStockForInvoice(finalInvoice.items);
          if (!stock.valid) {
            throw new Error(stock.message || 'Some products do not have enough stock');
          }
          progress.invoice = finalInvoice;
          setInvoice(finalInvoice);
        }

        // 2. Print the PDF
        if (!progress.pdfPath) {
          console.log('Starting PDF generation for', progress.invoice.fullInvoiceNumber);
          progress.pdfPath = await printWithRetry(progress.invoice, settings);
        }

        // 3. Store the invoice record (same id on a retry, so never two copies)
        if (!progress.recordSaved) {
          const stored: Invoice = {
            ...progress.invoice,
            pdfFileName: progress.pdfPath.split('/').pop(),
            stockDeducted: false,
          };
          await InvoiceStorageService.saveInvoice(stored);
          progress.invoice = stored;
          progress.recordSaved = true;
          setRecordSaved(true);
        }

        // 4. Record the number as used (the counter only moves up, so a retry is harmless)
        if (!progress.numberUsed) {
          await InvoiceCounterService.useInvoiceNumber(
            progress.invoice.invoicePrefix,
            parseInt(progress.invoice.invoiceNumber, 10)
          );
          progress.numberUsed = true;
        }

        // 5. Take the quantities out of stock, once
        if (!progress.stockDone) {
          await StockService.deductStockForInvoice(progress.invoice.items);
          progress.stockDone = true;
          const stored: Invoice = { ...progress.invoice, stockDeducted: true };
          progress.invoice = stored;
          await InvoiceStorageService.saveInvoice(stored).catch((error) =>
            console.error('Could not mark stock as deducted on the invoice record', error)
          );
        }
      });

      const path = progress.pdfPath as string;
      const savedNumber = (progress.invoice as Invoice).fullInvoiceNumber;
      savingRef.current = false;
      setGenerating(false);
      setSavedFilePath(path);
      showSuccessAlert(path, savedNumber);
    } catch (error) {
      console.error('Invoice save error:', error);
      savingRef.current = false;
      setGenerating(false);

      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      const number = progress.invoice?.fullInvoiceNumber || invoice.fullInvoiceNumber;

      if (progress.recordSaved) {
        // The invoice exists. Only the follow-up (numbering or stock) is unfinished.
        const pending = !progress.numberUsed ? 'the invoice numbering' : 'the stock';
        Alert.alert(
          'Invoice Saved, But Not Finished',
          `Invoice ${number} was saved, but ${pending} could not be updated.\n\n${errorMessage}\n\n` +
          'Tap Try Again to finish. Do not create this invoice again.',
          [
            { text: 'Try Again', onPress: () => handleGeneratePDF() },
            { text: 'Go Home', onPress: () => navigation.popToTop(), style: 'cancel' },
          ]
        );
        return;
      }

      Alert.alert(
        'Invoice Not Saved',
        `${errorMessage}\n\nNothing was saved and the invoice number has NOT been used. You can try again.`,
        [
          { text: 'Try Again', onPress: () => handleGeneratePDF() },
          { text: 'Cancel', onPress: () => navigation.goBack(), style: 'cancel' },
        ]
      );
    }
  };


  return (
    <View style={styles.container}>
      <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
      <ScrollView style={styles.scrollView}>
        <View style={styles.preview}>
          <Text style={styles.companyName}>{companySettings?.name || 'Company name not set'}</Text>
          <Text style={styles.address}>{companySettings?.address1}</Text>
          <Text style={styles.address}>{companySettings?.address2}, {companySettings?.city}-{companySettings?.pincode}</Text>
          <Text style={styles.gstin}>GSTIN/UIN: {companySettings?.gstin}</Text>

          <View style={styles.invoiceHeader}>
            <View>
              <Text style={styles.invoiceTitle}>TAX INVOICE</Text>
              <Text style={styles.invoiceNumber}>#{invoice.fullInvoiceNumber}</Text>
              <Text style={styles.date}>Date: {invoice.date}</Text>
            </View>
            <View style={styles.stateInfo}>
              <Text style={styles.stateText}>State: {invoice.state}</Text>
              <Text style={styles.stateCode}>Code: {invoice.stateCode}</Text>
            </View>
          </View>

          <View style={styles.billTo}>
            <Text style={styles.billToLabel}>Bill To:</Text>
            <Text style={styles.billToName}>{invoice.outletName}</Text>
            {invoice.outletAddress && (
              <Text style={styles.billToAddress}>{invoice.outletAddress}</Text>
            )}
            {invoice.customerGSTNo && (
              <Text style={styles.customerGST}>GST NO: {invoice.customerGSTNo}</Text>
            )}
          </View>

          <View style={styles.table}>
            <View style={styles.tableHeader}>
              <Text style={[styles.th, { flex: 0.3 }]}>No</Text>
              <Text style={[styles.th, { flex: 1.3 }]}>Product</Text>
              <Text style={[styles.th, { flex: 0.5 }]}>ROT%</Text>
              <Text style={[styles.th, { flex: 0.6 }]}>Qty</Text>
              <Text style={[styles.th, { flex: 0.7 }]}>Rate</Text>
              <Text style={[styles.th, { flex: 0.7 }]}>CGST</Text>
              <Text style={[styles.th, { flex: 0.7 }]}>SGST</Text>
              <Text style={[styles.th, { flex: 0.8 }]}>Total</Text>
            </View>

            {invoice.items.map((item, index) => (
              <View key={item.id} style={styles.tableRow}>
                <Text style={[styles.td, { flex: 0.3 }]}>{index + 1}</Text>
                <View style={{ flex: 1.3 }}>
                  <Text style={styles.td}>{item.product.name}</Text>
                  <Text style={styles.tdSmall}>HSN: {item.product.hsnCode}</Text>
                </View>
                <Text style={[styles.td, { flex: 0.5 }]}>{item.rotPercent}%</Text>
                <Text style={[styles.td, { flex: 0.6 }]}>{item.billedQuantity}</Text>
                <Text style={[styles.td, { flex: 0.7 }]}>₹{item.unitPrice}</Text>
                <Text style={[styles.td, { flex: 0.7 }]}>₹{item.cgstAmount}</Text>
                <Text style={[styles.td, { flex: 0.7 }]}>₹{item.sgstAmount}</Text>
                <Text style={[styles.td, { flex: 0.8 }]}>₹{item.totalAmount}</Text>
              </View>
            ))}
          </View>

          <View style={styles.totals}>
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>Subtotal:</Text>
              <Text style={styles.totalValue}>₹{invoice.subtotal}</Text>
            </View>

            {/* Discount */}
            {invoice.discountType !== 'none' && invoice.discountAmount > 0 && (
              <>
                <View style={styles.totalRow}>
                  <Text style={styles.totalLabel}>
                    Discount ({invoice.discountType === 'flat' ? `₹${invoice.discountValue}` : `${invoice.discountValue}%`}):
                  </Text>
                  <Text style={[styles.totalValue, { color: theme.error }]}>-₹{invoice.discountAmount}</Text>
                </View>
                <View style={styles.totalRow}>
                  <Text style={styles.totalLabel}>After Discount:</Text>
                  <Text style={styles.totalValue}>₹{invoice.subtotalAfterDiscount}</Text>
                </View>
              </>
            )}

            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>Total CGST:</Text>
              <Text style={styles.totalValue}>₹{invoice.totalCGST}</Text>
            </View>
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>Total SGST:</Text>
              <Text style={styles.totalValue}>₹{invoice.totalSGST}</Text>
            </View>

            {/* Round Off */}
            {invoice.roundOff !== 0 && (
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Round Off:</Text>
                <Text style={[styles.totalValue, { color: invoice.roundOff > 0 ? theme.success : theme.error }]}>
                  {invoice.roundOff > 0 ? '+' : ''}₹{invoice.roundOff}
                </Text>
              </View>
            )}

            <View style={[styles.totalRow, styles.grandTotal]}>
              <Text style={styles.grandTotalLabel}>Grand Total:</Text>
              <Text style={styles.grandTotalValue}>₹{invoice.grandTotal}</Text>
            </View>
          </View>

          <View style={styles.amountWords}>
            <Text style={styles.amountWordsLabel}>Amount in Words:</Text>
            <Text style={styles.amountWordsText}>
              {numberToWords(invoice.grandTotal)}
            </Text>
          </View>

          {/* Bank Details and Signature Section */}
          <View style={styles.bankAndSignatureContainer}>
            {companySettings && (
              <View style={styles.bankDetails}>
                <Text style={styles.bankDetailsTitle}>Company's Bank Details</Text>
                <View style={styles.bankDetailsContent}>
                  <Text style={styles.bankDetailRow}>
                    <Text style={styles.bankDetailLabel}>A/c Holder's Name: </Text>
                    <Text style={styles.bankDetailValue}>{companySettings.bankDetails.accountHolder}</Text>
                  </Text>
                  <Text style={styles.bankDetailRow}>
                    <Text style={styles.bankDetailLabel}>Bank Name: </Text>
                    <Text style={styles.bankDetailValue}>{companySettings.bankDetails.bankName}</Text>
                  </Text>
                  <Text style={styles.bankDetailRow}>
                    <Text style={styles.bankDetailLabel}>A/c No.: </Text>
                    <Text style={styles.bankDetailValue}>{companySettings.bankDetails.accountNumber}</Text>
                  </Text>
                  <Text style={styles.bankDetailRow}>
                    <Text style={styles.bankDetailLabel}>Branch & IFSC Code: </Text>
                    <Text style={styles.bankDetailValue}>{companySettings.bankDetails.branch} & {companySettings.bankDetails.ifscCode}</Text>
                  </Text>
                </View>
              </View>
            )}

            {/* Signature Section */}
            <View style={styles.signatureSection}>
              <View style={styles.forCompanyContainer}>
                <Text style={styles.forCompany}>For {companySettings?.name || 'Company name not set'}</Text>
                <Image
                  source={require('../../assets/seal.png')}
                  style={styles.seal}
                  resizeMode="contain"
                />
              </View>
              <View style={styles.signatureLine} />
              <Text style={styles.authorisedSignatory}>Authorised Signatory</Text>
            </View>
          </View>
        </View>
      </ScrollView>

      <TouchableOpacity
        style={styles.generateButton}
        onPress={() => handleGeneratePDF()}
        disabled={generating}
      >
        {generating ? (
          <ActivityIndicator color={theme.text.inverse} />
        ) : (
          <Text style={styles.generateButtonText}>
            {savedFilePath ? 'View / Share PDF' : 'Save & Generate PDF'}
          </Text>
        )}
      </TouchableOpacity>
    </View>
  );
};

const getStyles = (theme: any) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.background,
  },
  scrollView: {
    flex: 1,
  },
  preview: {
    margin: 15,
    padding: 20,
    backgroundColor: theme.surface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.border,
  },
  companyName: {
    fontSize: 22,
    fontWeight: 'bold',
    textAlign: 'center',
    color: theme.text.primary,
  },
  address: {
    fontSize: 12,
    textAlign: 'center',
    color: theme.text.secondary,
  },
  gstin: {
    fontSize: 13,
    textAlign: 'center',
    color: theme.text.primary,
    fontWeight: '600',
    marginTop: 5,
    marginBottom: 10,
  },
  invoiceHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 20,
    paddingTop: 10,
    borderTopWidth: 2,
    borderTopColor: theme.border,
  },
  invoiceTitle: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 5,
  },
  invoiceNumber: {
    fontSize: 16,
    color: theme.text.secondary,
  },
  date: {
    fontSize: 14,
    color: theme.text.secondary,
  },
  stateInfo: {
    alignItems: 'flex-end',
  },
  stateText: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.text.primary,
  },
  stateCode: {
    fontSize: 13,
    color: theme.text.secondary,
  },
  billTo: {
    marginBottom: 20,
    padding: 15,
    backgroundColor: theme.background,
    borderRadius: 6,
    borderLeftWidth: 4,
    borderLeftColor: theme.primary,
  },
  billToLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.text.secondary,
    marginBottom: 5,
  },
  billToName: {
    fontSize: 16,
    fontWeight: '700',
    color: theme.text.primary,
  },
  billToAddress: {
    fontSize: 13,
    color: theme.text.secondary,
    marginTop: 3,
  },
  customerGST: {
    fontSize: 12,
    color: theme.text.primary,
    fontWeight: '600',
    marginTop: 5,
  },
  table: {
    marginBottom: 20,
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: theme.background,
    padding: 10,
    borderRadius: 6,
  },
  th: {
    fontSize: 11,
    fontWeight: '700',
    color: theme.text.primary,
  },
  tableRow: {
    flexDirection: 'row',
    padding: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
    alignItems: 'center',
  },
  td: {
    fontSize: 12,
    color: theme.text.primary,
  },
  tdSmall: {
    fontSize: 10,
    color: theme.text.secondary,
  },
  totals: {
    marginTop: 10,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 5,
  },
  totalLabel: {
    fontSize: 15,
    color: theme.text.secondary,
  },
  totalValue: {
    fontSize: 15,
    fontWeight: '600',
    color: theme.text.primary,
  },
  grandTotal: {
    borderTopWidth: 2,
    borderTopColor: theme.border,
    marginTop: 10,
    paddingTop: 10,
  },
  grandTotalLabel: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.text.primary,
  },
  grandTotalValue: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.primary,
  },
  amountWords: {
    marginTop: 20,
    padding: 15,
    backgroundColor: theme.background,
    borderRadius: 6,
  },
  amountWordsLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.text.secondary,
    marginBottom: 5,
  },
  amountWordsText: {
    fontSize: 13,
    fontStyle: 'italic',
    color: theme.text.primary,
    lineHeight: 18,
  },
  bankAndSignatureContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 20,
    marginTop: 20,
  },
  bankDetails: {
    padding: 15,
    backgroundColor: theme.background,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: theme.border,
    width: '50%',
    flexShrink: 0,
  },
  bankDetailsTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: theme.text.primary,
    marginBottom: 10,
  },
  bankDetailsContent: {
    gap: 5,
  },
  bankDetailRow: {
    fontSize: 12,
    color: theme.text.secondary,
    marginBottom: 5,
  },
  bankDetailLabel: {
    fontWeight: '600',
    color: theme.text.secondary,
  },
  bankDetailValue: {
    fontWeight: '400',
    color: theme.text.primary,
  },
  signatureSection: {
    flex: 1,
    alignItems: 'flex-end',
    marginTop: 60,
    paddingTop: 10,
  },
  forCompanyContainer: {
    position: 'relative',
    marginBottom: 20,
    alignItems: 'flex-end',
  },
  seal: {
    position: 'absolute',
    right: 110,
    top: -35,
    width: 143,
    height: 143,
    opacity: 0.9,
    zIndex: 2,
  },
  forCompany: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.text.primary,
    zIndex: 0,
  },
  signatureLine: {
    width: 200,
    height: 1,
    backgroundColor: theme.text.primary,
    marginTop: 70,
    marginBottom: 5,
  },
  authorisedSignatory: {
    fontSize: 12,
    color: theme.text.secondary,
    marginTop: 5,
  },
  generateButton: {
    backgroundColor: theme.primary,
    padding: 18,
    alignItems: 'center',
  },
  generateButtonText: {
    color: theme.text.inverse,
    fontSize: 18,
    fontWeight: '700',
  },
});

export default InvoicePreviewScreen;

