import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    TouchableOpacity,
    TextInput,
    Alert,
    Modal,
    KeyboardAvoidingView,
    Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import { Receipt, PaymentMode } from '../types/receipt';
import { Outlet } from '../types/outlet';
import { CompanySettings } from '../types/company';
import { OutletService } from '../services/OutletService';
import { CompanySettingsService } from '../services/CompanySettingsService';
import { ReceiptCounterService } from '../services/ReceiptCounterService';
import { ReceiptStorageService } from '../services/ReceiptStorageService';
import { PDFService } from '../services/PDFService';
import { numberToWords } from '../utils/numberToWords';
import { parseAmount, parseAmountOr, roundToPaise } from '../utils/numberInput';
import { useFocusEffect } from '@react-navigation/native';
import { withLock } from '../services/SafeStore';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';


/** Receipt prefix as printed: trimmed, "REC" when blank (never a bare "-1"). */
const getReceiptPrefix = (settings: CompanySettings | null): string =>
    ReceiptCounterService.cleanPrefix(settings?.receiptPrefix);

const PDF_TIMEOUT_MS = 15000;

/**
 * Prints the receipt. If printing runs past the time limit it counts as failed, and the
 * PDF it may still produce later is thrown away so no stray file is left.
 */
const printReceipt = (receipt: Receipt, settings: CompanySettings): Promise<string> =>
    new Promise((resolve, reject) => {
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            reject(new Error('PDF generation timed out. Please try again.'));
        }, PDF_TIMEOUT_MS);
        PDFService.generateReceiptPDF(receipt, settings).then(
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

/** DD/MM/YYYY built by hand, so it does not depend on the phone's language setting. */
const formatDateText = (value: Date): string => {
    const day = String(value.getDate()).padStart(2, '0');
    const month = String(value.getMonth() + 1).padStart(2, '0');
    return `${day}/${month}/${value.getFullYear()}`;
};

const errorText = (error: unknown): string =>
    error instanceof Error && error.message ? error.message : 'Unknown error';

export default function CreateReceiptScreen({ navigation }: any) {
    const { theme } = useTheme();
    const insets = useSafeAreaInsets();
    const styles = getStyles(theme, insets.bottom);

    // State
    const [receiptNumber, setReceiptNumber] = useState('');
    const [fullReceiptNumber, setFullReceiptNumber] = useState('');
    const [date, setDate] = useState('');
    const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
    const [bankName, setBankName] = useState('');
    const [chequeNumber, setChequeNumber] = useState('');
    const [chequeDate, setChequeDate] = useState('');

    // Date Picker State
    const [showChequeDatePicker, setShowChequeDatePicker] = useState(false);
    const [chequeDateObj, setChequeDateObj] = useState(new Date());

    const [amount, setAmount] = useState('');
    const [balanceAmount, setBalanceAmount] = useState('');
    const [amountInWords, setAmountInWords] = useState('');

    // Payee (Outlet)
    const [selectedOutlet, setSelectedOutlet] = useState<Outlet | null>(null);
    const [outlets, setOutlets] = useState<Outlet[]>([]);
    const [showOutletPicker, setShowOutletPicker] = useState(false);

    // Company settings
    const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);

    // Loading states
    const [isGenerating, setIsGenerating] = useState(false);

    // Blocks a second tap straight away (state only takes effect after a re-render).
    const isGeneratingRef = useRef(false);
    // A receipt whose PDF exists but whose saving did not finish. "Try Again" continues
    // from here (same record id, same number, same PDF) as long as the form is unchanged.
    const pendingRef = useRef<{
        formKey: string;
        receipt: Receipt;
        pdfPath: string;
        recordSaved: boolean;
    } | null>(null);
    // The receipt made from this form once it is stored. While this is set, the screen
    // only shares it again: it never stores a second receipt or takes a second number.
    const savedReceiptRef = useRef<{ pdfPath: string; fullNumber: string; formKey: string } | null>(null);

    // Reload every time the screen is shown, so an outlet added or a company detail
    // changed on another screen is picked up without restarting the app.
    useFocusEffect(
        useCallback(() => {
            loadInitialData();
            setCurrentDate();
        }, [])
    );

    useEffect(() => {
        // Update amount in words when amount changes
        const numAmount = roundToPaise(parseAmountOr(amount, 0));
        if (numAmount > 0) {
            setAmountInWords(numberToWords(numAmount));
        } else {
            setAmountInWords('');
        }
    }, [amount]);

    const setCurrentDate = () => {
        setDate(formatDateText(new Date()));
    };

    const loadInitialData = async () => {
        try {
            // Load outlets
            const loadedOutlets = await OutletService.getOutlets();
            setOutlets(loadedOutlets);
            // Keep the chosen payee in step with any edit made on the Outlets screen
            setSelectedOutlet((current) =>
                current ? loadedOutlets.find((o) => o.id === current.id) ?? current : current
            );

            // Load company settings
            const settings = await CompanySettingsService.getSettings();
            setCompanySettings(settings);

            // Show the next receipt number (not reserved yet)
            const pending = pendingRef.current;
            const next = pending
                ? { number: pending.receipt.receiptNumber, fullNumber: pending.receipt.fullReceiptNumber }
                : await ReceiptCounterService.getNextReceiptNumber(getReceiptPrefix(settings));
            setReceiptNumber(next.number);
            setFullReceiptNumber(next.fullNumber);
        } catch (error) {
            console.error('Error loading initial data:', error);
            Alert.alert(
                'Could Not Load',
                `The outlets and receipt number could not be read from this phone (${errorText(error)}).\n\nPlease go back and open this screen again.`
            );
        }
    };

    const selectOutlet = (outlet: Outlet) => {
        setSelectedOutlet(outlet);
        setShowOutletPicker(false);
    };

    const clearOutlet = () => {
        setSelectedOutlet(null);
    };

    const onChequeDateChange = (event: DateTimePickerEvent, selectedDate?: Date) => {
        setShowChequeDatePicker(false);
        // On Android, Cancel also calls this (type 'dismissed', with the old date).
        // Only a confirmed choice ('set') may fill in the cheque date.
        if (event.type !== 'set' || !selectedDate) {
            return;
        }
        setChequeDateObj(selectedDate);
        setChequeDate(formatDateText(selectedDate));
    };

    const startNextReceipt = () => {
        resetForm();
        loadInitialData();
    };

    // Shares the receipt that is already stored. Never stores anything or takes a number,
    // so it can be repeated as often as needed.
    const shareSavedReceipt = async () => {
        const saved = savedReceiptRef.current;
        if (!saved) {
            return;
        }
        try {
            await PDFService.sharePDF(saved.pdfPath);

            Alert.alert(
                'Success',
                `Receipt ${saved.fullNumber} has been generated and saved.`,
                [
                    {
                        text: 'Create Another',
                        onPress: startNextReceipt,
                    },
                    {
                        text: 'Go Home',
                        onPress: () => navigation.navigate('Home'),
                    },
                ]
            );
        } catch (error) {
            console.error('Error sharing receipt:', error);
            Alert.alert(
                'Receipt Saved, Sharing Failed',
                `Receipt ${saved.fullNumber} is saved and its number has been used. Only the sharing failed (${errorText(error)}).\n\nYou can share it again now, or later from Saved Receipts.`,
                [
                    {
                        text: 'Share Again',
                        onPress: () => handleGenerateReceipt(),
                    },
                    {
                        text: 'Create Another',
                        onPress: startNextReceipt,
                    },
                    {
                        text: 'Go Home',
                        onPress: () => navigation.navigate('Home'),
                    },
                ]
            );
        }
    };

    const handleGenerateReceipt = async () => {
        // A second tap while the first is still working does nothing
        if (isGeneratingRef.current) {
            return;
        }

        // Everything that goes on the receipt, as typed. If any of it changes, a half-made
        // receipt is dropped and an already stored one is no longer "this form's receipt".
        const formKey = JSON.stringify([
            selectedOutlet?.id, selectedOutlet?.name, selectedOutlet?.address,
            amount, balanceAmount, paymentMode, bankName, chequeNumber, chequeDate,
        ]);
        if (savedReceiptRef.current && savedReceiptRef.current.formKey !== formKey) {
            savedReceiptRef.current = null;
        }

        // This form's receipt is already stored: only share it again
        if (savedReceiptRef.current) {
            isGeneratingRef.current = true;
            setIsGenerating(true);
            try {
                await shareSavedReceipt();
            } finally {
                isGeneratingRef.current = false;
                setIsGenerating(false);
            }
            return;
        }

        // Validation
        if (!selectedOutlet) {
            Alert.alert('Error', 'Please select a payee (outlet).');
            return;
        }

        const typedAmount = parseAmount(amount);
        const numAmount = roundToPaise(typedAmount);
        if (Number.isNaN(typedAmount) || numAmount <= 0) {
            Alert.alert(
                'Invalid Amount',
                'Please enter the amount as a number greater than zero, for example 1500 or 1500.50.'
            );
            return;
        }

        const typedBalance = balanceAmount.trim() === '' ? 0 : parseAmount(balanceAmount);
        if (Number.isNaN(typedBalance)) {
            Alert.alert(
                'Invalid Balance Amount',
                'Please enter the balance amount as a number (for example 250 or 250.50), or leave it empty if there is no balance.'
            );
            return;
        }
        const numBalance = roundToPaise(typedBalance);

        if (paymentMode === 'BANK' && !bankName.trim()) {
            Alert.alert('Error', 'Please enter the bank name.');
            return;
        }

        if (paymentMode === 'CHEQUE') {
            if (!chequeNumber.trim()) {
                Alert.alert('Error', 'Please enter the cheque number.');
                return;
            }
            if (!chequeDate.trim()) {
                Alert.alert('Error', 'Please select the cheque date.');
                return;
            }
        }

        isGeneratingRef.current = true;
        setIsGenerating(true);

        let fullNumber = fullReceiptNumber;
        try {
            // One receipt is saved at a time, start to finish.
            await withLock('receipt-save', async () => {
                // Strict read: a receipt is never printed with a blank letterhead
                const settings = await CompanySettingsService.getSettingsStrict();
                const prefix = getReceiptPrefix(settings);

                let pending = pendingRef.current;
                if (pending && pending.formKey !== formKey && !pending.recordSaved) {
                    await PDFService.deletePDF(pending.pdfPath).catch(() => undefined);
                    pendingRef.current = pending = null;
                }

                if (!pending) {
                    // 1. The number: checked now, recorded as used only after the receipt is stored,
                    //    so a failed print does not leave a gap in the numbering.
                    const next = await ReceiptCounterService.getNextReceiptNumberStrict(prefix);
                    fullNumber = next.fullNumber;
                    const now = new Date();
                    const receiptDate = formatDateText(now); // the date field is read-only and always means today
                    setDate(receiptDate);
                    setReceiptNumber(next.number);
                    setFullReceiptNumber(next.fullNumber);

                    const receipt: Receipt = {
                        id: `${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
                        receiptNumber: next.number,
                        receiptPrefix: prefix,
                        fullReceiptNumber: next.fullNumber,
                        date: receiptDate,
                        paymentMode,
                        bankName: paymentMode === 'BANK' ? bankName.trim() : undefined,
                        chequeNumber: paymentMode === 'CHEQUE' ? chequeNumber.trim() : undefined,
                        chequeDate: paymentMode === 'CHEQUE' ? chequeDate : undefined,
                        payeeName: selectedOutlet.name,
                        payeeAddress: selectedOutlet.address,
                        amount: numAmount,
                        amountInWords: numberToWords(numAmount),
                        balanceAmount: numBalance,
                        createdAt: now.toISOString(),
                    };

                    // 2. Print the PDF
                    const pdfPath = await printReceipt(receipt, settings);
                    pending = {
                        formKey,
                        receipt: { ...receipt, pdfFileName: pdfPath.split('/').pop() },
                        pdfPath,
                        recordSaved: false,
                    };
                    pendingRef.current = pending;
                }
                fullNumber = pending.receipt.fullReceiptNumber;

                // 3. Store the receipt (same id on a retry, so never two copies)
                if (!pending.recordSaved) {
                    await ReceiptStorageService.saveReceipt(pending.receipt);
                    pending.recordSaved = true;
                }

                // 4. Record the number as used (the counter only moves up, so a retry is harmless)
                await ReceiptCounterService.useReceiptNumber(
                    pending.receipt.receiptPrefix,
                    parseInt(pending.receipt.receiptNumber, 10)
                );

                // Stored: from here on this form can only share the receipt again
                savedReceiptRef.current = { pdfPath: pending.pdfPath, fullNumber, formKey };
                pendingRef.current = null;
            });

            // Share the PDF (a sharing failure is reported there, the receipt stays saved)
            await shareSavedReceipt();
        } catch (error) {
            console.error('Error generating receipt:', error);
            const errorMessage = errorText(error);
            const stored = !!pendingRef.current?.recordSaved;

            Alert.alert(
                stored ? 'Receipt Saved, But Not Finished' : 'Receipt Generation Failed',
                stored
                    ? `Receipt ${fullNumber} was saved, but the receipt numbering could not be updated.\n\n${errorMessage}\n\nTap Try Again to finish. Do not create this receipt again.`
                    : `${errorMessage}\n\nNothing was saved and the receipt number has NOT been used. You can try again.`,
                [
                    {
                        text: 'Try Again',
                        onPress: () => handleGenerateReceipt(),
                    },
                    {
                        text: 'Cancel',
                        style: 'cancel',
                    },
                ]
            );
        } finally {
            isGeneratingRef.current = false;
            setIsGenerating(false);
        }
    };

    const resetForm = () => {
        savedReceiptRef.current = null;
        setPaymentMode('CASH');
        setBankName('');
        setChequeNumber('');
        setChequeDate('');
        setAmount('');
        setBalanceAmount('');
        setAmountInWords('');
        setSelectedOutlet(null);
        setCurrentDate();
    };

    const PaymentModeButton = ({ mode, label }: { mode: PaymentMode; label: string }) => (
        <TouchableOpacity
            style={[
                styles.paymentModeButton,
                paymentMode === mode && styles.paymentModeButtonActive,
            ]}
            onPress={() => setPaymentMode(mode)}
        >
            <Text
                style={[
                    styles.paymentModeButtonText,
                    paymentMode === mode && styles.paymentModeButtonTextActive,
                ]}
            >
                {label}
            </Text>
        </TouchableOpacity>
    );

    return (
        <KeyboardAvoidingView
            style={styles.container}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
            <ScrollView
                style={styles.scrollView}
                contentContainerStyle={styles.scrollContent}
                keyboardShouldPersistTaps="handled"
            >
                {/* Receipt Number & Date */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>Receipt Details</Text>
                    <View style={styles.row}>
                        <View style={styles.halfInput}>
                            <Text style={styles.label}>Receipt No.</Text>
                            <View style={styles.readOnlyInput}>
                                <Text style={styles.readOnlyText}>{fullReceiptNumber || '-'}</Text>
                            </View>
                        </View>
                        <View style={styles.halfInput}>
                            <Text style={styles.label}>Date</Text>
                            <View style={styles.readOnlyInput}>
                                <Text style={styles.readOnlyText}>{date}</Text>
                            </View>
                        </View>
                    </View>
                </View>

                {/* Payment Mode */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>Mode of Payment</Text>
                    <View style={styles.paymentModeContainer}>
                        <PaymentModeButton mode="CASH" label="CASH" />
                        <PaymentModeButton mode="BANK" label="BANK" />
                        <PaymentModeButton mode="CHEQUE" label="CHEQUE" />
                    </View>

                    {paymentMode === 'BANK' && (
                        <View style={styles.inputContainer}>
                            <Text style={styles.label}>Bank Name</Text>
                            <TextInput
                                style={styles.input}
                                value={bankName}
                                onChangeText={setBankName}
                                placeholder="Enter bank name"
                                placeholderTextColor={theme.text.light}
                            />
                        </View>
                    )}

                    {paymentMode === 'CHEQUE' && (
                        <>
                            <View style={styles.inputContainer}>
                                <Text style={styles.label}>Cheque Number</Text>
                                <TextInput
                                    style={styles.input}
                                    value={chequeNumber}
                                    onChangeText={setChequeNumber}
                                    placeholder="Enter cheque number"
                                    placeholderTextColor={theme.text.light}
                                />
                            </View>
                            <View style={styles.inputContainer}>
                                <Text style={styles.label}>Cheque Date</Text>
                                <TouchableOpacity
                                    style={styles.datePickerButton}
                                    onPress={() => setShowChequeDatePicker(true)}
                                >
                                    <Text style={[
                                        styles.datePickerText,
                                        !chequeDate && { color: theme.text.light }
                                    ]}>
                                        {chequeDate || 'DD/MM/YYYY'}
                                    </Text>
                                </TouchableOpacity>
                                {showChequeDatePicker && (
                                    <DateTimePicker
                                        value={chequeDateObj}
                                        mode="date"
                                        display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                                        onChange={onChequeDateChange}
                                    />
                                )}
                            </View>
                        </>
                    )}
                </View>

                {/* Payee Selection */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>Payee</Text>
                    {selectedOutlet ? (
                        <View style={styles.selectedOutlet}>
                            <View style={styles.selectedOutletInfo}>
                                <Text style={styles.selectedOutletName}>{selectedOutlet.name}</Text>
                                {selectedOutlet.address && (
                                    <Text style={styles.selectedOutletAddress}>{selectedOutlet.address}</Text>
                                )}
                            </View>
                            <TouchableOpacity onPress={clearOutlet} style={styles.clearButton}>
                                <Text style={styles.clearButtonText}>✕</Text>
                            </TouchableOpacity>
                        </View>
                    ) : (
                        <TouchableOpacity
                            style={styles.selectButton}
                            onPress={() => setShowOutletPicker(true)}
                        >
                            <Text style={styles.selectButtonText}>Select Payee (Outlet)</Text>
                        </TouchableOpacity>
                    )}
                </View>

                {/* Amount */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>Amount</Text>
                    <View style={styles.inputContainer}>
                        <Text style={styles.label}>Amount (₹)</Text>
                        <TextInput
                            style={styles.input}
                            value={amount}
                            onChangeText={setAmount}
                            placeholder="Enter amount"
                            placeholderTextColor={theme.text.light}
                            keyboardType="decimal-pad"
                        />
                    </View>
                    {amountInWords && (
                        <View style={styles.amountWordsContainer}>
                            <Text style={styles.amountWordsLabel}>In Words:</Text>
                            <Text style={styles.amountWordsText}>{amountInWords}</Text>
                        </View>
                    )}
                    <View style={styles.inputContainer}>
                        <Text style={styles.label}>Balance Amount (₹)</Text>
                        <TextInput
                            style={styles.input}
                            value={balanceAmount}
                            onChangeText={setBalanceAmount}
                            placeholder="Enter balance amount (if any)"
                            placeholderTextColor={theme.text.light}
                            keyboardType="decimal-pad"
                        />
                    </View>
                </View>
            </ScrollView>

            {/* Generate Button */}
            <View style={styles.footer}>
                <TouchableOpacity
                    style={[styles.generateButton, isGenerating && styles.generateButtonDisabled]}
                    onPress={handleGenerateReceipt}
                    disabled={isGenerating}
                >
                    <Text style={styles.generateButtonText}>
                        {isGenerating ? 'Generating...' : 'Generate Receipt'}
                    </Text>
                </TouchableOpacity>
            </View>

            {/* Outlet Picker Modal */}
            <Modal
                visible={showOutletPicker}
                animationType="slide"
                transparent={true}
                onRequestClose={() => setShowOutletPicker(false)}
            >
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <View style={styles.modalHeader}>
                            <Text style={styles.modalTitle}>Select Payee</Text>
                            <TouchableOpacity onPress={() => setShowOutletPicker(false)}>
                                <Text style={styles.modalCloseButton}>✕</Text>
                            </TouchableOpacity>
                        </View>
                        <ScrollView style={styles.modalList}>
                            {outlets.length === 0 ? (
                                <View style={styles.emptyState}>
                                    <Text style={styles.emptyStateText}>No outlets found.</Text>
                                    <TouchableOpacity
                                        style={styles.addOutletButton}
                                        onPress={() => {
                                            setShowOutletPicker(false);
                                            navigation.navigate('AddOutlet');
                                        }}
                                    >
                                        <Text style={styles.addOutletButtonText}>+ Add Outlet</Text>
                                    </TouchableOpacity>
                                </View>
                            ) : (
                                outlets.map((outlet) => (
                                    <TouchableOpacity
                                        key={outlet.id}
                                        style={styles.outletItem}
                                        onPress={() => selectOutlet(outlet)}
                                    >
                                        <Text style={styles.outletName}>{outlet.name}</Text>
                                        {outlet.address && (
                                            <Text style={styles.outletAddress}>{outlet.address}</Text>
                                        )}
                                    </TouchableOpacity>
                                ))
                            )}
                        </ScrollView>
                    </View>
                </View>
            </Modal>
        </KeyboardAvoidingView>
    );
}

const getStyles = (theme: any, bottomInset: number = 0) =>
    StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: theme.background,
        },
        scrollView: {
            flex: 1,
        },
        scrollContent: {
            padding: 16,
            paddingBottom: 100,
        },
        section: {
            backgroundColor: theme.surface,
            borderRadius: 12,
            padding: 16,
            marginBottom: 16,
            borderWidth: 1,
            borderColor: theme.border,
        },
        sectionTitle: {
            fontSize: 16,
            fontWeight: '600',
            color: theme.text.primary,
            marginBottom: 12,
        },
        row: {
            flexDirection: 'row',
            gap: 12,
        },
        halfInput: {
            flex: 1,
        },
        label: {
            fontSize: 13,
            fontWeight: '500',
            color: theme.text.secondary,
            marginBottom: 6,
        },
        input: {
            backgroundColor: theme.background,
            borderWidth: 1,
            borderColor: theme.border,
            borderRadius: 8,
            padding: 12,
            fontSize: 15,
            color: theme.text.primary,
        },
        inputContainer: {
            marginTop: 12,
        },
        datePickerButton: {
            backgroundColor: theme.background,
            borderWidth: 1,
            borderColor: theme.border,
            borderRadius: 8,
            padding: 12,
            justifyContent: 'center',
        },
        datePickerText: {
            fontSize: 15,
            color: theme.text.primary,
        },
        readOnlyInput: {
            backgroundColor: theme.background,
            borderWidth: 1,
            borderColor: theme.border,
            borderRadius: 8,
            padding: 12,
        },
        readOnlyText: {
            fontSize: 15,
            color: theme.text.primary,
            fontWeight: '600',
        },
        paymentModeContainer: {
            flexDirection: 'row',
            gap: 8,
        },
        paymentModeButton: {
            flex: 1,
            paddingVertical: 12,
            paddingHorizontal: 16,
            borderRadius: 8,
            borderWidth: 2,
            borderColor: theme.border,
            alignItems: 'center',
        },
        paymentModeButtonActive: {
            borderColor: theme.primary,
            backgroundColor: theme.primary + '15',
        },
        paymentModeButtonText: {
            fontSize: 14,
            fontWeight: '600',
            color: theme.text.secondary,
        },
        paymentModeButtonTextActive: {
            color: theme.primary,
        },
        selectButton: {
            backgroundColor: theme.background,
            borderWidth: 1,
            borderColor: theme.border,
            borderRadius: 8,
            padding: 16,
            alignItems: 'center',
        },
        selectButtonText: {
            fontSize: 15,
            color: theme.primary,
            fontWeight: '500',
        },
        selectedOutlet: {
            backgroundColor: theme.background,
            borderWidth: 1,
            borderColor: theme.primary,
            borderRadius: 8,
            padding: 12,
            flexDirection: 'row',
            alignItems: 'center',
        },
        selectedOutletInfo: {
            flex: 1,
        },
        selectedOutletName: {
            fontSize: 15,
            fontWeight: '600',
            color: theme.text.primary,
        },
        selectedOutletAddress: {
            fontSize: 13,
            color: theme.text.secondary,
            marginTop: 2,
        },
        clearButton: {
            width: 28,
            height: 28,
            borderRadius: 14,
            backgroundColor: theme.error + '20',
            alignItems: 'center',
            justifyContent: 'center',
        },
        clearButtonText: {
            color: theme.error,
            fontSize: 14,
            fontWeight: '600',
        },
        amountWordsContainer: {
            backgroundColor: theme.warning + '15',
            borderRadius: 8,
            padding: 12,
            marginTop: 12,
            borderWidth: 1,
            borderColor: theme.warning + '30',
        },
        amountWordsLabel: {
            fontSize: 12,
            color: theme.text.secondary,
            marginBottom: 4,
        },
        amountWordsText: {
            fontSize: 14,
            color: theme.text.primary,
            fontStyle: 'italic',
        },
        footer: {
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            padding: 16,
            paddingBottom: bottomInset + 16,
            backgroundColor: theme.surface,
            borderTopWidth: 1,
            borderTopColor: theme.border,
        },
        generateButton: {
            backgroundColor: theme.success,
            borderRadius: 12,
            padding: 16,
            alignItems: 'center',
        },
        generateButtonDisabled: {
            opacity: 0.6,
        },
        generateButtonText: {
            color: '#fff',
            fontSize: 16,
            fontWeight: '600',
        },
        modalOverlay: {
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.5)',
            justifyContent: 'flex-end',
        },
        modalContent: {
            backgroundColor: theme.surface,
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            maxHeight: '80%',
        },
        modalHeader: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: 16,
            borderBottomWidth: 1,
            borderBottomColor: theme.border,
        },
        modalTitle: {
            fontSize: 18,
            fontWeight: '600',
            color: theme.text.primary,
        },
        modalCloseButton: {
            fontSize: 20,
            color: theme.text.secondary,
            padding: 4,
        },
        modalList: {
            padding: 16,
        },
        outletItem: {
            padding: 16,
            borderBottomWidth: 1,
            borderBottomColor: theme.border,
        },
        outletName: {
            fontSize: 15,
            fontWeight: '600',
            color: theme.text.primary,
        },
        outletAddress: {
            fontSize: 13,
            color: theme.text.secondary,
            marginTop: 2,
        },
        emptyState: {
            padding: 32,
            alignItems: 'center',
        },
        emptyStateText: {
            fontSize: 15,
            color: theme.text.secondary,
            marginBottom: 16,
        },
        addOutletButton: {
            backgroundColor: theme.primary,
            paddingVertical: 12,
            paddingHorizontal: 24,
            borderRadius: 8,
        },
        addOutletButtonText: {
            color: '#fff',
            fontSize: 14,
            fontWeight: '600',
        },
    });
