package com.zinarix.studio.tablet;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Zinarix Studio on this tablet, on its own (no computer): the same page as the iPad app
 * (assets/web, copied from plataformas/ipad/Web), with the bridge it needs. It is the twin of
 * LocalViewController.swift: the API keys (encrypted with the Android Keystore), a small store
 * for the chats, the project folder and the network.
 *
 * The page is the app's own code and loads nothing from outside (its CSP forbids it), but it
 * shows what the AI answers, so the bridge still gives it little: it never gets a key back, a
 * key is only sent to the host it was saved for, and files stay inside the project folder.
 *
 * On a wide screen the page uses the layout of Zinarix on the computer (activity bar, chats,
 * explorer and editor, chat, status bar). Its "computers" button opens {@link MainActivity},
 * the remote panel of a computer.
 */
public class LocalActivity extends Activity {
    static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String HOME = ORIGIN + "/web/index.html";
    private static final int REQ_OPTIONS = 1;
    private static final String POLICY = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private final ExecutorService net = Executors.newCachedThreadPool();
    private final Map<String, HttpURLConnection> streams = new ConcurrentHashMap<>();
    private WebView web;
    /** The URL of the page, read on the UI thread (the bridge answers only to our own page). */
    private volatile String pageUrl = "";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.rgb(0x13, 0x14, 0x17));
        getWindow().setNavigationBarColor(Color.rgb(0x13, 0x14, 0x17));
        makeWeb();
    }

    @SuppressWarnings("deprecation")
    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void makeWeb() {
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(0x13, 0x14, 0x17));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Bridge(), "ZxAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return serve(req.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (isOwn(u)) return false;
                // A link in an answer: the browser. The app itself never leaves its own page.
                external(u);
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                pageUrl = url == null ? "" : url;
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                stopStreams();
                if (web == view) {
                    ((android.view.ViewGroup) view.getParent()).removeView(view);
                    view.destroy();
                    web = null;
                    recreate();
                }
                return true;
            }
        });
        // The padding goes on a frame around the page (a WebView ignores its own padding).
        android.widget.FrameLayout frame = new android.widget.FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(0x13, 0x14, 0x17));
        frame.addView(web);
        frame.setOnApplyWindowInsetsListener((v, insets) -> {
            // Room for the status bar and the keyboard (the page fits itself to the rest).
            int top;
            int bottom;
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                top = insets.getInsets(WindowInsets.Type.statusBars()).top;
                bottom = Math.max(insets.getInsets(WindowInsets.Type.ime()).bottom, insets.getInsets(WindowInsets.Type.navigationBars()).bottom);
            } else {
                top = insets.getSystemWindowInsetTop();
                bottom = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(insets.getSystemWindowInsetLeft(), top, insets.getSystemWindowInsetRight(), bottom);
            return insets;
        });
        setContentView(frame);
        pageUrl = HOME;
        web.loadUrl(HOME);
    }

    private static boolean isOwn(Uri u) {
        return u != null && "https".equals(u.getScheme()) && "appassets.androidplatform.net".equals(u.getHost());
    }

    /** The files of assets/web as https://appassets.androidplatform.net/web/…; nothing else loads. */
    private WebResourceResponse serve(Uri u) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("Content-Security-Policy", POLICY);
        headers.put("X-Content-Type-Options", "nosniff");
        String path = u.getPath() == null ? "" : u.getPath();
        if (!isOwn(u) || !path.startsWith("/web/") || path.contains("..")) {
            return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", headers, new ByteArrayInputStream(new byte[0]));
        }
        String file = path.substring(1);
        String ext = file.substring(file.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String type;
        switch (ext) {
            case "html": type = "text/html"; break;
            case "js": type = "text/javascript"; break;
            case "css": type = "text/css"; break;
            case "png": type = "image/png"; break;
            case "svg": type = "image/svg+xml"; break;
            case "json": type = "application/json"; break;
            default: type = "application/octet-stream";
        }
        try {
            InputStream in = getAssets().open(file);
            return new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, 200, "OK", headers, in);
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, new ByteArrayInputStream(new byte[0]));
        }
    }

    private void external(Uri u) {
        if (u == null) return;
        String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("https") && !scheme.equals("http") && !scheme.equals("mailto")) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException ignored) {
        }
    }

    // ---- Bridge (the same requests as LocalViewController.swift) ----

    private final class Bridge {
        @JavascriptInterface
        public void post(String id, String json) {
            // Only the app's own page (the CSP forbids frames and other origins).
            if (!pageUrl.startsWith(ORIGIN + "/web/")) {
                reply(id, false, JSONObject.quote("denied"));
                return;
            }
            JSONObject body;
            try {
                body = new JSONObject(json);
            } catch (JSONException e) {
                reply(id, false, JSONObject.quote("Bad request."));
                return;
            }
            String op = body.optString("op");
            if (op.equals("http")) {
                try {
                    startRequest(body);
                    reply(id, true, "null");
                } catch (Fail f) {
                    reply(id, false, JSONObject.quote(f.getMessage()));
                }
                return;
            }
            work.execute(() -> {
                try {
                    reply(id, true, run(op, body));
                } catch (Fail f) {
                    reply(id, false, JSONObject.quote(f.getMessage()));
                } catch (Exception e) {
                    reply(id, false, JSONObject.quote(String.valueOf(e.getMessage())));
                }
            });
        }
    }

    /** The answer of a request, as a JSON literal. */
    private String run(String op, JSONObject body) throws Exception {
        switch (op) {
            case "keys.list": {
                JSONObject out = new JSONObject();
                for (Map.Entry<String, String> e : LocalData.Keys.list(this).entrySet()) out.put(e.getKey(), e.getValue());
                return out.toString();
            }
            case "keys.set":
                if (body.optString("key").isEmpty() || body.optString("host").isEmpty()) throw new Fail("The key is empty.");
                LocalData.Keys.set(this, body.optString("id"), body.optString("key"), body.optString("host"));
                return "null";
            case "keys.del":
                LocalData.Keys.delete(this, body.optString("id"));
                return "null";
            case "store.get": {
                String v = LocalData.Store.get(this, body.optString("name"));
                return v == null ? "null" : JSONObject.quote(v);
            }
            case "store.set":
                LocalData.Store.set(this, body.optString("name"), body.optString("value"));
                return "null";
            case "store.del":
                LocalData.Store.delete(this, body.optString("name"));
                return "null";
            case "fs.list": {
                JSONArray out = new JSONArray();
                for (LocalData.Entry e : LocalData.Project.list(this, body.optString("path"))) {
                    JSONObject o = new JSONObject();
                    o.put("name", e.name);
                    o.put("dir", e.dir);
                    o.put("size", e.size);
                    out.put(o);
                }
                return out.toString();
            }
            case "fs.read":
                return JSONObject.quote(LocalData.Project.read(this, body.optString("path")));
            case "fs.write":
                LocalData.Project.write(this, body.optString("path"), body.optString("text"));
                return "null";
            case "fs.mkdir":
                LocalData.Project.mkdir(this, body.optString("path"));
                return "null";
            case "fs.remove":
                LocalData.Project.remove(this, body.optString("path"));
                return "null";
            case "http.abort": {
                HttpURLConnection c = streams.remove(body.optString("sid"));
                if (c != null) net.execute(c::disconnect);
                return "null";
            }
            case "ui":
                ui.post(() -> uiAction(body.optString("action"), body.optString("value")));
                return "null";
            default:
                throw new Fail("Unknown request: " + op);
        }
    }

    private void uiAction(String action, String value) {
        switch (action) {
            case "copy": {
                ClipboardManager cm = getSystemService(ClipboardManager.class);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Zinarix", value));
                break;
            }
            case "options":
                startActivityForResult(new Intent(this, Options.class), REQ_OPTIONS);
                break;
            case "window":
                // Another window side by side (split screen / desktop windows of the tablet).
                startActivity(new Intent(this, LocalActivity.class).addFlags(
                        Intent.FLAG_ACTIVITY_NEW_DOCUMENT | Intent.FLAG_ACTIVITY_MULTIPLE_TASK | Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT));
                break;
            case "computers":
                startActivity(new Intent(this, MainActivity.class).setAction(MainActivity.ACTION_COMPUTERS));
                break;
            default:
                break;
        }
    }

    private void reply(String id, boolean ok, String valueJson) {
        String js = "window.__zxReply && window.__zxReply(" + JSONObject.quote(id) + "," + ok + "," + valueJson + ")";
        ui.post(() -> {
            if (web != null) web.evaluateJavascript(js, null);
        });
    }

    /** An event of a network request, to the page: window.__zxEvent(sid, kind, data). */
    private void emit(String sid, String kind, String dataJson) {
        String js = "window.__zxEvent && window.__zxEvent(" + JSONObject.quote(sid) + "," + JSONObject.quote(kind) + "," + dataJson + ")";
        ui.post(() -> {
            if (web != null) web.evaluateJavascript(js, null);
        });
    }

    /**
     * A request to an AI provider, streamed back piece by piece (the answers arrive word by
     * word). {{key}} in a header becomes the saved key of "keyOf", and only when the request
     * goes to the host that key was saved for. No redirects: a key must not follow one.
     */
    private void startRequest(JSONObject body) throws Fail {
        String sid = body.optString("sid");
        URL url;
        try {
            url = new URL(body.optString("url"));
        } catch (IOException e) {
            throw new Fail("That address is not valid.");
        }
        String host = url.getHost() == null ? "" : url.getHost().toLowerCase(Locale.ROOT);
        if (sid.isEmpty() || host.isEmpty() || url.getUserInfo() != null) throw new Fail("That address is not valid.");
        String scheme = url.getProtocol().toLowerCase(Locale.ROOT);
        boolean own = Link.privateIp(host) || host.equals("localhost") || host.endsWith(".local");
        if (!scheme.equals("https") && !(scheme.equals("http") && own)) {
            throw new Fail("Only https addresses are allowed (http only for a server on your own network).");
        }
        String target = url.getPort() == -1 ? host : host + ":" + url.getPort();
        String method = body.optString("method").isEmpty() ? "GET" : body.optString("method").toUpperCase(Locale.ROOT);
        JSONObject headers = body.optJSONObject("headers");
        String keyOf = body.optString("keyOf");
        String text = body.optString("body");
        net.execute(() -> {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) url.openConnection();
                streams.put(sid, c);
                c.setInstanceFollowRedirects(false);
                c.setUseCaches(false);
                c.setConnectTimeout(30_000);
                // Seconds without receiving anything (a model thinking for long before it answers).
                c.setReadTimeout(300_000);
                c.setRequestMethod(method);
                String[] saved = keyOf.isEmpty() ? null : LocalData.Keys.get(this, keyOf);
                if (headers != null) {
                    for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
                        String name = it.next();
                        String value = headers.optString(name);
                        if (value.contains("{{key}}")) {
                            if (saved == null || !saved[1].toLowerCase(Locale.ROOT).equals(target)) continue;
                            c.setRequestProperty(name, value.replace("{{key}}", saved[0]));
                        } else {
                            c.setRequestProperty(name, value);
                        }
                    }
                }
                if (!text.isEmpty()) {
                    c.setDoOutput(true);
                    byte[] data = text.getBytes(StandardCharsets.UTF_8);
                    c.setFixedLengthStreamingMode(data.length);
                    try (OutputStream out = c.getOutputStream()) {
                        out.write(data);
                    }
                }
                int status = c.getResponseCode();
                emit(sid, "head", String.valueOf(status));
                InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                if (in != null) {
                    try (InputStream s = in) {
                        byte[] buf = new byte[16 * 1024];
                        int n;
                        while ((n = s.read(buf)) > 0) {
                            emit(sid, "chunk", JSONObject.quote(Base64.encodeToString(buf, 0, n, Base64.NO_WRAP)));
                        }
                    }
                }
                emit(sid, "end", "0");
            } catch (Exception e) {
                emit(sid, "error", JSONObject.quote(String.valueOf(e.getMessage())));
            } finally {
                streams.remove(sid);
                if (c != null) c.disconnect();
            }
        });
    }

    private void stopStreams() {
        for (HttpURLConnection c : streams.values()) net.execute(c::disconnect);
        streams.clear();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        // The page closes its open sheet first; else the app goes to the background.
        if (web == null) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript("(function(){var d=document.querySelector('dialog[open]');if(d){d.close();return true}return false})()", r -> {
            if (!"true".equals(r)) moveTaskToBack(true);
        });
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        super.onActivityResult(req, result, data);
        if (req != REQ_OPTIONS || result != RESULT_OK || data == null || !data.getBooleanExtra(Options.EXTRA_RESET, false)) return;
        // "Erase everything": the keys and chats are gone (Options); also the computers.
        getSharedPreferences(MainActivity.PREFS, MODE_PRIVATE).edit().clear().apply();
        android.webkit.WebStorage.getInstance().deleteAllData();
        android.webkit.CookieManager.getInstance().removeAllCookies(null);
        stopStreams();
        if (web != null) web.loadUrl(HOME);
    }

    @Override
    protected void onDestroy() {
        stopStreams();
        work.shutdownNow();
        net.shutdownNow();
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    /** An error whose words go to the page as they are. */
    static final class Fail extends Exception {
        Fail(String text) {
            super(text);
        }
    }
}
