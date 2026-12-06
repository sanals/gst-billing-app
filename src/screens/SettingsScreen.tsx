import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Alert, ActivityIndicator, Switch } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { StackNavigationProp } from '@react-navigation/stack';
import * as DocumentPicker from 'expo-document-picker';
import { useTheme } from '../contexts/ThemeContext';
import { RootStackParamList } from '../navigation/AppNavigator';
import { BackupService, BackupMethod } from '../services/BackupService';
import { useGoogleAuth } from '../contexts/GoogleAuthContext';

type SettingsScreenProps = {
  navigation: StackNavigationProp<RootStackParamList, 'Settings'>;
};

export default function SettingsScreen({ navigation }: SettingsScreenProps) {
  const { theme, themeMode, toggleTheme, useSystemTheme, setUseSystemTheme } = useTheme();
  const [backupStatus, setBackupStatus] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [backupMethod, setBackupMethodState] = useState<BackupMethod>('manual');
  const [autoSyncEnabled, setAutoSyncEnabledState] = useState(false);
  
  const { user, isAuthenticated, signIn, signOut, refreshAccessToken, isLoading: authLoading } = useGoogleAuth();

  useEffect(() => {
    loadBackupStatus();
    loadBackupMethod();
    loadAutoSyncEnabled();
  }, []);

  const errorText = (error: unknown, fallback: string) =>
    error instanceof Error && error.message ? error.message : fallback;

  const loadBackupStatus = async () => {
    try {
      const status = await BackupService.getBackupStatus();
      setBackupStatus(status);
    } catch (error) {
      // Unknown is shown as "Never" rather than as a backup that may not exist.
      setBackupStatus(null);
    }
  };

  const loadBackupMethod = async () => {
    try {
      const method = await BackupService.getBackupMethod();
      setBackupMethodState(method === 'google_drive' ? 'google_drive' : 'manual');
    } catch (error) {
      setBackupMethodState('manual');
    }
  };

  const loadAutoSyncEnabled = async () => {
    try {
      const enabled = await BackupService.isAutoSyncEnabled();
      setAutoSyncEnabledState(enabled === true);
    } catch (error) {
      setAutoSyncEnabledState(false);
    }
  };

  const handleExportBackup = async () => {
    setLoading(true);
    try {
      await BackupService.shareBackupFile();
      Alert.alert(
        'Backup File Created',
        'The backup is only safe once the file is saved outside this phone (for example in Google Drive, or sent to yourself by email). If you closed the share screen without saving it, tap the button again.'
      );
      await loadBackupStatus();
    } catch (error) {
      Alert.alert('Error', errorText(error, 'Failed to create backup file'));
    } finally {
      setLoading(false);
    }
  };

  // Shown before every restore, from a file or from Google Drive.
  const RESTORE_WARNING =
    'Products, shops and company details on this phone will be REPLACED by the ones in the backup.\n\n' +
    'Invoices and receipts in the backup will be ADDED to those already on this phone. None are deleted.\n\n' +
    'Invoice and receipt numbering continues from whichever is higher, this phone or the backup.\n\n' +
    'Continue?';

  const handleRestoreBackup = async () => {
    Alert.alert(
      'Restore from Backup File',
      RESTORE_WARNING,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          style: 'destructive',
          onPress: async () => {
            setLoading(true);
            try {
              // Pick backup file. Some file apps do not label a .json file as JSON,
              // so plain text and "unknown type" files must be selectable too.
              const result = await DocumentPicker.getDocumentAsync({
                type: ['application/json', 'text/plain', 'application/octet-stream'],
                copyToCacheDirectory: true,
              });

              const fileUri = result.canceled ? undefined : result.assets?.[0]?.uri;
              if (!fileUri) {
                return;
              }

              // Restore from backup; the service says exactly what happened.
              const restoreResult = await BackupService.restoreFromBackup(fileUri);
              Alert.alert(restoreResult.success ? 'Success' : 'Error', restoreResult.message);
              await loadBackupStatus();
            } catch (error) {
              console.error('Restore error:', error);
              Alert.alert('Error', errorText(error, 'Failed to restore backup. Please check the file.'));
            } finally {
              setLoading(false);
            }
          },
        },
      ]
    );
  };

  const applyBackupMethod = async (method: BackupMethod, announce: boolean = true) => {
    try {
      await BackupService.setBackupMethod(method);
      setBackupMethodState(method);
    } catch (error) {
      Alert.alert('Error', 'Could not save the backup method. Please try again.');
      return;
    }

    if (!announce) return;

    Alert.alert(
      'Backup Method Changed',
      method === 'manual'
        ? 'Manual backup selected. Use "Export Backup File" to make a backup.'
        : 'Google Drive backup selected. Tap "Sync Now" to upload a backup.'
    );
  };

  const handleBackupMethodChange = async (method: BackupMethod) => {
    // Tapping the method already in use changes nothing.
    if (method === backupMethod) return;

    if (method === 'google_drive' && !isAuthenticated) {
      Alert.alert(
        'Google Sign-In Required',
        'You need to sign in with Google to use Google Drive backup.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Sign In',
            onPress: async () => {
              // The "signed in" message is enough; the screen switches to Google Drive.
              if (await handleGoogleSignIn()) {
                await applyBackupMethod('google_drive', false);
              }
            },
          },
        ]
      );
      return;
    }

    await applyBackupMethod(method);
  };

  /** Resolves true only when the user is really signed in afterwards. */
  const handleGoogleSignIn = async (): Promise<boolean> => {
    setLoading(true);
    try {
      const signedIn = await signIn();
      if (signedIn) {
        Alert.alert('Success', 'Signed in with Google successfully!');
      }
      return signedIn;
    } catch (error) {
      console.error('Google Sign-In error:', error);
      Alert.alert('Error', 'Failed to sign in with Google. Please try again.');
      return false;
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignOut = async () => {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out? Backups will no longer be uploaded to Google Drive.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: async () => {
            setLoading(true);
            try {
              // Never throws: the account is always removed from this phone.
              await signOut();
              setBackupMethodState('manual');
              setAutoSyncEnabledState(false);
              try {
                await BackupService.setBackupMethod('manual');
                await BackupService.setAutoSyncEnabled(false);
              } catch (error) {
                console.error('Error saving backup settings after sign out:', error);
              }
              Alert.alert('Success', 'Signed out successfully');
            } finally {
              setLoading(false);
            }
          },
        },
      ]
    );
  };

  /**
   * A fresh Google access token for one Drive operation (tokens last about an
   * hour, so one is never kept). Tells the user and gives null when it cannot be had.
   */
  const getDriveToken = async (): Promise<string | null> => {
    if (!isAuthenticated) {
      Alert.alert('Error', 'Please sign in with Google first');
      return null;
    }
    const token = await refreshAccessToken();
    if (!token) {
      Alert.alert(
        'Google Drive',
        'Could not connect to your Google account. Check the internet connection and try again. If it still fails, please sign in with Google again.'
      );
    }
    return token;
  };

  const handleAutoSyncToggle = async (enabled: boolean) => {
    if (enabled && !isAuthenticated) {
      Alert.alert('Error', 'Please sign in with Google first');
      return;
    }

    try {
      await BackupService.setAutoSyncEnabled(enabled);
      setAutoSyncEnabledState(enabled);
    } catch (error) {
      Alert.alert('Error', 'Could not save this setting. Please try again.');
      return;
    }

    if (enabled) {
      // Upload a backup straight away; its result is shown by handleSyncNow.
      handleSyncNow();
    }
  };

  const handleSyncNow = async () => {
    setLoading(true);
    try {
      const token = await getDriveToken();
      if (!token) return;

      const result = await BackupService.syncToGoogleDrive(token);
      Alert.alert(result.success ? 'Success' : 'Error', result.message);
      await loadBackupStatus();
    } catch (error) {
      Alert.alert('Error', errorText(error, 'Failed to sync to Google Drive'));
    } finally {
      setLoading(false);
    }
  };

  const handleRestoreFromGoogleDrive = async () => {
    if (!isAuthenticated) {
      Alert.alert('Error', 'Please sign in with Google first');
      return;
    }

    Alert.alert(
      'Restore from Google Drive',
      RESTORE_WARNING,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore',
          style: 'destructive',
          onPress: async () => {
            setLoading(true);
            try {
              const token = await getDriveToken();
              if (!token) return;

              const result = await BackupService.restoreFromGoogleDrive(token);
              Alert.alert(result.success ? 'Success' : 'Error', result.message);
              await loadBackupStatus();
            } catch (error) {
              Alert.alert('Error', errorText(error, 'Failed to restore from Google Drive'));
            } finally {
              setLoading(false);
            }
          },
        },
      ]
    );
  };

  const formatDate = (dateString?: string | null) => {
    if (!dateString) return 'Never';
    try {
      const date = new Date(dateString);
      if (isNaN(date.getTime())) return 'Never';
      return date.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return 'Unknown';
    }
  };

  // What the last backup held. A missing or odd value shows as 0, never a crash.
  const count = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  const hasBackup = formatDate(backupStatus?.lastBackupDate) !== 'Never';
  const hasDriveBackup = formatDate(backupStatus?.lastSyncDate) !== 'Never';

  const styles = getStyles(theme);

  return (
    <View style={styles.container}>
      <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
      
      <ScrollView style={styles.scrollView}>
        <View style={styles.content}>
          {/* Theme Toggle */}
          <View style={styles.settingsGroup}>
            <Text style={styles.groupTitle}>🎨 Appearance</Text>
            
            {/* Use System Theme Toggle */}
            <View style={styles.settingRow}>
              <View style={styles.settingInfo}>
                <Text style={styles.settingLabel}>Use System Theme</Text>
                <Text style={styles.settingDescription}>
                  Automatically match device theme
                </Text>
              </View>
              <Switch
                value={useSystemTheme}
                onValueChange={setUseSystemTheme}
                trackColor={{ false: theme.border, true: theme.primary }}
                thumbColor={useSystemTheme ? theme.text.inverse : theme.border}
              />
            </View>

            {/* Manual Dark Mode Toggle (only shown when not using system theme) */}
            {!useSystemTheme && (
              <View style={styles.settingRow}>
                <View style={styles.settingInfo}>
                  <Text style={styles.settingLabel}>Dark Mode</Text>
                  <Text style={styles.settingDescription}>
                    Switch between light and dark theme
                  </Text>
                </View>
                <Switch
                  value={themeMode === 'dark'}
                  onValueChange={toggleTheme}
                  trackColor={{ false: theme.border, true: theme.primary }}
                  thumbColor={themeMode === 'dark' ? theme.surface : theme.text.inverse}
                />
              </View>
            )}
          </View>
          <View style={styles.settingsGroup}>
            <Text style={styles.groupTitle}>📦 Backup & Sync</Text>
            
            {/* Backup Method Selection */}
            <View style={styles.methodCard}>
              <Text style={styles.methodTitle}>Backup Method</Text>
              <View style={styles.methodButtons}>
                <TouchableOpacity
                  style={[styles.methodButton, backupMethod === 'manual' && styles.methodButtonActive]}
                  onPress={() => handleBackupMethodChange('manual')}
                  disabled={loading}
                >
                  <Text style={[styles.methodButtonText, backupMethod === 'manual' && styles.methodButtonTextActive]}>
                    Manual
                  </Text>
                  <Text style={styles.methodButtonDesc}>No login required</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.methodButton, backupMethod === 'google_drive' && styles.methodButtonActive]}
                  onPress={() => handleBackupMethodChange('google_drive')}
                  disabled={loading}
                >
                  <Text style={[styles.methodButtonText, backupMethod === 'google_drive' && styles.methodButtonTextActive]}>
                    Google Drive
                  </Text>
                  <Text style={styles.methodButtonDesc}>Google sign-in</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Manual Backup Section */}
            {backupMethod === 'manual' && (
              <View style={styles.backupCard}>
                <Text style={styles.backupTitle}>Manual Backup</Text>
                <Text style={styles.backupDescription}>
                  Creates a backup file that you save yourself, for example to Google Drive or by email. Nothing is backed up until you do this.
                </Text>

                <View style={styles.backupInfo}>
                  <View style={styles.backupInfoRow}>
                    <Text style={styles.backupInfoLabel}>Last Backup:</Text>
                    <Text style={styles.backupInfoValue}>
                      {formatDate(backupStatus?.lastBackupDate)}
                    </Text>
                  </View>
                  {hasBackup && (
                    <>
                      <View style={styles.backupInfoRow}>
                        <Text style={styles.backupInfoLabel}>Invoices:</Text>
                        <Text style={styles.backupInfoValue}>{count(backupStatus?.totalInvoices)}</Text>
                      </View>
                      <View style={styles.backupInfoRow}>
                        <Text style={styles.backupInfoLabel}>Receipts:</Text>
                        <Text style={styles.backupInfoValue}>{count(backupStatus?.totalReceipts)}</Text>
                      </View>
                      <View style={styles.backupInfoRow}>
                        <Text style={styles.backupInfoLabel}>Products:</Text>
                        <Text style={styles.backupInfoValue}>{count(backupStatus?.totalProducts)}</Text>
                      </View>
                    </>
                  )}
                </View>

                <TouchableOpacity
                  style={[styles.backupButton, loading && styles.buttonDisabled]}
                  onPress={handleExportBackup}
                  disabled={loading}
                >
                  {loading ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : (
                    <Text style={styles.backupButtonText}>Export Backup File</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.backupButton, styles.backupButtonRestore, loading && styles.buttonDisabled]}
                  onPress={handleRestoreBackup}
                  disabled={loading}
                >
                  <Text style={styles.backupButtonText}>Restore from Backup File</Text>
                </TouchableOpacity>

                <Text style={styles.backupNote}>
                  💡 The backup file holds your products, shops, company details, invoice and receipt numbering, and your invoice and receipt records.{'\n'}
                  It does NOT hold the PDF files. Save the file outside this phone: a copy kept only on the phone is lost with the phone.
                </Text>
              </View>
            )}

            {/* Google Drive Backup Section */}
            {backupMethod === 'google_drive' && (
              <View style={styles.backupCard}>
                <Text style={styles.backupTitle}>Google Drive Backup</Text>

                {!isAuthenticated ? (
                  <>
                    <Text style={styles.backupDescription}>
                      Sign in with Google to upload your backup to your Google Drive.
                    </Text>
                    <TouchableOpacity 
                      style={[styles.backupButton, (loading || authLoading) && styles.buttonDisabled]}
                      onPress={handleGoogleSignIn}
                      disabled={loading || authLoading}
                    >
                      {loading || authLoading ? (
                        <ActivityIndicator color="#fff" size="small" />
                      ) : (
                        <Text style={styles.backupButtonText}>🔐 Sign in with Google</Text>
                      )}
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <View style={styles.googleUserInfo}>
                      <Text style={styles.googleUserLabel}>Signed in as:</Text>
                      <Text style={styles.googleUserEmail}>{user?.email}</Text>
                      <TouchableOpacity 
                        style={styles.googleSignOutButton}
                        onPress={handleGoogleSignOut}
                        disabled={loading}
                      >
                        <Text style={styles.googleSignOutText}>Sign Out</Text>
                      </TouchableOpacity>
                    </View>

                    <View style={styles.backupInfo}>
                      <View style={styles.backupInfoRow}>
                        <Text style={styles.backupInfoLabel}>Last Sync:</Text>
                        <Text style={styles.backupInfoValue}>
                          {formatDate(backupStatus?.lastSyncDate)}
                        </Text>
                      </View>
                      {hasDriveBackup && (
                        <>
                          <View style={styles.backupInfoRow}>
                            <Text style={styles.backupInfoLabel}>Invoices:</Text>
                            <Text style={styles.backupInfoValue}>{count(backupStatus?.totalInvoices)}</Text>
                          </View>
                          <View style={styles.backupInfoRow}>
                            <Text style={styles.backupInfoLabel}>Receipts:</Text>
                            <Text style={styles.backupInfoValue}>{count(backupStatus?.totalReceipts)}</Text>
                          </View>
                          <View style={styles.backupInfoRow}>
                            <Text style={styles.backupInfoLabel}>Products:</Text>
                            <Text style={styles.backupInfoValue}>{count(backupStatus?.totalProducts)}</Text>
                          </View>
                        </>
                      )}
                    </View>

                    {/* Auto-Sync Toggle */}
                    <View style={styles.autoSyncRow}>
                      <View style={styles.autoSyncInfo}>
                        <Text style={styles.autoSyncLabel}>Sync on Save</Text>
                        <Text style={styles.autoSyncDesc}>
                          Also uploads the backup each time you save Company Settings. New invoices, receipts and products are not uploaded on their own: tap Sync Now.
                        </Text>
                      </View>
                      <Switch
                        value={autoSyncEnabled}
                        onValueChange={handleAutoSyncToggle}
                        disabled={loading}
                        trackColor={{ false: theme.border, true: theme.primary }}
                        thumbColor={autoSyncEnabled ? theme.text.inverse : theme.border}
                      />
                    </View>

                    <TouchableOpacity 
                      style={[styles.backupButton, loading && styles.buttonDisabled]}
                      onPress={handleSyncNow}
                      disabled={loading}
                    >
                      {loading ? (
                        <ActivityIndicator color="#fff" size="small" />
                      ) : (
                        <Text style={styles.backupButtonText}>Sync Now</Text>
                      )}
                    </TouchableOpacity>

                    <TouchableOpacity 
                      style={[styles.backupButton, styles.backupButtonRestore, loading && styles.buttonDisabled]}
                      onPress={handleRestoreFromGoogleDrive}
                      disabled={loading}
                    >
                      <Text style={styles.backupButtonText}>Restore from Google Drive</Text>
                    </TouchableOpacity>

                    <Text style={styles.backupNote}>
                      ☁️ The backup is uploaded to your Google Drive when you tap Sync Now{autoSyncEnabled ? ' and when you save Company Settings' : ''}. It is not uploaded at any other time.{'\n'}
                      It holds your products, shops, company details, invoice and receipt numbering, and your invoice and receipt records. It does NOT hold the PDF files.
                    </Text>
                  </>
                )}
              </View>
            )}
          </View>

          <View style={styles.settingsGroup}>
            <Text style={styles.groupTitle}>About</Text>
            <View style={styles.settingItem}>
              <Text style={styles.settingText}>Version</Text>
              <Text style={styles.settingValue}>1.0.0</Text>
            </View>
          </View>

          <TouchableOpacity 
            style={styles.button}
            onPress={() => navigation.navigate('Home')}
          >
            <Text style={styles.buttonText}>Back to Home</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const getStyles = (theme: any) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.background,
  },
  scrollView: {
    flex: 1,
  },
  content: {
    padding: 20,
    paddingTop: 20,
  },
  settingRow: {
    backgroundColor: theme.card.background,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderRadius: 12,
    marginBottom: 8,
    shadowColor: theme.card.shadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  settingInfo: {
    flex: 1,
  },
  settingLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: theme.text.primary,
    marginBottom: 4,
  },
  settingDescription: {
    fontSize: 13,
    color: theme.text.secondary,
  },
  settingsGroup: {
    marginBottom: 30,
  },
  groupTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: theme.text.primary,
    marginBottom: 12,
    paddingLeft: 4,
  },
  settingItem: {
    backgroundColor: theme.card.background,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderRadius: 12,
    marginBottom: 8,
    shadowColor: theme.card.shadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  settingText: {
    fontSize: 16,
    color: theme.text.primary,
  },
  settingArrow: {
    fontSize: 24,
    color: theme.text.light,
  },
  settingValue: {
    fontSize: 16,
    color: theme.text.light,
  },
  backupCard: {
    backgroundColor: theme.card.background,
    borderRadius: 12,
    padding: 16,
    marginBottom: 8,
    shadowColor: theme.card.shadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  backupTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: theme.text.primary,
    marginBottom: 8,
  },
  backupDescription: {
    fontSize: 14,
    color: theme.text.secondary,
    lineHeight: 20,
    marginBottom: 16,
  },
  backupInfo: {
    backgroundColor: theme.background,
    borderRadius: 8,
    padding: 12,
    marginBottom: 16,
  },
  backupInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  backupInfoLabel: {
    fontSize: 14,
    color: theme.text.secondary,
    fontWeight: '500',
  },
  backupInfoValue: {
    fontSize: 14,
    color: theme.text.primary,
    fontWeight: '600',
  },
  backupButton: {
    backgroundColor: theme.primary,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 10,
  },
  backupButtonSecondary: {
    backgroundColor: 'transparent',
    borderWidth: 2,
    borderColor: theme.primary,
  },
  backupButtonRestore: {
    backgroundColor: theme.success,
    marginTop: 5,
  },
  backupButtonText: {
    color: theme.text.inverse,
    fontSize: 16,
    fontWeight: '600',
  },
  backupButtonTextSecondary: {
    color: theme.primary,
    fontSize: 16,
    fontWeight: '600',
  },
  backupNote: {
    fontSize: 12,
    color: theme.text.secondary,
    fontStyle: 'italic',
    marginTop: 8,
    textAlign: 'center',
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  methodCard: {
    backgroundColor: theme.card.background,
    borderRadius: 12,
    padding: 16,
    marginBottom: 15,
    shadowColor: theme.card.shadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  methodTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: theme.text.primary,
    marginBottom: 12,
  },
  methodButtons: {
    flexDirection: 'row',
    gap: 10,
  },
  methodButton: {
    flex: 1,
    padding: 15,
    borderRadius: 8,
    backgroundColor: theme.background,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  methodButtonActive: {
    backgroundColor: theme.background,
    borderColor: theme.primary,
  },
  methodButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: theme.text.secondary,
    marginBottom: 4,
  },
  methodButtonTextActive: {
    color: theme.primary,
  },
  methodButtonDesc: {
    fontSize: 12,
    color: theme.text.secondary,
  },
  googleUserInfo: {
    backgroundColor: theme.background,
    borderRadius: 8,
    padding: 12,
    marginBottom: 16,
  },
  googleUserLabel: {
    fontSize: 12,
    color: theme.text.secondary,
    marginBottom: 4,
  },
  googleUserEmail: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.text.primary,
    marginBottom: 8,
  },
  googleSignOutButton: {
    alignSelf: 'flex-start',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: theme.error + '20',
  },
  googleSignOutText: {
    fontSize: 12,
    color: theme.error,
    fontWeight: '600',
  },
  autoSyncRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    backgroundColor: theme.background,
    borderRadius: 8,
    marginBottom: 16,
  },
  autoSyncInfo: {
    flex: 1,
  },
  autoSyncLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: theme.text.primary,
    marginBottom: 2,
  },
  autoSyncDesc: {
    fontSize: 12,
    color: theme.text.secondary,
  },
  button: {
    backgroundColor: theme.primary,
    paddingVertical: 16,
    paddingHorizontal: 24,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 20,
  },
  buttonText: {
    color: theme.text.inverse,
    fontSize: 18,
    fontWeight: '600',
  },
});

