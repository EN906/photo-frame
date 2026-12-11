package io.github.en906.photoframe;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.res.AssetManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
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

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;

/**
 * Hosts the photo frame web app. The page and its files ship inside the APK and are served from an https
 * address, so nothing is downloaded and every browser feature that needs a secure page keeps working.
 * Photos come in through the system picker; finished pictures go to the gallery or the share sheet
 * through the small PFAndroid bridge.
 */
public class MainActivity extends Activity {
    static final String TAG = "PhotoFrame";
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/www/index.html";
    static final int PICK = 41;

    WebView web;
    ValueCallback<Uri[]> pending;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        clearStaged();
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
                return asset(u.getPath());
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
