import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import { CompanySettings, DEFAULT_COMPANY_SETTINGS } from '../types/company';
import { CompanySettingsService } from '../services/CompanySettingsService';
import { BackupService } from '../services/BackupService';
import { InvoiceCounterService } from '../services/InvoiceCounterService';
import { ReceiptCounterService } from '../services/ReceiptCounterService';
import { useGoogleAuth } from '../contexts/GoogleAuthContext';
import { sanitizeDecimalText, parseAmount } from '../utils/numberInput';

type CounterKind = 'invoice' | 'receipt';

// Characters that cannot be used in file names; a document number is used as one.
const PREFIX_BAD_CHARS = /[\/\\:*?"<>|]/;

// GST state codes: 01 to 38, plus 97 (other territory) and 99 (centre jurisdiction).
const STATE_CODE_REGEX = /^(0[1-9]|[12][0-9]|3[0-8]|97|99)$/;

/**
 * Stored settings laid over the defaults, so that a record with fields missing
 * (for example `{}` from a restored backup) cannot crash the form.
 * Values the user has saved are kept as they are; only missing ones are filled.
 */
const withDefaults = (stored: unknown): CompanySettings => {
  const source: any = stored && typeof stored === 'object' ? stored : {};
  const text = (value: unknown, fallback: string): string =>
    value === undefined || value === null ? fallback : String(value);

  const merged: any = { ...DEFAULT_COMPANY_SETTINGS, ...source };
  (Object.keys(DEFAULT_COMPANY_SETTINGS) as (keyof CompanySettings)[]).forEach((key) => {
    if (key !== 'bankDetails') {
      merged[key] = text(source[key], DEFAULT_COMPANY_SETTINGS[key] as string);
    }
  });

  const bank: any =
    source.bankDetails && typeof source.bankDetails === 'object' ? source.bankDetails : {};
  merged.bankDetails = { ...DEFAULT_COMPANY_SETTINGS.bankDetails, ...bank };
  (Object.keys(DEFAULT_COMPANY_SETTINGS.bankDetails) as (keyof CompanySettings['bankDetails'])[]).forEach((key) => {
    merged.bankDetails[key] = text(bank[key], DEFAULT_COMPANY_SETTINGS.bankDetails[key]);
  });

  return merged as CompanySettings;
};

/** A typed counter value as a whole number, or null when it is not one. */
const parseCounterValue = (typed: string): number | null => {
  const value = parseAmount(typed);
  return Number.isSafeInteger(value) ? value : null;
};

const CompanySettingsScreen = ({ navigation }: any) => {
  const { theme, themeMode } = useTheme();
  const { isAuthenticated, refreshAccessToken } = useGoogleAuth();
  const insets = useSafeAreaInsets();
  const styles = getStyles(theme, insets.bottom);
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // Stops a second save starting from a double tap before `saving` has re-rendered.
  const savingRef = useRef(false);

  // The prefixes as last SAVED. Invoices and receipts are numbered with these,
  // not with whatever is typed in the form, so the counters below use these too.
  const [savedInvoicePrefix, setSavedInvoicePrefix] = useState<string>('');
  const [savedReceiptPrefix, setSavedReceiptPrefix] = useState<string>('');

  // Invoice Counter State
  const [currentCounter, setCurrentCounter] = useState<number>(0);
  const [newCounterValue, setNewCounterValue] = useState<string>('');
  const [savingCounter, setSavingCounter] = useState(false);

  // Receipt Counter State
  const [currentReceiptCounter, setCurrentReceiptCounter] = useState<number>(0);
  const [newReceiptCounterValue, setNewReceiptCounterValue] = useState<string>('');
  const [savingReceiptCounter, setSavingReceiptCounter] = useState(false);

  // The prefixes as printed on documents (trimmed; the app's default when none is saved).
  const invoiceNumberPrefix = InvoiceCounterService.cleanPrefix(savedInvoicePrefix);
  const receiptNumberPrefix = ReceiptCounterService.cleanPrefix(savedReceiptPrefix);
  const invoicePrefixUnsaved =
    !!settings && settings.invoicePrefix.trim() !== savedInvoicePrefix.trim();
  const receiptPrefixUnsaved =
    !!settings && settings.receiptPrefix.trim() !== savedReceiptPrefix.trim();

  useEffect(() => {
    loadSettings();
  }, []);

  // Load counters for the SAVED prefixes (again after a save changes them)
  useEffect(() => {
    if (loading) return;
    loadCurrentCounter();
    loadCurrentReceiptCounter();
  }, [loading, savedInvoicePrefix, savedReceiptPrefix]);

  const loadSettings = async () => {
    try {
      // Strict read: if the saved details cannot be read, never show an empty
      // form here, because saving it would replace the real details with blanks.
      const data = withDefaults(await CompanySettingsService.getSettingsStrict());
      setSettings(data);
      setSavedInvoicePrefix(data.invoicePrefix);
      setSavedReceiptPrefix(data.receiptPrefix);
    } catch (error) {
      Alert.alert(
        'Could Not Load Company Details',
        'Your saved company details could not be read just now. Nothing was changed. Please close the app and open it again.',
        [{ text: 'OK', onPress: () => navigation.goBack() }]
      );
    } finally {
      setLoading(false);
    }
  };

  const loadCurrentCounter = async () => {
    try {
      const counter = await InvoiceCounterService.getCurrentCounter(invoiceNumberPrefix);
      setCurrentCounter(counter);
    } catch (error) {
      console.error('Error loading invoice counter:', error);
    }
  };

  const loadCurrentReceiptCounter = async () => {
    try {
      const counter = await ReceiptCounterService.getCurrentCounter(receiptNumberPrefix);
      setCurrentReceiptCounter(counter);
    } catch (error) {
      console.error('Error loading receipt counter:', error);
    }
  };

  /**
   * Sets the invoice or receipt counter (last number used) to `requested`,
   * after telling the user plainly what it will do. Always acts on the SAVED prefix.
   */
  const changeCounter = async (kind: CounterKind, requested: number, isReset: boolean) => {
    const isInvoice = kind === 'invoice';
    const service = isInvoice ? InvoiceCounterService : ReceiptCounterService;
    const prefix = isInvoice ? invoiceNumberPrefix : receiptNumberPrefix;
    const setCurrent = isInvoice ? setCurrentCounter : setCurrentReceiptCounter;
    const setBusy = isInvoice ? setSavingCounter : setSavingReceiptCounter;
    const clearInput = isInvoice ? setNewCounterValue : setNewReceiptCounterValue;
    const reload = isInvoice ? loadCurrentCounter : loadCurrentReceiptCounter;
    const title = isInvoice ? 'Invoice' : 'Receipt';

    if (isInvoice ? invoicePrefixUnsaved : receiptPrefixUnsaved) {
      Alert.alert(
        'Save the Prefix First',
        `The ${kind} prefix typed above has not been saved yet. Numbering can only be changed for the saved prefix ("${prefix}").\n\nTap "Save Settings" first, then come back here.`
      );
      return;
    }

    // Read the counter again: the number on screen may be out of date.
    let current: number;
    try {
      current = await service.getCurrentCounter(prefix);
      setCurrent(current);
    } catch (error) {
      Alert.alert('Error', `Could not read the current ${kind} number. Nothing was changed.`);
      return;
    }

    if (isReset && current === 0) {
      Alert.alert(
        'Nothing to Reset',
        `No ${kind} numbers have been used with the prefix "${prefix}" yet. The next ${kind} will be ${prefix}-1.`
      );
      return;
    }

    const reusesNumbers = requested < current;
    const reused =
      requested + 1 === current
        ? `Number ${prefix}-${current} has already been issued and WILL BE ISSUED AGAIN`
        : `Numbers ${prefix}-${requested + 1} to ${prefix}-${current} have already been issued and WILL BE ISSUED AGAIN`;
    const message = reusesNumbers
      ? `The last ${kind} number used with the prefix "${prefix}" is ${current}.\n\n` +
        `If you continue, the next ${kind} will be ${prefix}-${requested + 1}. ${reused}, so two different ${kind}s will carry the same number.` +
        (isInvoice ? ' GST rules require every invoice number to be unique within a financial year.' : '') +
        `\n\nThe usual way to restart numbering for a new financial year is to change the ${kind} prefix instead (for example, add the year to it). A new prefix starts from 1 and repeats nothing.` +
        '\n\nContinue anyway?'
      : `This will set the last used ${kind} number to ${requested}.\n\nThe next ${kind} will be ${prefix}-${requested + 1}.\n\nAre you sure?`;

    Alert.alert(
      reusesNumbers ? `${title} Numbers Will Repeat` : `Confirm ${title} Counter Change`,
      message,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: reusesNumbers ? 'Reuse Numbers' : 'Confirm',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              if (isReset) {
                await service.resetCounter(prefix, requested);
              } else {
                await service.setCounter(prefix, requested);
                clearInput('');
              }
              setCurrent(requested);
              Alert.alert('Done', `${title} counter updated. Next ${kind}: ${prefix}-${requested + 1}`);
            } catch (error) {
              Alert.alert('Error', `Could not change the ${kind} counter. Check the number shown and try again.`);
              reload();
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
  };

  const handleSetTypedCounter = (kind: CounterKind) => {
    const newValue = parseCounterValue(kind === 'invoice' ? newCounterValue : newReceiptCounterValue);
    if (newValue === null) {
      Alert.alert('Invalid Value', 'Please enter a whole number, 0 or more');
      return;
    }
    changeCounter(kind, newValue, false);
  };

  const handleSetCounter = () => handleSetTypedCounter('invoice');
  const handleSetReceiptCounter = () => handleSetTypedCounter('receipt');
  const handleResetInvoiceCounter = () => changeCounter('invoice', 0, true);
  const handleResetReceiptCounter = () => changeCounter('receipt', 0, true);

  /** The example line under a "Set Counter Value" box. */
  const counterPreview = (typed: string, prefix: string, kind: CounterKind): string => {
    const value = parseCounterValue(typed);
    return value === null
      ? `For example, setting this to 50 means the next ${kind} will be ${prefix}-51`
      : `Setting this to ${value} means the next ${kind} will be ${prefix}-${value + 1}`;
  };

  /**
   * One sentence telling the user what a changed prefix does to numbering,
   * or null when there is nothing worth saying (no change, or first set-up).
   */
  const describePrefixChange = async (
    kind: CounterKind,
    savedPrefix: string,
    newPrefix: string
  ): Promise<string | null> => {
    const service = kind === 'invoice' ? InvoiceCounterService : ReceiptCounterService;
    const oldPrefix = service.cleanPrefix(savedPrefix);
    if (newPrefix === oldPrefix) return null;
    try {
      const lastOld = await service.getCurrentCounter(oldPrefix);
      if (lastOld === 0) return null;
      const lastNew = await service.getCurrentCounter(newPrefix);
      return `The ${kind} prefix changes from "${oldPrefix}" to "${newPrefix}". The last ${kind} was ${oldPrefix}-${lastOld}; the next one will be ${newPrefix}-${lastNew + 1}.`;
    } catch (error) {
      return `The ${kind} prefix changes from "${oldPrefix}" to "${newPrefix}". Numbering continues separately for the new prefix.`;
    }
  };

  /**
   * Uploads the backup to Google Drive after a save, when the user has chosen
   * Google Drive backup with "Sync on Save". Gives the line to add to the result
   * message ('' when no upload was due). Never throws: the save already succeeded.
   */
  const syncAfterSave = async (): Promise<string> => {
    const failed = '\n\nThe backup could NOT be uploaded to Google Drive';
    try {
      if (!isAuthenticated) return '';
      const [method, autoSyncEnabled] = await Promise.all([
        BackupService.getBackupMethod(),
        BackupService.isAutoSyncEnabled(),
      ]);
      if (method !== 'google_drive' || !autoSyncEnabled) return '';

      // A fresh token every time: a stored one stops working after about an hour.
      const token = await refreshAccessToken();
      if (!token) {
        return `${failed}: could not connect to your Google account. Open Settings and tap Sync Now.`;
      }

      const result = await BackupService.syncToGoogleDrive(token);
      return result.success ? '\n\nBackup uploaded to Google Drive.' : `${failed}. ${result.message}`;
    } catch (error) {
      console.error('Error syncing to Google Drive:', error);
      return `${failed}. Open Settings and tap Sync Now.`;
    }
  };

  const performSave = async (toSave: CompanySettings) => {
    setSaving(true);
    try {
      try {
        await CompanySettingsService.saveSettings(toSave);
      } catch (error) {
        Alert.alert('Error', 'Failed to save settings');
        return;
      }

      setSettings(toSave);
      setSavedInvoicePrefix(toSave.invoicePrefix);
      setSavedReceiptPrefix(toSave.receiptPrefix);

      const syncNote = await syncAfterSave();

      Alert.alert('Success', `Company settings saved successfully${syncNote}`, [
        { text: 'OK', onPress: () => navigation.goBack() },
      ]);
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  };

  const handleSave = async () => {
    if (!settings || savingRef.current) return;
    savingRef.current = true;
    // True once the save (or the question before it) has taken over releasing the lock.
    let handedOver = false;

    try {
      // Validation
      if (!settings.name.trim()) {
        Alert.alert('Validation Error', 'Company name is required');
        return;
      }

      const stateCode = settings.stateCode.trim();
      if (!settings.state.trim()) {
        Alert.alert('Validation Error', 'State is required. It is printed on every invoice.');
        return;
      }

      if (!STATE_CODE_REGEX.test(stateCode)) {
        Alert.alert(
          'Validation Error',
          'State Code must be the two-digit GST state code: 01 to 38, 97 or 99 (for example 32 for Kerala).'
        );
        return;
      }

      if (!settings.gstin.trim()) {
        Alert.alert('Validation Error', 'GSTIN is required');
        return;
      }

      if (!CompanySettingsService.validateGSTIN(settings.gstin)) {
        Alert.alert('Validation Error', 'Invalid GSTIN format');
        return;
      }

      if (!settings.mobile1.trim()) {
        Alert.alert('Validation Error', 'At least one mobile number is required');
        return;
      }

      if (!settings.bankDetails.accountNumber.trim()) {
        Alert.alert('Validation Error', 'Bank account number is required');
        return;
      }

      if (!CompanySettingsService.validateIFSC(settings.bankDetails.ifscCode)) {
        Alert.alert('Validation Error', 'Invalid IFSC Code format');
        return;
      }

      // Prefixes are saved without spaces around them. A prefix that is already
      // saved and has not been edited is not checked for odd characters, so an
      // existing business is never forced to rename the prefix it is using.
      const invoicePrefix = settings.invoicePrefix.trim();
      const receiptPrefix = settings.receiptPrefix.trim();

      if (!invoicePrefix) {
        Alert.alert('Validation Error', 'Invoice prefix is required (for example INV)');
        return;
      }

      if (!receiptPrefix) {
        Alert.alert('Validation Error', 'Receipt prefix is required (for example REC)');
        return;
      }

      if (invoicePrefixUnsaved && PREFIX_BAD_CHARS.test(invoicePrefix)) {
        Alert.alert('Validation Error', 'Invoice prefix cannot contain any of these characters:\n/ \\ : * ? " < > |');
        return;
      }

      if (receiptPrefixUnsaved && PREFIX_BAD_CHARS.test(receiptPrefix)) {
        Alert.alert('Validation Error', 'Receipt prefix cannot contain any of these characters:\n/ \\ : * ? " < > |');
        return;
      }

      const toSave: CompanySettings = { ...settings, invoicePrefix, receiptPrefix };

      // Things worth a second look that do not stop the save.
      const warnings: string[] = [];

      const gstinStateCode = settings.gstin.slice(0, 2);
      if (gstinStateCode !== stateCode) {
        warnings.push(
          `The GSTIN starts with ${gstinStateCode} but the State Code is ${stateCode}. The first two digits of a GSTIN are normally the state code.`
        );
      }

      const invoiceChange = await describePrefixChange('invoice', savedInvoicePrefix, invoicePrefix);
      if (invoiceChange) warnings.push(invoiceChange);
      const receiptChange = await describePrefixChange('receipt', savedReceiptPrefix, receiptPrefix);
      if (receiptChange) warnings.push(receiptChange);

      handedOver = true;

      if (warnings.length > 0) {
        Alert.alert(
          'Please Check',
          `${warnings.join('\n\n')}\n\nSave anyway?`,
          [
            { text: 'Go Back', style: 'cancel', onPress: () => { savingRef.current = false; } },
            { text: 'Save Anyway', onPress: () => { performSave(toSave); } },
          ],
          { cancelable: false, onDismiss: () => { savingRef.current = false; } }
        );
        return;
      }

      await performSave(toSave);
    } finally {
      if (!handedOver) {
        savingRef.current = false;
      }
    }
  };


  const updateField = (field: keyof CompanySettings, value: any) => {
    if (!settings) return;
    setSettings({ ...settings, [field]: value });
  };

  const updateNumericField = (field: keyof CompanySettings, value: string) => {
    if (!settings) return;
    // Digits only; anything else typed or pasted (spaces, dashes) is dropped
    setSettings({ ...settings, [field]: sanitizeDecimalText(value, 0) });
  };

  const updatePhoneField = (field: keyof CompanySettings, value: string) => {
    if (!settings) return;
    // Allow empty string
    if (value === '') {
      setSettings({ ...settings, [field]: '' });
      return;
    }
    // Only allow digits (no dashes, spaces, or other characters)
    const numericRegex = /^[0-9]+$/;
    if (numericRegex.test(value)) {
      setSettings({ ...settings, [field]: value });
    }
  };

  const updateBankField = (field: keyof CompanySettings['bankDetails'], value: string) => {
    if (!settings) return;
    setSettings({
      ...settings,
      bankDetails: {
        ...settings.bankDetails,
        [field]: value,
      },
    });
  };

  const updateNumericBankField = (field: keyof CompanySettings['bankDetails'], value: string) => {
    if (!settings) return;
    // Digits only; anything else typed or pasted (spaces, dashes) is dropped
    setSettings({
      ...settings,
      bankDetails: {
        ...settings.bankDetails,
        [field]: sanitizeDecimalText(value, 0),
      },
    });
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={styles.loadingText}>Loading settings...</Text>
      </View>
    );
  }

  if (!settings) return null;

  return (
    <View style={styles.container}>
      <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Company Details Section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Company Details</Text>

          <Text style={styles.label}>Company Name *</Text>
          <TextInput
            style={styles.input}
            value={settings.name}
            onChangeText={(text) => updateField('name', text)}
            placeholder="Company Name"
            placeholderTextColor={theme.text.light}
          />

          <Text style={styles.label}>Address Line 1 *</Text>
          <TextInput
            style={styles.input}
            value={settings.address1}
            onChangeText={(text) => updateField('address1', text)}
            placeholder="123, Business Park, Main Street"
            placeholderTextColor={theme.text.light}
          />

          <Text style={styles.label}>Address Line 2</Text>
          <TextInput
            style={styles.input}
            value={settings.address2}
            onChangeText={(text) => updateField('address2', text)}
            placeholder="Area/Locality"
            placeholderTextColor={theme.text.light}
          />

          <View style={styles.row}>
            <View style={styles.halfWidth}>
              <Text style={styles.label}>City *</Text>
              <TextInput
                style={styles.input}
                value={settings.city}
                onChangeText={(text) => updateField('city', text)}
                placeholder="City"
                placeholderTextColor={theme.text.light}
              />
            </View>
            <View style={styles.halfWidth}>
              <Text style={styles.label}>Pincode *</Text>
              <TextInput
                style={styles.input}
                value={settings.pincode}
                onChangeText={(text) => updateNumericField('pincode', text)}
                placeholder="400001"
                keyboardType="number-pad"
                placeholderTextColor={theme.text.light}
              />
            </View>
          </View>

          <View style={styles.row}>
            <View style={styles.halfWidth}>
              <Text style={styles.label}>State *</Text>
              <TextInput
                style={styles.input}
                value={settings.state}
                onChangeText={(text) => updateField('state', text)}
                placeholder="Maharashtra"
                placeholderTextColor={theme.text.light}
              />
            </View>
            <View style={styles.halfWidth}>
              <Text style={styles.label}>State Code *</Text>
              <TextInput
                style={styles.input}
                value={settings.stateCode}
                onChangeText={(text) => updateNumericField('stateCode', text)}
                placeholder="27"
                keyboardType="number-pad"
                maxLength={2}
                placeholderTextColor={theme.text.light}
              />
            </View>
          </View>

          <Text style={styles.label}>GSTIN/UIN *</Text>
          <TextInput
            style={styles.input}
            value={settings.gstin}
            onChangeText={(text) => updateField('gstin', text.toUpperCase())}
            placeholder="27ABCDE1234F1Z5"
            autoCapitalize="characters"
            maxLength={15}
            placeholderTextColor={theme.text.light}
          />
        </View>

        {/* Contact Details Section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Contact Details</Text>

          <Text style={styles.label}>Mobile Number 1 *</Text>
          <TextInput
            style={styles.input}
            value={settings.mobile1}
            onChangeText={(text) => updatePhoneField('mobile1', text)}
            placeholder="9876543210"
            keyboardType="number-pad"
            placeholderTextColor={theme.text.light}
          />

          <Text style={styles.label}>Mobile Number 2</Text>
          <TextInput
            style={styles.input}
            value={settings.mobile2 || ''}
            onChangeText={(text) => updatePhoneField('mobile2', text)}
            placeholder="9876543211"
            keyboardType="number-pad"
            placeholderTextColor={theme.text.light}
          />

          <Text style={styles.label}>Office Phone</Text>
          <TextInput
            style={styles.input}
            value={settings.officePhone || ''}
            onChangeText={(text) => updatePhoneField('officePhone', text)}
            placeholder="02212345678"
            keyboardType="number-pad"
            placeholderTextColor={theme.text.light}
          />

          <Text style={styles.label}>Email *</Text>
          <TextInput
            style={styles.input}
            value={settings.email}
            onChangeText={(text) => updateField('email', text)}
            placeholder="company@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            placeholderTextColor={theme.text.light}
          />
        </View>

        {/* Bank Details Section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Bank Details</Text>

          <Text style={styles.label}>Account Holder Name *</Text>
          <TextInput
            style={styles.input}
            value={settings.bankDetails.accountHolder}
            onChangeText={(text) => updateBankField('accountHolder', text)}
            placeholder="ABC ENTERPRISES"
            placeholderTextColor={theme.text.light}
          />

          <Text style={styles.label}>Bank Name *</Text>
          <TextInput
            style={styles.input}
            value={settings.bankDetails.bankName}
            onChangeText={(text) => updateBankField('bankName', text)}
            placeholder="STATE BANK OF INDIA"
            placeholderTextColor={theme.text.light}
          />

          <Text style={styles.label}>Account Number *</Text>
          <TextInput
            style={styles.input}
            value={settings.bankDetails.accountNumber}
            onChangeText={(text) => updateNumericBankField('accountNumber', text)}
            placeholder="123456789012"
            keyboardType="number-pad"
            placeholderTextColor={theme.text.light}
          />

          <Text style={styles.label}>Branch *</Text>
          <TextInput
            style={styles.input}
            value={settings.bankDetails.branch}
            onChangeText={(text) => updateBankField('branch', text)}
            placeholder="MAIN BRANCH"
            placeholderTextColor={theme.text.light}
          />

          <Text style={styles.label}>IFSC Code *</Text>
          <TextInput
            style={styles.input}
            value={settings.bankDetails.ifscCode}
            onChangeText={(text) => updateBankField('ifscCode', text.toUpperCase())}
            placeholder="SBIN0001234"
            autoCapitalize="characters"
            placeholderTextColor={theme.text.light}
          />
        </View>

        {/* Invoice Settings Section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Invoice Settings</Text>

          <Text style={styles.label}>Invoice Prefix *</Text>
          <TextInput
            style={styles.input}
            value={settings.invoicePrefix}
            onChangeText={(text) => updateField('invoicePrefix', text.toUpperCase())}
            placeholder="INV"
            autoCapitalize="characters"
            placeholderTextColor={theme.text.light}
          />
          <Text style={styles.hint}>
            This prefix will be added to all invoice numbers (e.g., KTMVS-101). Each prefix has its own numbering: a new prefix starts from 1.
          </Text>

          <Text style={styles.label}>Receipt Prefix *</Text>
          <TextInput
            style={styles.input}
            value={settings.receiptPrefix}
            onChangeText={(text) => updateField('receiptPrefix', text.toUpperCase())}
            placeholder="REC"
            autoCapitalize="characters"
            placeholderTextColor={theme.text.light}
          />
          <Text style={styles.hint}>
            This prefix will be added to all receipts (e.g., REC-101). Each prefix has its own numbering: a new prefix starts from 1.
          </Text>
        </View>

        {/* Invoice Counter Management Section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Invoice Counter</Text>

          <View style={styles.counterCard}>
            <View style={styles.counterInfo}>
              <Text style={styles.counterLabel}>Current Counter</Text>
              <Text style={styles.counterValue}>{currentCounter}</Text>
              <Text style={styles.counterHint}>
                Last used: {currentCounter > 0 ? `${invoiceNumberPrefix}-${currentCounter}` : 'none yet'}
              </Text>
              <Text style={styles.counterHint}>
                Next invoice: {invoiceNumberPrefix}-{currentCounter + 1}
              </Text>
              {invoicePrefixUnsaved && (
                <Text style={styles.counterHint}>
                  The prefix typed above is not saved yet. This is the numbering for the saved prefix.
                </Text>
              )}
            </View>
          </View>

          <View style={styles.counterSetSection}>
            <Text style={styles.label}>Set Counter Value</Text>
            <Text style={styles.hint}>
              Use this to set a starting number when reinstalling the app or to correct the counter
            </Text>
            <View style={styles.counterInputRow}>
              <TextInput
                style={styles.counterInput}
                value={newCounterValue}
                onChangeText={(text) => setNewCounterValue(sanitizeDecimalText(text, 0))}
                placeholder="e.g., 100"
                keyboardType="number-pad"
                maxLength={9}
                placeholderTextColor={theme.text.light}
              />
              <TouchableOpacity
                style={[styles.setCounterButton, savingCounter && styles.buttonDisabled]}
                onPress={handleSetCounter}
                disabled={savingCounter || !newCounterValue.trim()}
              >
                {savingCounter ? (
                  <ActivityIndicator color={theme.text.inverse} size="small" />
                ) : (
                  <Text style={styles.setCounterButtonText}>Set</Text>
                )}
              </TouchableOpacity>
            </View>
            <Text style={styles.warningText}>
              ⚠️ Be careful! {counterPreview(newCounterValue, invoiceNumberPrefix, 'invoice')}
            </Text>
          </View>

          <TouchableOpacity
            style={styles.resetCounterButton}
            onPress={handleResetInvoiceCounter}
          >
            <Text style={styles.resetCounterButtonText}>🔄 Reset Invoice Counter to 0</Text>
          </TouchableOpacity>
        </View>

        {/* Receipt Counter Management Section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Receipt Counter</Text>

          <View style={styles.counterCard}>
            <View style={styles.counterInfo}>
              <Text style={styles.counterLabel}>Current Counter</Text>
              <Text style={styles.counterValue}>{currentReceiptCounter}</Text>
              <Text style={styles.counterHint}>
                Last used: {currentReceiptCounter > 0 ? `${receiptNumberPrefix}-${currentReceiptCounter}` : 'none yet'}
              </Text>
              <Text style={styles.counterHint}>
                Next receipt: {receiptNumberPrefix}-{currentReceiptCounter + 1}
              </Text>
              {receiptPrefixUnsaved && (
                <Text style={styles.counterHint}>
                  The prefix typed above is not saved yet. This is the numbering for the saved prefix.
                </Text>
              )}
            </View>
          </View>

          <View style={styles.counterSetSection}>
            <Text style={styles.label}>Set Counter Value</Text>
            <Text style={styles.hint}>
              Use this to set a starting number when reinstalling the app or to correct the counter
            </Text>
            <View style={styles.counterInputRow}>
              <TextInput
                style={styles.counterInput}
                value={newReceiptCounterValue}
                onChangeText={(text) => setNewReceiptCounterValue(sanitizeDecimalText(text, 0))}
                placeholder="e.g., 100"
                keyboardType="number-pad"
                maxLength={9}
                placeholderTextColor={theme.text.light}
              />
              <TouchableOpacity
                style={[styles.setCounterButton, savingReceiptCounter && styles.buttonDisabled]}
                onPress={handleSetReceiptCounter}
                disabled={savingReceiptCounter || !newReceiptCounterValue.trim()}
              >
                {savingReceiptCounter ? (
                  <ActivityIndicator color={theme.text.inverse} size="small" />
                ) : (
                  <Text style={styles.setCounterButtonText}>Set</Text>
                )}
              </TouchableOpacity>
            </View>
            <Text style={styles.warningText}>
              ⚠️ Be careful! {counterPreview(newReceiptCounterValue, receiptNumberPrefix, 'receipt')}
            </Text>
          </View>

          <TouchableOpacity
            style={styles.resetCounterButton}
            onPress={handleResetReceiptCounter}
          >
            <Text style={styles.resetCounterButtonText}>🔄 Reset Receipt Counter to 0</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <TouchableOpacity
        style={[styles.saveButton, saving && styles.saveButtonDisabled]}
        onPress={handleSave}
        disabled={saving}
      >
        {saving ? (
          <ActivityIndicator color={theme.text.inverse} />
        ) : (
          <Text style={styles.saveButtonText}>Save Settings</Text>
        )}
      </TouchableOpacity>
    </View>
  );
};

const getStyles = (theme: any, bottomInset: number = 0) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.background,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: theme.background,
  },
  loadingText: {
    marginTop: 10,
    fontSize: 16,
    color: theme.text.secondary,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 100, // Add padding to prevent content from being hidden behind the save button
  },
  section: {
    padding: 15,
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.text.primary,
    marginBottom: 15,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.text.secondary,
    marginBottom: 5,
    marginTop: 10,
  },
  input: {
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    backgroundColor: theme.input.background,
    color: theme.text.primary,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  halfWidth: {
    width: '48%',
  },
  hint: {
    fontSize: 12,
    color: theme.text.secondary,
    fontStyle: 'italic',
    marginTop: 5,
  },
  saveButton: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: theme.primary,
    padding: 18,
    paddingBottom: 18 + bottomInset, // Add safe area inset to prevent overlap with navigation bar
    alignItems: 'center',
  },
  saveButtonDisabled: {
    opacity: 0.6,
  },
  saveButtonText: {
    color: theme.text.inverse,
    fontSize: 18,
    fontWeight: '700',
  },
  counterCard: {
    backgroundColor: theme.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: theme.border,
  },
  counterInfo: {
    alignItems: 'center',
  },
  counterLabel: {
    fontSize: 14,
    color: theme.text.secondary,
    marginBottom: 8,
  },
  counterValue: {
    fontSize: 36,
    fontWeight: '700',
    color: theme.primary,
    marginBottom: 8,
  },
  counterHint: {
    fontSize: 13,
    color: theme.text.secondary,
    marginTop: 2,
  },
  counterSetSection: {
    backgroundColor: theme.surface,
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: theme.border,
  },
  counterInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 10,
  },
  counterInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    backgroundColor: theme.input.background,
    color: theme.text.primary,
  },
  setCounterButton: {
    backgroundColor: theme.primary,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
  },
  setCounterButtonText: {
    color: theme.text.inverse,
    fontSize: 16,
    fontWeight: '600',
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  warningText: {
    fontSize: 12,
    color: theme.warning || '#FF9800',
    marginTop: 12,
    fontStyle: 'italic',
  },
  resetCounterButton: {
    marginTop: 16,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: theme.error,
    alignItems: 'center',
  },
  resetCounterButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.error,
  },
});

export default CompanySettingsScreen;
