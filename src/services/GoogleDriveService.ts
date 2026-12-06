/**
 * Google Drive Service - Auto Sync to Google Drive
 * 
 * This service handles automatic backup and restore of app data
 * to Google Drive using the Google Drive API.
 */

import * as FileSystem from 'expo-file-system/legacy';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const APP_FOLDER_NAME = 'GST_Billing_Backups';
const BACKUP_FILE_NAME = 'gst_billing_backup.json';

export interface DriveFile {
  id: string;
  name: string;
  modifiedTime: string;
  size: string;
}

export class GoogleDriveService {
  /**
   * Turns a failed Drive response into an Error whose message a person can act on.
   * Every Drive call must check `response.ok` and throw this, so that a refused
   * request is never mistaken for "nothing found" or for success.
   */
  private static async toError(response: Response, what: string): Promise<Error> {
    if (response.status === 401) {
      return new Error('Google sign-in has expired. Please sign in with Google again.');
    }

    let detail = '';
    try {
      const text = await response.text();
      try {
        detail = JSON.parse(text)?.error?.message || '';
      } catch {
        detail = text.slice(0, 200);
      }
    } catch {
      // No readable body; the status code alone is reported.
    }

    if (response.status === 403 && /insufficient authentication scopes/i.test(detail)) {
      return new Error(
        'This app was not given access to Google Drive. Sign out, sign in with Google again and allow Google Drive access.'
      );
    }

    return new Error(
      detail ? `${detail} (error ${response.status})` : `${what} failed (error ${response.status})`
    );
  }

  /** The text shown to the user for a failed Drive operation. */
  private static describe(error: unknown): string {
    const message = error instanceof Error ? error.message : '';
    if (message === 'Network request failed') {
      return 'Could not reach Google Drive. Check the internet connection and try again.';
    }
    return message || 'Unknown error';
  }

  /**
   * Lists the files this app can see that match `query`, in the given order.
   * THROWS when Drive refuses the request (it does not return an empty list).
   */
  private static async listFiles(
    accessToken: string,
    query: string,
    orderBy: string
  ): Promise<DriveFile[]> {
    const url =
      `${DRIVE_API_BASE}/files?q=${encodeURIComponent(query)}` +
      `&orderBy=${encodeURIComponent(orderBy)}` +
      `&fields=${encodeURIComponent('files(id,name,modifiedTime,size)')}`;

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!response.ok) {
      throw await this.toError(response, 'Searching Google Drive');
    }

    const data = await response.json();
    return Array.isArray(data?.files) ? data.files : [];
  }

  /**
   * The backup files in the app folder, NEWEST FIRST. There is normally one, but
   * older versions could create a second copy, so callers always use the first.
   */
  private static async listBackupFiles(accessToken: string, folderId: string): Promise<DriveFile[]> {
    return this.listFiles(
      accessToken,
      `name='${BACKUP_FILE_NAME}' and '${folderId}' in parents and trashed=false`,
      'modifiedTime desc'
    );
  }

  /**
   * Get or create app folder in Google Drive
   */
  static async getAppFolderId(accessToken: string): Promise<string> {
    try {
      // Search for existing folder (oldest first, so the same one is always chosen)
      const folders = await this.listFiles(
        accessToken,
        `name='${APP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
        'createdTime'
      );

      if (folders.length > 0) {
        return folders[0].id;
      }

      // Create folder if it doesn't exist
      const createUrl = `${DRIVE_API_BASE}/files`;
      const createResponse = await fetch(createUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: APP_FOLDER_NAME,
          mimeType: 'application/vnd.google-apps.folder',
        }),
      });

      if (!createResponse.ok) {
        throw await this.toError(createResponse, 'Creating the backup folder');
      }

      const createData = await createResponse.json();
      if (!createData?.id) {
        throw new Error('Google Drive did not create the backup folder');
      }
      return createData.id;
    } catch (error) {
      console.error('Error getting/creating app folder:', error);
      throw error;
    }
  }

  /**
   * Upload backup file to Google Drive
   */
  static async uploadBackup(
    accessToken: string,
    backupData: any
  ): Promise<{ success: boolean; fileId?: string; message: string }> {
    try {
      const folderId = await this.getAppFolderId(accessToken);

      // Check if backup file already exists. A failed search throws, so a second
      // copy is never created just because the search did not work.
      const existingFiles = await this.listBackupFiles(accessToken, folderId);
      const existingFileId = existingFiles[0]?.id;

      // Compact JSON: a backup with invoices is a few MB and indenting adds a third.
      const backupJson = JSON.stringify(backupData);
      const boundary = '-------314159265358979323846';
      const delimiter = `\r\n--${boundary}\r\n`;
      const closeDelimiter = `\r\n--${boundary}--`;

      let url: string;
      let method: string;
      let metadata: any;

      if (existingFileId) {
        // Update existing file - use addParents/removeParents instead of parents
        url = `${DRIVE_UPLOAD_BASE}/files/${existingFileId}?uploadType=multipart`;
        method = 'PATCH';
        metadata = {
          name: BACKUP_FILE_NAME,
          mimeType: 'application/json',
        };
      } else {
        // Create new file - can use parents
        url = `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart`;
        method = 'POST';
        metadata = {
          name: BACKUP_FILE_NAME,
          mimeType: 'application/json',
          parents: [folderId],
        };
      }

      const multipartRequestBody =
        delimiter +
        'Content-Type: application/json\r\n\r\n' +
        JSON.stringify(metadata) +
        delimiter +
        'Content-Type: application/json\r\n\r\n' +
        backupJson +
        closeDelimiter;

      const uploadResponse = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipartRequestBody,
      });

      if (!uploadResponse.ok) {
        throw await this.toError(uploadResponse, 'Uploading the backup');
      }

      const uploadData = await uploadResponse.json();
      if (!uploadData?.id) {
        throw new Error('Google Drive did not confirm the upload');
      }

      return {
        success: true,
        fileId: uploadData.id,
        message: existingFileId
          ? 'Backup in Google Drive updated successfully'
          : 'Backup saved to Google Drive successfully',
      };
    } catch (error) {
      console.error('Error uploading backup:', error);
      return {
        success: false,
        message: `Upload failed: ${this.describe(error)}`,
      };
    }
  }

  /**
   * Download backup file from Google Drive
   */
  static async downloadBackup(
    accessToken: string
  ): Promise<{ success: boolean; data?: any; message: string }> {
    try {
      const folderId = await this.getAppFolderId(accessToken);

      // Search for backup file (newest first)
      const files = await this.listBackupFiles(accessToken, folderId);

      if (files.length === 0) {
        return {
          success: false,
          message: 'No backup found in Google Drive',
        };
      }

      const fileId = files[0].id;

      // Download file content
      const downloadUrl = `${DRIVE_API_BASE}/files/${fileId}?alt=media`;

      const downloadResponse = await fetch(downloadUrl, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      if (!downloadResponse.ok) {
        throw await this.toError(downloadResponse, 'Downloading the backup');
      }

      let backupData: any;
      try {
        backupData = JSON.parse(await downloadResponse.text());
      } catch {
        throw new Error('The backup file in Google Drive is damaged and cannot be read');
      }

      return {
        success: true,
        data: backupData,
        message: 'Backup downloaded successfully',
      };
    } catch (error) {
      console.error('Error downloading backup:', error);
      return {
        success: false,
        message: `Download failed: ${this.describe(error)}`,
      };
    }
  }

  /**
   * Get backup file info from Google Drive
   */
  static async getBackupInfo(
    accessToken: string
  ): Promise<{ exists: boolean; modifiedTime?: string; size?: string }> {
    try {
      const folderId = await this.getAppFolderId(accessToken);

      const files = await this.listBackupFiles(accessToken, folderId);

      if (files.length === 0) {
        return { exists: false };
      }

      const file = files[0];
      return {
        exists: true,
        modifiedTime: file.modifiedTime,
        size: file.size,
      };
    } catch (error) {
      console.error('Error getting backup info:', error);
      return { exists: false };
    }
  }

  /**
   * Delete backup file from Google Drive
   */
  static async deleteBackup(accessToken: string): Promise<{ success: boolean; message: string }> {
    try {
      const folderId = await this.getAppFolderId(accessToken);

      // Search for backup file (newest first)
      const files = await this.listBackupFiles(accessToken, folderId);

      if (files.length === 0) {
        return {
          success: false,
          message: 'No backup found to delete',
        };
      }

      const fileId = files[0].id;

      // Delete file
      const deleteUrl = `${DRIVE_API_BASE}/files/${fileId}`;
      
      const deleteResponse = await fetch(deleteUrl, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      if (!deleteResponse.ok) {
        throw await this.toError(deleteResponse, 'Deleting the backup');
      }

      return {
        success: true,
        message: 'Backup deleted successfully',
      };
    } catch (error) {
      console.error('Error deleting backup:', error);
      return {
        success: false,
        message: `Delete failed: ${this.describe(error)}`,
      };
    }
  }
}

