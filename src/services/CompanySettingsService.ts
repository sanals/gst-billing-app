import AsyncStorage from '@react-native-async-storage/async-storage';
import { CompanySettings, DEFAULT_COMPANY_SETTINGS } from '../types/company';
import { isPlainObject, readJsonStrict } from './SafeStore';

const COMPANY_SETTINGS_KEY = '@company_settings';

export class CompanySettingsService {
  /** Fills every missing field (including the nested bank details) from the defaults. */
  private static complete(stored: unknown): CompanySettings {
    const data = (stored && typeof stored === 'object' ? stored : {}) as Partial<CompanySettings>;
    return {
      ...DEFAULT_COMPANY_SETTINGS,
      ...data,
      bankDetails: {
        ...DEFAULT_COMPANY_SETTINGS.bankDetails,
        ...(data.bankDetails && typeof data.bankDetails === 'object' ? data.bankDetails : {}),
      },
    };
  }

  /**
   * Get company settings from storage, for showing on screen.
   * Returns default (blank) settings if none are saved or they cannot be read.
   * Every field is always present.
   */
  static async getSettings(): Promise<CompanySettings> {
    try {
      const data = await AsyncStorage.getItem(COMPANY_SETTINGS_KEY);
      return this.complete(data ? JSON.parse(data) : null);
    } catch (error) {
      console.error('Error loading company settings:', error);
      return this.complete(null);
    }
  }

  /**
   * Company settings for printing a document. THROWS if they cannot be read, so an
   * invoice is never printed with blank company details because of a failed read.
   */
  static async getSettingsStrict(): Promise<CompanySettings> {
    const stored = await readJsonStrict<unknown>(COMPANY_SETTINGS_KEY, null, isPlainObject);
    return this.complete(stored);
  }

  /**
   * Save company settings to storage
   */
  static async saveSettings(settings: CompanySettings): Promise<void> {
    try {
      await AsyncStorage.setItem(COMPANY_SETTINGS_KEY, JSON.stringify(settings));
      console.log('Company settings saved successfully');
    } catch (error) {
      console.error('Error saving company settings:', error);
      throw error;
    }
  }

  /**
   * Reset to default settings
   */
  static async resetToDefaults(): Promise<void> {
    try {
      await this.saveSettings(DEFAULT_COMPANY_SETTINGS);
      console.log('Company settings reset to defaults');
    } catch (error) {
      console.error('Error resetting company settings:', error);
      throw error;
    }
  }

  /**
   * Get default settings without loading from storage
   */
  static getDefaultSettings(): CompanySettings {
    return this.complete(null);
  }

  /**
   * Validate GSTIN format
   * Format: 15 characters total
   * - 2 digits: State code (01-37)
   * - 10 alphanumeric: PAN (Permanent Account Number)
   * - 1 alphanumeric: Entity number (1-9 or A-Z)
   * - 1 alphanumeric: Default character (usually 'Z', but can vary)
   * - 1 alphanumeric: Check code
   * Example: 22AAUPJ7SS1B12M or 07ABCDE1234F1Z5
   * 
   * Note: This is a basic format validation. The actual GSTIN validation
   * includes checksum verification which is more complex.
   */
  static validateGSTIN(gstin: string): boolean {
    // Must be exactly 15 characters
    if (gstin.length !== 15) {
      return false;
    }
    
    // Format: 2 digits + 10 alphanumeric (PAN) + 1 alphanumeric (entity) + 1 alphanumeric + 1 alphanumeric (check)
    // More flexible: allows any alphanumeric in positions 13 and 14 (not strictly requiring 'Z')
    const gstinRegex = /^[0-9]{2}[A-Z0-9]{10}[1-9A-Z]{1}[A-Z0-9]{2}$/;
    return gstinRegex.test(gstin);
  }

  /**
   * Validate IFSC Code format
   * Format: SBIN0001234 (4 letters + 0 + 6 digits)
   */
  static validateIFSC(ifsc: string): boolean {
    const ifscRegex = /^[A-Z]{4}0[A-Z0-9]{6}$/;
    return ifscRegex.test(ifsc);
  }

  /**
   * Validate mobile number (Indian format)
   */
  static validateMobile(mobile: string): boolean {
    // Remove spaces and special characters
    const cleaned = mobile.replace(/[\s\-\(\)]/g, '');
    // Check if 10 digits
    return /^[6-9]\d{9}$/.test(cleaned);
  }

  /**
   * Validate email format
   */
  static validateEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }
}

