package io.github.en906.photoframe;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Hosts the photo frame web app. The page and its files ship inside the APK and are served from an https
 * address, so nothing is downloaded and every browser feature that needs a secure page keeps working.
 * Photos come in through the system picker, or from other apps (share sheet, 編輯, the camera hand-off);
 * finished pictures go to the gallery or the share sheet through the small PFAndroid bridge.
 */
public class MainActivity extends Activity {
    static final String TAG = "PhotoFrame";
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/www/index.html";
    static final String INCOMING = "/incoming/";
    static final int PICK = 41;
    static final int ASK_NOTIFY = 42;

    WebView web;
    ValueCallback<Uri[]> pending;

    /** A photo handed over by another app, served to the page at /incoming/<token>. */
    static final class Incoming {
        final Uri uri;
        final String name, type;
        final long time;

        Incoming(Uri uri, String name, String type, long time) {
            this.uri = uri;
            this.name = name;
            this.type = type;
            this.time = time;
        }
    }

    final Object inLock = new Object();
    final Map<String, Incoming> served = new LinkedHashMap<String, Incoming>() {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Incoming> e) {
            return size() > 200;
        }
    };
    /** Photos the page has not picked up yet; the page asks once it is ready (PFAndroid.incoming). */
    final List<JSONObject> forPage = new ArrayList<>();
    boolean pageListening;
    int inSeq;

    /** What this phone is called, as JSON {brand, name, code}. Worked out by the thread, then remembered. */
    volatile String phone;
    Thread naming;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        clearStaged();
        namePhone();
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "PFAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String path = u.getPath();
                if (path != null && path.startsWith(INCOMING)) return incomingFile(path.substring(INCOMING.length()));
                return asset(path);
            }

            @Override
            public void onPageStarted(WebView v, String url, Bitmap icon) {
                synchronized (inLock) {
                    pageListening = false;
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (ActivityNotFoundException e) {
                    Log.w(TAG, "no app for " + u);
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (pending != null) pending.onReceiveValue(null);
                pending = cb;
                Intent i = pickIntent(p);
                try {
                    startActivityForResult(i, PICK);
                } catch (ActivityNotFoundException e) {
                    try {
                        startActivityForResult(p.createIntent(), PICK);
                    } catch (ActivityNotFoundException e2) {
                        pending = null;
                        cb.onReceiveValue(null);
                        return false;
                    }
                }
                return true;
            }
        });
        if (state != null) web.restoreState(state);
        if (web.getUrl() == null) web.loadUrl(START);
        // A restored activity already handed its photos to the page before it was put away.
        if (state == null) takeIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent in) {
        super.onNewIntent(in);
        setIntent(in);
        takeIntent(in);
    }

    @Override
    protected void onResume() {
        super.onResume();
        askToNotify();
    }

    /**
     * The camera patch has sent a photo, but this app may not show notifications yet: ask once, so the next
     * photo can be opened from a notification. Nothing is asked for if the camera patch is never used.
     */
    void askToNotify() {
        if (Build.VERSION.SDK_INT < 33) return;
        SharedPreferences p = BridgeReceiver.prefs(this);
        if (!p.getBoolean("seen", false) || p.getBoolean("asked", false)) return;
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        p.edit().putBoolean("asked", true).apply();
        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, ASK_NOTIFY);
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
        if (req == ASK_NOTIFY && res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    BridgeReceiver.notifyPhotos(getApplicationContext());
                }
            }, "pf-notify").start();
        }
    }

    /** Finds out what this phone is called: once per app and system version, as reading every property takes a moment. */
    void namePhone() {
        final SharedPreferences p = getSharedPreferences("phone", MODE_PRIVATE);
        final String stamp = appVersion() + " " + Build.FINGERPRINT;
        if (stamp.equals(p.getString("stamp", null))) phone = p.getString("json", null);
        if (phone != null) return;
        naming = new Thread(new Runnable() {
            @Override
            public void run() {
                String model = DeviceName.tidy(Build.MODEL), name = "";
                DeviceName.Entry listed = null;
                try {
                    listed = listed(Build.MODEL, Build.DEVICE);
                    name = propertyName();
                    if (listed != null && (name.isEmpty() || !DeviceName.latin(name))) name = DeviceName.saysMore(model, listed.name) ? model : listed.name;
                    if (name.isEmpty()) name = settingsName();
                } catch (RuntimeException e) {
                    Log.w(TAG, "phone name", e);
                }
                String brand = DeviceName.brand(Build.BRAND, Build.MANUFACTURER, listed == null ? null : listed.brand);
                phone = json(brand, name.isEmpty() ? model : name, Build.MODEL);
                p.edit().putString("stamp", stamp).putString("json", phone).apply();
            }
        }, "pf-phone");
        naming.start();
    }

    long appVersion() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode();
        } catch (PackageManager.NameNotFoundException e) {
            return 0;
        }
    }

    static String json(String brand, String name, String code) {
        try {
            return new JSONObject().put("brand", brand).put("name", name).put("code", code).toString();
        } catch (JSONException e) {
            return "";
        }
    }

    /** The name the maker left in the system properties. An app sees only the properties it may read. */
    static String propertyName() {
        Process ps = null;
        try {
            ps = new ProcessBuilder("/system/bin/getprop").redirectErrorStream(true).start();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(ps.getInputStream(), "UTF-8"))) {
                return DeviceName.fromProperties(r, Build.MODEL);
            }
        } catch (IOException e) {
            Log.w(TAG, "getprop", e);
            return "";
        } finally {
            if (ps != null) ps.destroy();
        }
    }

    /** The name in the phone's own settings: the market name until the owner changes it, perhaps to a person's name. */
    String settingsName() {
        String s = DeviceName.tidy(Settings.Global.getString(getContentResolver(), "device_name"));
        return DeviceName.isName(s, Build.MODEL) && DeviceName.unchanged(s, Build.BRAND, Build.MANUFACTURER) ? s : "";
    }

    /** A model code in the list of certified devices packed into the app, or null. */
    DeviceName.Entry listed(String model, String device) {
        String file = String.format(Locale.ROOT, "devices/%02x.txt", DeviceName.bucket(model));
        try (BufferedReader r = new BufferedReader(new InputStreamReader(getAssets().open(file), "UTF-8"))) {
            return DeviceName.fromList(r, model, device);
        } catch (IOException e) {
            Log.w(TAG, "device list", e);
            return null;
        }
    }

    /** Photos from the share sheet, 編輯 in a gallery, or the camera hand-off notification. */
    void takeIntent(Intent in) {
        if (in == null || in.getAction() == null) return;
        // Reopened from 最近使用的應用程式: those photos were handed over already.
        if ((in.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String act = in.getAction();
        boolean fromCamera = BridgeReceiver.ACTION_OPEN_PHOTOS.equals(act);
        final ArrayList<Uri> uris = new ArrayList<>();
        ClipData clip = in.getClipData();
        if (Intent.ACTION_SEND.equals(act)) {
            Uri u = in.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(act)) {
            ArrayList<Uri> list = in.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        } else if (Intent.ACTION_EDIT.equals(act) || fromCamera) {
            // The notification lists every waiting photo in its clip, oldest first.
            if (in.getData() != null && !(fromCamera && clip != null)) uris.add(in.getData());
        } else {
            return;
        }
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri u = clip.getItemAt(i).getUri();
                if (u != null && !uris.contains(u)) uris.add(u);
            }
        }
        if (fromCamera) BridgeReceiver.clear(this, true);
        // Only content:// addresses: a file:// one could point into this app's own storage.
        for (int i = uris.size() - 1; i >= 0; i--) {
            if (!ContentResolver.SCHEME_CONTENT.equals(uris.get(i).getScheme())) uris.remove(i);
        }
        if (uris.isEmpty()) return;
        final String hinted = in.getType();
        new Thread(new Runnable() {
            @Override
            public void run() {
                final JSONArray items = new JSONArray();
                for (Uri u : uris) {
                    JSONObject o = describe(u, hinted);
                    if (o != null) items.put(o);
                    if (items.length() >= 30) break; // the editor takes 30 photos at a time
                }
                if (items.length() == 0) return;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        deliver(items);
                    }
                });
            }
        }, "pf-incoming").start();
    }

    /** Name and type of one incoming photo, registered under a fresh token; null if it is not a picture. */
    JSONObject describe(Uri u, String hinted) {
        String name = null, type = null;
        long time = 0;
        ContentResolver cr = getContentResolver();
        try {
            type = cr.getType(u);
        } catch (RuntimeException e) {
            Log.w(TAG, "type of " + u, e);
        }
        try (Cursor c = cr.query(u, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (n >= 0 && !c.isNull(n)) name = c.getString(n);
                int t = c.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
                if (t >= 0 && !c.isNull(t)) time = c.getLong(t) * 1000L;
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "details of " + u, e);
        }
        if (type == null && hinted != null && hinted.startsWith("image/") && !"image/*".equals(hinted)) type = hinted;
        if (type == null) type = "image/jpeg";
        if (!type.startsWith("image/")) return null;
        if (name == null || name.isEmpty()) name = u.getLastPathSegment();
        try {
            JSONObject o = new JSONObject();
            String token;
            synchronized (inLock) {
                token = "p" + (++inSeq) + "-" + Long.toString(System.currentTimeMillis(), 36);
                served.put(token, new Incoming(u, name, type, time));
            }
            o.put("url", "https://" + HOST + INCOMING + token);
            o.put("name", name == null ? "" : name);
            o.put("type", type);
            if (time > 0) o.put("time", time);
            return o;
        } catch (JSONException e) {
            return null;
        }
    }

    /** Straight to the page if it is listening, otherwise kept until it asks. */
    void deliver(JSONArray items) {
        boolean push;
        synchronized (inLock) {
            push = pageListening;
            if (!push) for (int i = 0; i < items.length(); i++) forPage.add(items.optJSONObject(i));
        }
        if (push && web != null) {
            String js = items.toString().replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
            web.evaluateJavascript("window.__pfIncoming && window.__pfIncoming(" + js + ")", null);
        }
    }

    WebResourceResponse incomingFile(String token) {
        Incoming it;
        synchronized (inLock) {
            it = served.get(token);
        }
        if (it == null) return notFound();
        try {
            InputStream in = getContentResolver().openInputStream(it.uri);
            if (in == null) return notFound();
            WebResourceResponse r = new WebResourceResponse(it.type, null, in);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-store");
            h.put("Access-Control-Allow-Origin", "https://" + HOST);
            r.setResponseHeaders(h);
            return r;
        } catch (IOException | RuntimeException e) {
            Log.w(TAG, "incoming " + it.uri, e);
            return notFound();
        }
    }

    /** Photos: the system photo picker (multi-select). Logos and other files: the regular file chooser. */
    Intent pickIntent(WebChromeClient.FileChooserParams p) {
        boolean photosOnly = true;
        String[] types = p.getAcceptTypes();
        if (types != null) {
            for (String t : types) {
                if (t != null && t.length() > 0 && !"image/*".equals(t.trim())) photosOnly = false;
            }
        }
        boolean multi = p.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
        if (photosOnly && Build.VERSION.SDK_INT >= 33) {
            // No resolveActivity() check: package visibility can hide the picker from it. If it is missing,
            // onShowFileChooser falls back to the regular chooser.
            Intent i = new Intent(MediaStore.ACTION_PICK_IMAGES);
            i.setType("image/*");
            if (multi) i.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, Math.max(2, Math.min(50, MediaStore.getPickImagesMaxLimit())));
            return i;
        }
        Intent i = p.createIntent();
        if (multi) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        return i;
    }

    @Override
    protected void onActivityResult(int req, int code, Intent data) {
        if (req != PICK) {
            super.onActivityResult(req, code, data);
            return;
        }
        ValueCallback<Uri[]> cb = pending;
        pending = null;
        if (cb == null) return;
        Uri[] out = null;
        if (code == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null && clip.getItemCount() > 0) {
                out = new Uri[clip.getItemCount()];
                for (int i = 0; i < out.length; i++) out[i] = clip.getItemAt(i).getUri();
            } else if (data.getData() != null) {
                out = new Uri[]{data.getData()};
            }
        }
        cb.onReceiveValue(out);
    }

    WebResourceResponse asset(String path) {
        if (path == null || path.contains("..")) return notFound();
        String p = path.startsWith("/") ? path.substring(1) : path;
        if (p.isEmpty() || p.endsWith("/")) p = p + "index.html";
        try {
            InputStream in = getAssets().open(p, AssetManager.ACCESS_STREAMING);
            String mime = mime(p);
            String enc = mime.startsWith("text/") || mime.endsWith("javascript") || mime.endsWith("json") ? "utf-8" : null;
            WebResourceResponse r = new WebResourceResponse(mime, enc, in);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-cache");
            h.put("Access-Control-Allow-Origin", "https://" + HOST);
            r.setResponseHeaders(h);
            return r;
        } catch (IOException e) {
            return notFound();
        }
    }

    static WebResourceResponse notFound() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", null);
        r.setStatusCodeAndReasonPhrase(404, "Not Found");
        return r;
    }

    static String mime(String p) {
        String q = p.toLowerCase();
        if (q.endsWith(".html")) return "text/html";
        if (q.endsWith(".js")) return "text/javascript";
        if (q.endsWith(".css")) return "text/css";
        if (q.endsWith(".json") || q.endsWith(".webmanifest")) return "application/json";
        if (q.endsWith(".woff2")) return "font/woff2";
        if (q.endsWith(".png")) return "image/png";
        if (q.endsWith(".jpg") || q.endsWith(".jpeg")) return "image/jpeg";
        if (q.endsWith(".svg")) return "image/svg+xml";
        if (q.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.__pfBack && window.__pfBack()) ? 1 : 0", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String handled) {
                if (!"1".equals(handled)) MainActivity.super.onBackPressed();
            }
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        if (pending != null) {
            pending.onReceiveValue(null);
            pending = null;
        }
        if (web != null) {
            web.removeJavascriptInterface("PFAndroid");
            web.destroy();
        }
        super.onDestroy();
    }

    File stageDir() {
        return new File(getCacheDir(), "share");
    }

    void clearStaged() {
        File d = stageDir();
        File[] kids = d.listFiles();
        if (kids == null) return;
        for (File k : kids) deleteTree(k);
    }

    static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        if (!f.delete()) Log.w(TAG, "could not delete " + f);
    }

    static String safeName(String name, String mime) {
        String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_").trim();
        if (n.isEmpty()) n = "photo-frame";
        if (n.length() > 120) n = n.substring(n.length() - 120);
        String ext = "image/png".equals(mime) ? ".png" : ".jpg";
        if (!n.toLowerCase().endsWith(".jpg") && !n.toLowerCase().endsWith(".jpeg") && !n.toLowerCase().endsWith(".png")) n = n + ext;
        return n;
    }

    /** Finished pictures arrive in base64 chunks into a temp file, then go to the gallery or to sharing. */
    class Bridge {
        final Map<String, String[]> jobs = new HashMap<>();
        int seq = 0;

        /** The page is ready: photos handed over before now, as [{url, name, type, time}]. Later ones are pushed. */
        @JavascriptInterface
        public String incoming() {
            JSONArray a = new JSONArray();
            synchronized (inLock) {
                for (JSONObject o : forPage) a.put(o);
                forPage.clear();
                pageListening = true;
            }
            return a.toString();
        }

        /** What this phone is called: {brand, name, code}. */
        @JavascriptInterface
        public String device() {
            Thread t = naming;
            if (phone == null && t != null) {
                try {
                    t.join(3000);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
            String s = phone;
            return s != null ? s : json(DeviceName.brand(Build.BRAND, Build.MANUFACTURER, null), DeviceName.tidy(Build.MODEL), Build.MODEL);
        }

        /** The same for the phone that took a photo, from the maker and model code in its EXIF; "" if unknown. */
        @JavascriptInterface
        public String phoneName(String make, String model) {
            if (make == null || model == null || model.trim().isEmpty() || model.length() > 80) return "";
            DeviceName.Entry e = listed(model, null);
            return DeviceName.fits(e, make, model) ? json(e.brand, e.name, model) : "";
        }

        @JavascriptInterface
        public String begin(String name, String mime) {
            synchronized (jobs) {
                String id = "j" + (++seq) + "-" + System.currentTimeMillis();
                String m = "image/png".equals(mime) ? "image/png" : "image/jpeg";
                File tmp = new File(getCacheDir(), id + ".part");
                if (tmp.exists() && !tmp.delete()) return "";
                jobs.put(id, new String[]{safeName(name, m), m, tmp.getAbsolutePath()});
                return id;
            }
        }

        @JavascriptInterface
        public boolean append(String id, String b64) {
            String[] j;
            synchronized (jobs) {
                j = jobs.get(id);
            }
            if (j == null) return false;
            try (FileOutputStream os = new FileOutputStream(j[2], true)) {
                os.write(Base64.decode(b64, Base64.DEFAULT));
                return true;
            } catch (IOException | IllegalArgumentException e) {
                Log.e(TAG, "append", e);
                return false;
            }
        }

        /** action "save": into Pictures/參數邊框 in the gallery. action "stage": kept for share(). */
        @JavascriptInterface
        public String commit(String id, String action) {
            String[] j;
            synchronized (jobs) {
                j = jobs.remove(id);
            }
            if (j == null) return "error:no job";
            File tmp = new File(j[2]);
            try {
                if ("stage".equals(action)) {
                    File dir = new File(stageDir(), id);
                    if (!dir.isDirectory() && !dir.mkdirs()) return "error:stage dir";
                    File dst = new File(dir, j[0]);
                    if (!tmp.renameTo(dst)) return "error:stage move";
                    return "ok:" + id + "/" + j[0];
                }
                return "ok:" + saveToGallery(tmp, j[0], j[1]);
            } catch (Exception e) {
                Log.e(TAG, "commit", e);
                return "error:" + e.getMessage();
            } finally {
                if (tmp.exists() && !tmp.delete()) Log.w(TAG, "temp left: " + tmp);
            }
        }

        @JavascriptInterface
        public String share(String ids) {
            final ArrayList<Uri> uris = new ArrayList<>();
            for (String id : ids.split(",")) {
                if (id.isEmpty() || id.contains("..") || id.contains("/")) continue;
                File dir = new File(stageDir(), id);
                File[] kids = dir.listFiles();
                if (kids == null || kids.length == 0) continue;
                uris.add(new Uri.Builder().scheme(ContentResolver.SCHEME_CONTENT).authority(ShareProvider.AUTHORITY)
                        .appendPath(id).appendPath(kids[0].getName()).build());
            }
            if (uris.isEmpty()) return "error:nothing to share";
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent send;
                    if (uris.size() == 1) {
                        send = new Intent(Intent.ACTION_SEND);
                        send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
                    } else {
                        send = new Intent(Intent.ACTION_SEND_MULTIPLE);
                        send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
                    }
                    send.setType("image/*");
                    ClipData clip = ClipData.newRawUri("", uris.get(0));
                    for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
                    send.setClipData(clip);
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    try {
                        startActivity(Intent.createChooser(send, "分享"));
                    } catch (ActivityNotFoundException e) {
                        Log.w(TAG, "no share target");
                    }
                }
            });
            return "ok";
        }
    }

    String saveToGallery(File src, String name, String mime) throws IOException {
        ContentResolver cr = getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/參數邊框");
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri coll = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        Uri uri = cr.insert(coll, v);
        if (uri == null) throw new IOException("insert failed");
        boolean ok = false;
        try (InputStream in = new FileInputStream(src); OutputStream os = cr.openOutputStream(uri)) {
            if (os == null) throw new IOException("no output stream");
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
            ok = true;
        } finally {
            if (ok) {
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                cr.update(uri, done, null, null);
            } else {
                cr.delete(uri, null, null);
            }
        }
        return uri.toString();
    }
}
