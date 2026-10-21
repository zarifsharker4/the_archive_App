import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Capacitor shell for the native mobile builds.
 *
 * `webDir: "dist"` is the whole contract: `npx cap sync` copies the Vite build
 * into `android/app/src/main/assets/public/` and `ios/App/App/public/`, so the
 * APK and IPA carry every HTML, JS, CSS, font and icon inside the binary. The
 * WebView never reaches a web server — it boots from the packaged assets,
 * which is what lets the app open with the radio off.
 *
 * Keep these fields in sync with `electron-builder.yml` (appId) and the
 * GitHub Actions workflow (package name / app name on artifacts).
 */
const config: CapacitorConfig = {
  appId: "com.thearchive.app",
  appName: "The Archive",
  webDir: "dist",
  // Oled-black splash while the WebView warms up; matches `theme-color` and
  // the default "OG" theme background.
  backgroundColor: "#000000",
  // Released binaries must not print console output to Logcat / the device
  // console — this is a packaged app, not a debug session.
  loggingBehavior: "production",
  // The app owns its own typography scale, so the WebView's pinch zoom stays
  // off (a stray pinch would desync `--app-font-size` from the layout).
  zoomEnabled: false,
  server: {
    // `https://localhost` as the origin: secure-context APIs (localStorage,
    // IndexedDB, crypto.subtle) all work exactly as they do on the web build.
    androidScheme: "https",
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    // Never ship a debuggable WebView in a release APK.
    webContentsDebuggingEnabled: false,
    loggingBehavior: "production",
  },
  ios: {
    backgroundColor: "#000000",
    zoomEnabled: false,
    contentInset: "automatic",
    loggingBehavior: "production",
  },
};

export default config;
