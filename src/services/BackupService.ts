/**
 * Backup Service
 *
 * A backup is ONE JSON file holding everything the app stores as data:
 * products, outlets, company settings, invoice and receipt numbering, and every
 * invoice and receipt record. It does NOT hold the PDF files; a missing PDF can be
 * made again from its record on the Saved Invoices / Saved Receipts screens.
 *
 * The file can be shared by hand (shareBackupFile) or uploaded to the user's
 * Google Drive (syncToGoogleDrive).
 *
 * Restore rules (applyBackup):
 *  - products, outlets and company settings on the phone are REPLACED by the backup;
 *  - invoices and receipts from the backup are ADDED to those already on the phone;
 *  - numbering becomes the HIGHER of phone and backup, and at least the highest
 *    number found on any restored record, so used numbers are never issued again.
 *  - the file is checked completely before anything is written.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { GoogleDriveService } from './GoogleDriveService';
import { StorageService } from './StorageService';
import { OutletService } from './OutletService';
import { InvoiceStorageService } from './InvoiceStorageService';
import { ReceiptStorageService } from './ReceiptStorageService';
import { InvoiceCounterService } from './InvoiceCounterService';
import { ReceiptCounterService } from './ReceiptCounterService';
import { NumberCounter } from './NumberCounter';
import { isPlainObject, readJsonStrict, withLock, writeJson } from './SafeStore';
import { DEFAULT_COMPANY_SETTINGS } from '../types/company';

const BACKUP_DATA_KEY = 'backup_metadata';
const BACKUP_METHOD_KEY = 'backup_method';
const AUTO_SYNC_ENABLED_KEY = 'auto_sync_enabled';
const COMPANY_SETTINGS_KEY = '@company_settings';
const PRODUCTS_KEY = '@products';
const OUTLETS_KEY = '@outlets';

const BACKUP_FORMAT_VERSION = '3.0';
const BACKUP_FILES_TO_KEEP = 3;

export type BackupMethod = 'manual' | 'google_drive';

export interface BackupMetadata {
  /** When a backup file was last really made or uploaded. '' if never. */
  lastBackupDate: string;
  backupVersion: number;
  totalInvoices: number;
  totalReceipts?: number;
  totalProducts: number;
  backupMethod?: BackupMethod;
  /** When the backup was last uploaded to Google Drive. */
  lastSyncDate?: string;
  /** Marks metadata written by a real backup (older app versions stamped every data change). */
  real?: boolean;
}

export interface BackupData {
  version: string;
  exportDate: string;
  products: unknown[];
  outlets: unknown[];
  companySettings: unknown;
  invoiceCounters: Record<string, number>;
  receiptCounters: Record<string, number>;
  invoices: unknown[];
  receipts: unknown[];
  /** Legacy single counter, kept so app versions before 3.0 can still read the file. */
  invoiceCounter: number;
}

type Result = { success: boolean; message: string };

const errorText = (error: unknown): string =>
  error instanceof Error && error.message ? error.message : 'Unknown error';

const isRecordList = (value: unknown): value is Record<string, unknown>[] =>
  Array.isArray(value) && value.every((v) => isPlainObject(v));

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

export class BackupService {
  /**
   * Status of the last REAL backup, or null if there has never been one.
   */
  static async getBackupStatus(): Promise<BackupMetadata | null> {
    try {
      const raw = await AsyncStorage.getItem(BACKUP_DATA_KEY);
      if (!raw) return null;
      const metadata = JSON.parse(raw) as BackupMetadata;
      if (!metadata || typeof metadata !== 'object') return null;
      if (metadata.real) return metadata;
      // Written by an older version, which stamped "now" on every data change.
      // Only an upload to Google Drive is trustworthy there.
      if (metadata.lastSyncDate) {
        return { ...metadata, lastBackupDate: metadata.lastSyncDate };
      }
      return null;
    } catch (error) {
      console.error('Error getting backup status:', error);
      return null;
    }
  }

  /**
   * Older code called this after every data change and it stamped "last backup: now"
   * although nothing had been backed up. It is kept so existing callers still work,
   * and deliberately does nothing. The real stamp is written by recordBackupDone().
   */
  static async updateBackupMetadata(): Promise<void> {
    return;
  }

  /** Stamps that a real backup containing `data` was made just now. */
  private static async recordBackupDone(data: BackupData, method: BackupMethod): Promise<void> {
    try {
      const previous = await this.getBackupStatus();
      const now = new Date().toISOString();
      const metadata: BackupMetadata = {
        lastBackupDate: now,
        backupVersion: Date.now(),
        totalInvoices: data.invoices.length,
        totalReceipts: data.receipts.length,
        totalProducts: data.products.length,
        backupMethod: method,
        lastSyncDate: method === 'google_drive' ? now : previous?.lastSyncDate,
        real: true,
      };
      await AsyncStorage.setItem(BACKUP_DATA_KEY, JSON.stringify(metadata));
    } catch (error) {
      console.error('Error recording backup:', error);
    }
  }

  /**
   * Kept for the Settings screen button. Nothing is uploaded by this call.
   */
  static async triggerManualBackup(): Promise<Result> {
    return {
      success: true,
      message:
        'Nothing is uploaded automatically. Use "Share backup file" (or Google Drive sync) to keep a copy outside this phone.',
    };
  }

  /**
   * Everything that goes into a backup. THROWS if any part cannot be read:
   * a backup that silently leaves something out is worse than no backup.
   */
  static async collectBackupData(): Promise<BackupData> {
    const [products, outlets, companySettings, invoiceCounters, receiptCounters, invoices, receipts] =
      await Promise.all([
        StorageService.getProducts(),
        OutletService.getOutlets(),
        readJsonStrict<unknown>(COMPANY_SETTINGS_KEY, null, isPlainObject),
        InvoiceCounterService.getAllCounters(),
        ReceiptCounterService.getAllCounters(),
        InvoiceStorageService.getAllInvoices(),
        ReceiptStorageService.getAllReceipts(),
      ]);

    return {
      version: BACKUP_FORMAT_VERSION,
      exportDate: new Date().toISOString(),
      products,
      outlets,
      companySettings,
      invoiceCounters,
      receiptCounters,
      invoices,
      receipts,
      invoiceCounter: invoiceCounters['KTMVS'] || invoiceCounters['INV'] || 0,
    };
  }

  /**
   * Export data as JSON file (for manual backup/restore). Returns the file path.
   */
  static async exportData(): Promise<string> {
    try {
      const backupData = await this.collectBackupData();

      const backupDir = `${FileSystem.documentDirectory}backups/`;
      const dirInfo = await FileSystem.getInfoAsync(backupDir);
      if (!dirInfo.exists) {
        await FileSystem.makeDirectoryAsync(backupDir, { intermediates: true });
      }

      // Name carries the date and time so the owner can tell backups apart
      // (e.g. gst_billing_backup_2026-12-06_091952.json). Local time.
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const stamp =
        `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
        `_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const fileName = `gst_billing_backup_${stamp}.json`;
      const filePath = `${backupDir}${fileName}`;
      await FileSystem.writeAsStringAsync(filePath, JSON.stringify(backupData));

      await this.recordBackupDone(backupData, 'manual');
      await this.removeOldBackupFiles(backupDir, fileName);

      return filePath;
    } catch (error) {
      console.error('Error exporting data:', error);
      throw error;
    }
  }

  /** Keeps only the newest few exported files so they do not fill the phone. */
  private static async removeOldBackupFiles(backupDir: string, keepName: string): Promise<void> {
    try {
      const names = (await FileSystem.readDirectoryAsync(backupDir))
        .filter((n) => /^gst_billing_backup_[\d_-]+\.json$/.test(n) && n !== keepName)
        .sort()
        .reverse();
      for (const name of names.slice(BACKUP_FILES_TO_KEEP - 1)) {
        await FileSystem.deleteAsync(`${backupDir}${name}`, { idempotent: true });
      }
    } catch (error) {
      console.log('Could not tidy old backup files:', error);
    }
  }

  /**
   * Share backup file (user can save to Google Drive manually)
   */
  static async shareBackupFile(): Promise<void> {
    try {
      const filePath = await this.exportData();

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(filePath, {
          mimeType: 'application/json',
          dialogTitle: 'Save Backup File',
        });
      } else {
        throw new Error('Sharing is not available');
      }
    } catch (error) {
      console.error('Error sharing backup:', error);
      throw error;
    }
  }

  /**
   * Checks a parsed backup. Returns a plain-words problem, or null when it is usable.
   */
  static validateBackup(data: unknown): string | null {
    if (!isPlainObject(data)) {
      return 'This file is not a GST Billing backup.';
    }
    const backup = data as Record<string, unknown>;

    const lists: Array<[string, string]> = [
      ['products', 'products'],
      ['outlets', 'outlets'],
      ['invoices', 'invoices'],
      ['receipts', 'receipts'],
    ];
    for (const [field, label] of lists) {
      if (backup[field] !== undefined && backup[field] !== null && !isRecordList(backup[field])) {
        return `The ${label} in this backup file are damaged.`;
      }
    }
    for (const field of ['invoiceCounters', 'receiptCounters', 'companySettings']) {
      if (backup[field] !== undefined && backup[field] !== null && !isPlainObject(backup[field])) {
        return `The ${field} part of this backup file is damaged.`;
      }
    }

    const products = (backup.products as Record<string, unknown>[] | undefined) || [];
    if (products.some((p) => !p.id || typeof p.name !== 'string')) {
      return 'Some products in this backup file have no name or id.';
    }
    const outlets = (backup.outlets as Record<string, unknown>[] | undefined) || [];
    if (outlets.some((o) => !o.id || typeof o.name !== 'string')) {
      return 'Some outlets in this backup file have no name or id.';
    }
    const invoices = (backup.invoices as Record<string, unknown>[] | undefined) || [];
    if (invoices.some((i) => !i.id || !i.fullInvoiceNumber || !Array.isArray(i.items))) {
      return 'Some invoices in this backup file are incomplete.';
    }
    const receipts = (backup.receipts as Record<string, unknown>[] | undefined) || [];
    if (receipts.some((r) => !r.id || !r.fullReceiptNumber)) {
      return 'Some receipts in this backup file are incomplete.';
    }

    const hasSettings = isPlainObject(backup.companySettings) &&
      Object.keys(backup.companySettings as object).length > 0;
    const hasAnything =
      products.length > 0 || outlets.length > 0 || invoices.length > 0 || receipts.length > 0 ||
      hasSettings ||
      (isPlainObject(backup.invoiceCounters) && Object.keys(backup.invoiceCounters as object).length > 0) ||
      typeof backup.invoiceCounter === 'number';
    if (!hasAnything) {
      return 'This backup file is empty. Nothing was restored.';
    }
    return null;
  }

  /**
   * Writes a checked backup into the app. See the restore rules at the top of this file.
   */
  static async applyBackup(data: unknown): Promise<Result> {
    const problem = this.validateBackup(data);
    if (problem) {
      return { success: false, message: problem };
    }
    const backup = data as Record<string, any>;
    const done: string[] = [];

    // Products and outlets: replaced (only when the backup has that part at all)
    if (Array.isArray(backup.products)) {
      await withLock(PRODUCTS_KEY, () => writeJson(PRODUCTS_KEY, backup.products));
      done.push(plural(backup.products.length, 'product'));
    }
    if (Array.isArray(backup.outlets)) {
      await withLock(OUTLETS_KEY, () => writeJson(OUTLETS_KEY, backup.outlets));
      done.push(plural(backup.outlets.length, 'outlet'));
    }

    // Company settings: replaced, filled up with defaults so no field is missing
    if (isPlainObject(backup.companySettings) && Object.keys(backup.companySettings).length > 0) {
      const settings = {
        ...DEFAULT_COMPANY_SETTINGS,
        ...backup.companySettings,
        bankDetails: {
          ...DEFAULT_COMPANY_SETTINGS.bankDetails,
          ...(isPlainObject(backup.companySettings.bankDetails) ? backup.companySettings.bankDetails : {}),
        },
      };
      await writeJson(COMPANY_SETTINGS_KEY, settings);
      done.push('company details');
    }

    // Invoices and receipts: added to what is already here
    const invoices: any[] = Array.isArray(backup.invoices) ? backup.invoices : [];
    const receipts: any[] = Array.isArray(backup.receipts) ? backup.receipts : [];
    if (invoices.length > 0) {
      const added = await InvoiceStorageService.addMissingInvoices(invoices);
      done.push(`${plural(added, 'invoice')} added` +
        (added < invoices.length ? ` (${invoices.length - added} were already on this phone)` : ''));
    }
    if (receipts.length > 0) {
      const added = await ReceiptStorageService.addMissingReceipts(receipts);
      done.push(`${plural(added, 'receipt')} added` +
        (added < receipts.length ? ` (${receipts.length - added} were already on this phone)` : ''));
    }

    // Numbering: never goes down
    if (isPlainObject(backup.invoiceCounters)) {
      await InvoiceCounterService.mergeCounters(backup.invoiceCounters);
    } else if (typeof backup.invoiceCounter === 'number') {
      // Legacy format (v1.0): single number, KTMVS prefix
      await InvoiceCounterService.mergeCounters({ KTMVS: backup.invoiceCounter });
    }
    if (isPlainObject(backup.receiptCounters)) {
      await ReceiptCounterService.mergeCounters(backup.receiptCounters);
    }
    // ...and is at least the highest number on any restored document
    const highest = (records: any[], field: string): Record<string, number> => {
      const result: Record<string, number> = {};
      for (const record of records) {
        const parsed = NumberCounter.parse(String(record[field] || ''));
        if (parsed && parsed.number > (result[parsed.prefix] || 0)) {
          result[parsed.prefix] = parsed.number;
        }
      }
      return result;
    };
    await InvoiceCounterService.mergeCounters(highest(invoices, 'fullInvoiceNumber'));
    await ReceiptCounterService.mergeCounters(highest(receipts, 'fullReceiptNumber'));
    done.push('numbering');

    const olderFormat = backup.invoices === undefined && backup.receipts === undefined;
    return {
      success: true,
      message:
        `Restored: ${done.join(', ')}.` +
        (olderFormat
          ? '\n\nThis backup was made by an older version of the app and holds no invoices or receipts.'
          : '\n\nPDF files are not part of a backup. Open Saved Invoices or Saved Receipts to make a PDF again.'),
    };
  }

  /**
   * Restore data from backup file
   */
  static async restoreFromBackup(filePath: string): Promise<Result> {
    try {
      const backupContent = await FileSystem.readAsStringAsync(filePath);
      let backupData: unknown;
      try {
        backupData = JSON.parse(backupContent);
      } catch (error) {
        return { success: false, message: 'This file is not a GST Billing backup. Nothing was restored.' };
      }
      return await this.applyBackup(backupData);
    } catch (error) {
      console.error('Error restoring backup:', error);
      return {
        success: false,
        message: `Failed to restore: ${errorText(error)}`,
      };
    }
  }

  /**
   * Get current backup method
   */
  static async getBackupMethod(): Promise<BackupMethod> {
    try {
      const method = await AsyncStorage.getItem(BACKUP_METHOD_KEY);
      return method === 'google_drive' ? 'google_drive' : 'manual';
    } catch (error) {
      console.error('Error getting backup method:', error);
      return 'manual';
    }
  }

  /**
   * Set backup method
   */
  static async setBackupMethod(method: BackupMethod): Promise<void> {
    try {
      await AsyncStorage.setItem(BACKUP_METHOD_KEY, method);
      console.log(`Backup method set to: ${method}`);
    } catch (error) {
      console.error('Error setting backup method:', error);
    }
  }

  /**
   * Check if auto-sync is enabled
   */
  static async isAutoSyncEnabled(): Promise<boolean> {
    try {
      const enabled = await AsyncStorage.getItem(AUTO_SYNC_ENABLED_KEY);
      return enabled === 'true';
    } catch (error) {
      console.error('Error checking auto-sync:', error);
      return false;
    }
  }

  /**
   * Set auto-sync enabled/disabled
   */
  static async setAutoSyncEnabled(enabled: boolean): Promise<void> {
    try {
      await AsyncStorage.setItem(AUTO_SYNC_ENABLED_KEY, enabled.toString());
      console.log(`Auto-sync ${enabled ? 'enabled' : 'disabled'}`);
    } catch (error) {
      console.error('Error setting auto-sync:', error);
    }
  }

  /**
   * Upload a full backup to Google Drive
   */
  static async syncToGoogleDrive(accessToken: string): Promise<Result> {
    try {
      const backupData = await this.collectBackupData();
      const result = await GoogleDriveService.uploadBackup(accessToken, backupData);
      if (result.success) {
        await this.recordBackupDone(backupData, 'google_drive');
      }
      return result;
    } catch (error) {
      console.error('Error syncing to Google Drive:', error);
      return {
        success: false,
        message: `Sync failed: ${errorText(error)}`,
      };
    }
  }

  /**
   * Restore from Google Drive
   */
  static async restoreFromGoogleDrive(accessToken: string): Promise<Result> {
    try {
      const downloadResult = await GoogleDriveService.downloadBackup(accessToken);

      if (!downloadResult.success || !downloadResult.data) {
        return {
          success: false,
          message: downloadResult.message,
        };
      }

      return await this.applyBackup(downloadResult.data);
    } catch (error) {
      console.error('Error restoring from Google Drive:', error);
      return {
        success: false,
        message: `Restore failed: ${errorText(error)}`,
      };
    }
  }
}
