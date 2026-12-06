import React, { createContext, useState, useEffect, useContext, ReactNode } from 'react';
import { GoogleSignin, User } from '@react-native-google-signin/google-signin';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';

const GOOGLE_USER_KEY = 'google_user';
// Older versions kept an access token here. Tokens are no longer stored: an access
// token only lasts about an hour, so a fresh one is asked for before every Drive call.
const LEGACY_GOOGLE_TOKENS_KEY = 'google_tokens';

/** The signed-in person's profile (name, email...). Never holds tokens. */
export type GoogleUser = User['user'];

interface GoogleAuthContextType {
  user: GoogleUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  /** Resolves true when signed in, false when the user backed out. Throws on a real error. */
  signIn: () => Promise<boolean>;
  /** Always signs out on this phone. Never throws. */
  signOut: () => Promise<void>;
  /**
   * Gives a fresh access token for one Google Drive operation, or null when one
   * cannot be had (no internet, or the Google session has ended). Call it right
   * before each Drive operation; do not keep the token.
   */
  refreshAccessToken: () => Promise<string | null>;
}

const GoogleAuthContext = createContext<GoogleAuthContextType | undefined>(undefined);

export function GoogleAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<GoogleUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    configureGoogleSignIn();
    loadSavedUser();
  }, []);

  const configureGoogleSignIn = () => {
    try {
      const webClientId = 
        process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || 
        Constants.expoConfig?.extra?.googleWebClientId;

      const androidClientId = 
        process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID ||
        Constants.expoConfig?.extra?.googleAndroidClientId;

      const iosClientId =
        process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ||
        Constants.expoConfig?.extra?.googleIosClientId;

      console.log('Configuring Google Sign-In...');
      console.log('Web Client ID:', webClientId ? 'Present' : 'Missing');

      GoogleSignin.configure({
        webClientId: webClientId,
        // Note: androidClientId is configured via app.config.js plugin, not here
        iosClientId: iosClientId,
        scopes: [
          'https://www.googleapis.com/auth/drive.file',
          'https://www.googleapis.com/auth/userinfo.profile',
          'https://www.googleapis.com/auth/userinfo.email',
        ],
        offlineAccess: true,
        forceCodeForRefreshToken: true,
      });
    } catch (error) {
      console.error('Error configuring Google Sign-In:', error);
    }
  };

  /** Forgets the account on this phone (screen state and storage). Never throws. */
  const clearLocalUser = async () => {
    setUser(null);
    try {
      await AsyncStorage.multiRemove([GOOGLE_USER_KEY, LEGACY_GOOGLE_TOKENS_KEY]);
    } catch (error) {
      console.error('Error clearing saved Google user:', error);
    }
  };

  const loadSavedUser = async () => {
    try {
      const userJson = await AsyncStorage.getItem(GOOGLE_USER_KEY);
      const savedUser = userJson ? JSON.parse(userJson) : null;

      // Stay signed in across restarts whatever the age of the last token:
      // a fresh token is fetched when a Drive operation needs one.
      if (savedUser && typeof savedUser === 'object' && typeof savedUser.email === 'string') {
        let hasGoogleSession = true;
        try {
          hasGoogleSession = GoogleSignin.hasPreviousSignIn();
        } catch (error) {
          // Could not ask; keep the saved account, a Drive operation will find out.
        }
        if (hasGoogleSession) {
          setUser(savedUser);
        } else {
          // The profile was saved but Google no longer has a session on this phone.
          await clearLocalUser();
        }
      }

      // Drop the access token older versions left in storage.
      AsyncStorage.removeItem(LEGACY_GOOGLE_TOKENS_KEY).catch(() => {});
    } catch (error) {
      console.error('Error loading saved user:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const signIn = async (): Promise<boolean> => {
    try {
      setIsLoading(true);

      // Check Play Services (Android only)
      await GoogleSignin.hasPlayServices();

      // Sign in
      const response = await GoogleSignin.signIn();

      if (!response || response.type !== 'success') {
        // The user closed the Google screen without choosing an account.
        return false;
      }

      const googleUser: GoogleUser = response.data.user;
      setUser(googleUser);

      try {
        await AsyncStorage.setItem(GOOGLE_USER_KEY, JSON.stringify(googleUser));
      } catch (error) {
        // Signed in for now; the app will ask again after a restart.
        console.error('Error saving Google user:', error);
      }

      return true;
    } catch (error) {
      console.error('Google Sign-In error:', error);
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const signOut = async () => {
    try {
      await GoogleSignin.signOut();
    } catch (error) {
      // Still sign out on this phone, or the screen would keep showing the account.
      console.error('Google Sign-Out error:', error);
    }
    await clearLocalUser();
  };

  const refreshAccessToken = async (): Promise<string | null> => {
    try {
      // After an app restart Google may need a silent sign-in before it gives tokens.
      if (!GoogleSignin.getCurrentUser()) {
        const silent = await GoogleSignin.signInSilently();
        if (silent.type !== 'success') {
          // The Google session is really gone: show the app as signed out.
          await clearLocalUser();
          return null;
        }
      }

      let tokens = await GoogleSignin.getTokens();

      // Android can hand back a cached token. Drop it and ask again so the one
      // used for the Drive call is new. (Does nothing on iOS, which refreshes itself.)
      try {
        await GoogleSignin.clearCachedAccessToken(tokens.accessToken);
        tokens = await GoogleSignin.getTokens();
      } catch (error) {
        // Keep the first token; Drive answers 401 if it is no longer valid.
      }

      return tokens.accessToken || null;
    } catch (error) {
      // No internet, or Google refused. Do not sign the user out for this.
      console.error('Token refresh error:', error instanceof Error ? error.message : 'unknown error');
      return null;
    }
  };

  const isAuthenticated = !!user;

  return (
    <GoogleAuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated,
        signIn,
        signOut,
        refreshAccessToken,
      }}
    >
      {children}
    </GoogleAuthContext.Provider>
  );
}

export function useGoogleAuth() {
  const context = useContext(GoogleAuthContext);
  if (context === undefined) {
    throw new Error('useGoogleAuth must be used within a GoogleAuthProvider');
  }
  return context;
}

