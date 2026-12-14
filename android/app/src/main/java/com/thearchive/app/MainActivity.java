package com.thearchive.app;

import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

/**
 * Native shell configuration for the packaged web bundle.
 *
 * The Theme & Background Music player creates its <audio> element once and
 * keeps it across every SPA route, but Android's WebView still blocks playback
 * that is not tied to the exact gesture that created the element (and blocks
 * the automatic resume after an interruption). The player is only ever started
 * from a real tap, so lifting the per-load gesture requirement is safe here and
 * is what lets a downloaded vault track keep playing in the background.
 *
 * DOM storage / database storage are explicitly enabled so IndexedDB — where
 * downloaded tracks live — survives process restarts and is never treated as a
 * transient cache by the WebView.
 *
 * Two additions fix the "white screen" reports:
 *
 *   - the WebView paints black before the first frame, so a cold start never
 *     flashes white, and the packaged bundle paints the boot line at once;
 *   - `archiveNative.openExternal` hands a URL to the phone's own browser. That
 *     is where the Google/GitHub sign-in runs (a provider page cannot finish
 *     inside a WebView) and where the APK download is saved. The download
 *     listener uses the same route, so a tapped `.apk` is never opened by the
 *     WebView.
 */
public class MainActivity extends BridgeActivity {

    /** Hands a URL to the phone's browser. */
    private class NativeBridge {
        @JavascriptInterface
        public void openExternal(final String url) {
            if (url == null || url.isEmpty()) {
                return;
            }
            MainActivity.this.runOnUiThread(() -> openInBrowser(url));
        }
    }

    private void openInBrowser(String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception ignored) {
            // No browser installed: leaving the WebView on its own page is
            // better than a crash.
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) {
            return;
        }

        webView.setBackgroundColor(Color.BLACK);

        WebSettings settings = webView.getSettings();
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setJavaScriptEnabled(true);
        // The bundle is local; a wide viewport keeps the app's own responsive
        // breakpoints in charge instead of the WebView's default zoom.
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);

        webView.addJavascriptInterface(new NativeBridge(), "archiveNative");

        // A download (the APK) is a file for the phone, never a page for the
        // WebView: the WebView cannot save files and used to show a blank view.
        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) ->
                openInBrowser(url));
    }
}
