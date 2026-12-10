import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.dcspace.app",
  appName: "DC Space",
  webDir: "www",
  server: {
    // Load the same production UI used at dcspace-final.vercel.app
    url: "https://dcspace-final.vercel.app",
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    // Android 15+ always draws apps under the status bar; push the page below it.
    adjustMarginsForEdgeToEdge: "auto",
  },
  ios: {
    contentInset: "automatic",
    preferredContentMode: "mobile",
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      backgroundColor: "#448aff",
      showSpinner: false,
    },
    StatusBar: {
      // Without this the page is drawn under the clock and battery icons.
      overlaysWebView: false,
      style: "DARK",
      backgroundColor: "#448aff",
    },
  },
};

export default config;
