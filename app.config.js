require('dotenv').config();
const { withGradleProperties } = require('expo/config-plugins');

// Invoices, receipts, products and settings live in AsyncStorage. On Android its
// database stops accepting writes at 6 MB unless this Gradle property raises the
// ceiling. android/ is generated (and gitignored), so the property is set here to
// survive every `expo prebuild`.
const ASYNC_STORAGE_SIZE_MB = '50';
const withAsyncStorageSize = (config) =>
  withGradleProperties(config, (cfg) => {
    cfg.modResults = cfg.modResults.filter(
      (item) => !(item.type === 'property' && item.key === 'AsyncStorage_db_size_in_MB')
    );
    cfg.modResults.push({
      type: 'property',
      key: 'AsyncStorage_db_size_in_MB',
      value: ASYNC_STORAGE_SIZE_MB,
    });
    return cfg;
  });

module.exports = {
  expo: {
    name: "GST Billing App",
    slug: "gst_billing",
    version: "1.1.1",
    orientation: "portrait",
    icon: "./assets/icon.png",
    userInterfaceStyle: "light",
    newArchEnabled: true,
    splash: {
      image: "./assets/splash-icon.png",
      resizeMode: "contain",
      backgroundColor: "#007AFF"
    },
    ios: {
      supportsTablet: true,
      infoPlist: {
        NSPhotoLibraryUsageDescription: "To save invoices to your device"
      },
      bundleIdentifier: "com.gstbilling.app"
    },
    android: {
      package: "com.gstbilling.app",
      versionCode: 3,
      permissions: [
        "READ_EXTERNAL_STORAGE",
        "WRITE_EXTERNAL_STORAGE"
      ],
      adaptiveIcon: {
        foregroundImage: "./assets/adaptive-icon.png",
        backgroundColor: "#ffffff"
      },
      edgeToEdgeEnabled: true,
      backup: {
        enabled: true,
        includeSharedPreferences: true
      },
      googleServicesFile: process.env.GOOGLE_SERVICES_JSON || undefined
    },
    web: {
      favicon: "./assets/favicon.png"
    },
    plugins: [
      withAsyncStorageSize,
      "expo-document-picker",
      [
        "@react-native-google-signin/google-signin",
        {
          iosUrlScheme: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || "com.googleusercontent.apps.placeholder"
        }
      ]
    ],
    extra: {
      googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || "",
      googleAndroidClientId: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID || "",
      googleIosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || "",
    }
  }
};

