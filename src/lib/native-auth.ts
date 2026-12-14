/**
 * Sign-in return trip for the packaged Android app.
 *
 * Why this exists: a provider page (accounts.google.com, github.com) cannot
 * finish a sign-in inside an Android WebView. Google refuses its OAuth pages in
 * a WebView user agent, and even when a page loads the WebView has no way back
 * to the app's own origin — the person saw the provider page and then a blank
 * white screen. So the app never runs the provider flow itself:
 *
 *   1. the tap opens `https://thearchiveapp.vercel.app/auth/native?provider=…`
 *      in the phone's own browser (a normal, trusted browser tab);
 *   2. that page runs the same Firebase redirect the website already uses, so
 *      the provider flow is untouched and still works in a browser;
 *   3. it hands the fresh Firebase ID token back with the app's own link,
 *      `thearchive://auth?t=…`;
 *   4. Android delivers that link to the app, which stores the token, goes to
 *      `/auth/native-return` and swaps it for the Archive session.
 *
 * The token is a short-lived Firebase ID token (one hour). The link never
 * carries a password or a long-lived session, and Convex still verifies the
 * token's signature and audience before it mints anything.
 */

/** Scheme + host the app registers in its Android manifest. */
export const NATIVE_AUTH_LINK = "thearchive://auth";
/** The browser page that runs the provider flow for the app. */
export const NATIVE_RELAY_URL = "https://thearchiveapp.vercel.app/auth/native";
/** The in-app page that swaps the relayed token for a session. */
export const NATIVE_RETURN_PATH = "/auth/native-return";
/** Session key that carries the relayed token from the link to the page. */
const TOKEN_KEY = "archive.native.oauth.token";

interface NativeUrlBridge {
  openExternal?(url: string): void;
}

declare global {
  interface Window {
    archiveNative?: NativeUrlBridge;
  }
}

/** True only in the packaged Android app, never in a browser tab. */
export function isNativeAndroidApp(): boolean {
  try {
    const bridge = window.Capacitor;
    if (!bridge || typeof bridge.getPlatform !== "function") return false;
    if (bridge.isNativePlatform && bridge.isNativePlatform() !== true) return false;
    return bridge.getPlatform() === "android";
  } catch {
    return false;
  }
}

/**
 * Open a URL in the phone's browser.
 *
 * The native bridge method is tried first because it always reaches
 * `Intent.ACTION_VIEW`; `_system` is Capacitor's own way of doing the same, and
 * the last resort keeps a plain browser working.
 */
export function openExternal(url: string): void {
  try {
    const bridge = window.archiveNative;
    if (bridge && typeof bridge.openExternal === "function") {
      bridge.openExternal(url);
      return;
    }
  } catch {
    /* bridge not injected — fall through */
  }
  try {
    const opened = window.open(url, "_system");
    if (!opened) window.location.assign(url);
  } catch {
    window.location.assign(url);
  }
}

/**
 * Leave the app for the provider flow.
 *
 * Never awaited: the browser takes over and this page is suspended. The link
 * carries the provider so the relay page knows which button was pressed.
 */
export function startNativeOAuth(provider: "google" | "github"): void {
  openExternal(`${NATIVE_RELAY_URL}?provider=${provider}&from=app`);
}

/** Read the token the link delivered, without consuming it. */
export function readNativeAuthToken(): string | null {
  try {
    const token = sessionStorage.getItem(TOKEN_KEY);
    return token && token.length > 20 ? token : null;
  } catch {
    return null;
  }
}

/** Read and clear the token — an exchange must never run twice. */
export function takeNativeAuthToken(): string | null {
  const token = readNativeAuthToken();
  clearNativeAuthToken();
  return token;
}

export function clearNativeAuthToken(): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode: nothing to clear */
  }
}

/** Only in-app paths are accepted, so a link can never load a foreign page. */
function safeRoute(target: string | null): string {
  if (!target) return "/dashboard";
  const path = target.startsWith("/") ? target : `/${target}`;
  if (path.startsWith("//")) return "/dashboard";
  return path;
}

/**
 * Handle one `thearchive://` link.
 *
 * Returns true when the link belonged to the app and was handled, so the
 * caller can skip its generic path handling.
 */
export function handleNativeDeepLink(rawUrl: string): boolean {
  if (!rawUrl || !rawUrl.startsWith("thearchive://")) return false;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }

  const host = url.hostname || url.pathname.replace(/^\/+/, "");

  if (host === "auth") {
    const token = url.searchParams.get("t");
    if (token) {
      try {
        sessionStorage.setItem(TOKEN_KEY, token);
      } catch {
        /* private mode: the page below reports the failure */
      }
    }
    // Replace, so Back from the signed-in app does not re-enter the exchange.
    window.location.replace(NATIVE_RETURN_PATH);
    return true;
  }

  if (host === "open") {
    const target = safeRoute(url.searchParams.get("path"));
    // In-app navigation without a reload: the router owns the URL.
    window.history.pushState({}, "", target);
    window.dispatchEvent(new PopStateEvent("popstate"));
    return true;
  }

  return false;
}
