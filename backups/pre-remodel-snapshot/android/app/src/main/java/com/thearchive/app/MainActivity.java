package com.thearchive.app;

import android.os.Bundle;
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
 */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) {
            return;
        }

        WebSettings settings = webView.getSettings();
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setJavaScriptEnabled(true);
    }
}
