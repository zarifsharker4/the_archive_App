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
    // Deliberately no `url` and no `allowNavigation`: every app route is served
    // from the packaged `dist/` on this origin, so routing, refresh and deep
    // links all stay inside the WebView. Outside addresses (the Google/GitHub
    // sign-in page, the APK download, GitHub) go to the phone's browser through
    // `archiveNative.openExternal` and the link policy in `lib/native-app.ts`.
  },
  plugins: {
    // ── Capgo Live Updates (Capacitor Updater) ──────────────────────────
    // Web/UI bundles published to the `production` channel are checked on
    // every cold start (`onLaunch`), downloaded and swapped in while the
    // splash screen is still up — so an update pushed to main is already
    // active the next time the user opens the app, with no store release.
    // Instant-apply modes require `autoSplashscreen` + `@capacitor/splash-screen`
    // configured with `launchAutoHide: false` below: the plugin hides the
    // splash itself once the current bundle is verified (`notifyAppReady` in
    // `src/main.tsx`) or the update finishes, and falls back to a background
    // apply for every check after the first. Native code still needs a store
    // build — only the web layer ships OTA.
    CapacitorUpdater: {
      autoUpdate: "onLaunch",
      autoSplashscreen: true,
      defaultChannel: "production",
    },
    // Held until Capgo releases it (see `autoSplashscreen` above). The 10s
    // default timeout still dismisses the splash if an update check hangs,
    // so an offline device never sticks on the splash screen.
    SplashScreen: {
      launchAutoHide: false,
    },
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
