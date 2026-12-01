package com.yespiz.application;

import android.net.Uri;
import android.content.Intent;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.IOException;
import java.util.Collections;

public class MainActivity extends BridgeActivity {
    @Override
    protected void load() {
        super.load();
        if (bridge.getServerUrl() != null) return;

        Uri local = Uri.parse(bridge.getAppUrl());
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                String path = url.getPath();
                if ("GET".equals(request.getMethod()) && local.getScheme().equals(url.getScheme())
                    && local.getAuthority().equals(url.getAuthority()) && path != null
                    && path.matches("/[A-Za-z0-9_/-]+") && !path.contains("//")) {
                    String route = path.endsWith("/") ? path.substring(0, path.length() - 1) : path;
                    try {
                        return new WebResourceResponse("text/html", "UTF-8", getAssets().open("public" + route + ".html"));
                    } catch (IOException missing) {
                        try {
                            return new WebResourceResponse("text/html", "UTF-8", 404, "Not Found",
                                Collections.emptyMap(), getAssets().open("public/404.html"));
                        } catch (IOException ignored) {
                            return super.shouldInterceptRequest(view, request);
                        }
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        openPaymentReturn(intent);
    }

    private void openPaymentReturn(Intent intent) {
        if (bridge == null || bridge.getServerUrl() == null || intent == null) return;
        Uri link = intent.getData();
        if (link == null || !getPackageName().equals(link.getScheme())
            || !"payment".equals(link.getHost()) || !"/return".equals(link.getPath())) return;
        String reference = link.getQueryParameter("reference");
        if (reference == null || !reference.matches("(?i)FIT[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")) return;
        String outcome = link.getQueryParameter("outcome");
        Uri server = Uri.parse(bridge.getAppUrl());
        if (!"https".equals(server.getScheme())) return;
        Uri.Builder destination = server.buildUpon().clearQuery().fragment(null);
        if ("return".equals(outcome)) {
            destination.path("/orders/" + reference).appendQueryParameter("payment", "return");
        } else if ("cancelled".equals(outcome)) {
            destination.path("/payment").appendQueryParameter("resume", reference).appendQueryParameter("payment", "cancelled");
        } else {
            return;
        }
        bridge.getWebView().loadUrl(destination.build().toString());
    }
}
