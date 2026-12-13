package io.github.en906.photoframe;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Log;
import android.util.Size;

import org.json.JSONArray;
import org.json.JSONException;

import java.util.ArrayList;
import java.util.List;

/**
 * Receives each new photo from the camera patch: the patched camera grants this app read access to
 * that one photo and sends its MediaStore address here. The photos wait in a short list and one
 * notification offers to open them in the editor. Nothing else on the phone is read.
 */
public class BridgeReceiver extends BroadcastReceiver {
    static final String TAG = "PhotoFrame";
    static final String ACTION_NEW_PHOTO = "io.github.en906.photoframe.action.NEW_PHOTO";
    static final String ACTION_DISMISSED = "io.github.en906.photoframe.action.PHOTOS_DISMISSED";
    static final String ACTION_OPEN_PHOTOS = "io.github.en906.photoframe.action.OPEN_PHOTOS";
    static final String PREFS = "camera_handoff";
    static final String CHANNEL = "camera_photos";
    static final int NOTE_ID = 7;
    static final int MAX = 30; // the editor takes 30 photos at a time

    @Override
    public void onReceive(Context c, Intent in) {
        if (in == null) return;
        if (ACTION_DISMISSED.equals(in.getAction())) {
            clear(c, false);
            return;
        }
        if (!ACTION_NEW_PHOTO.equals(in.getAction())) return;
        Uri u = in.getData();
        // Only MediaStore photos the sender has let this app read.
        if (u == null || !ContentResolver.SCHEME_CONTENT.equals(u.getScheme()) || !MediaStore.AUTHORITY.equals(u.getAuthority())) return;
        if (!readable(c, u)) return;
        final PendingResult pr = goAsync();
        final Context app = c.getApplicationContext();
        final Uri photo = u;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    add(app, photo);
                    notifyPhotos(app);
                } catch (Throwable t) {
                    Log.w(TAG, "camera hand-off", t);
                } finally {
                    pr.finish();
                }
            }
        }, "pf-handoff").start();
    }

    static boolean readable(Context c, Uri u) {
        try (Cursor cur = c.getContentResolver().query(u, new String[]{MediaStore.MediaColumns._ID}, null, null, null)) {
            return cur != null && cur.moveToFirst();
        } catch (RuntimeException e) {
            return false;
        }
    }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** Photos waiting to be opened, oldest first. */
    static List<Uri> waiting(Context c) {
        List<Uri> out = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(prefs(c).getString("waiting", "[]"));
            for (int i = 0; i < a.length(); i++) out.add(Uri.parse(a.getString(i)));
        } catch (JSONException e) {
            Log.w(TAG, "waiting list", e);
        }
        return out;
    }

    static synchronized void add(Context c, Uri u) {
        List<Uri> list = waiting(c);
        list.remove(u);
        list.add(u);
        while (list.size() > MAX) list.remove(0);
        JSONArray a = new JSONArray();
        for (Uri x : list) a.put(x.toString());
        prefs(c).edit().putString("waiting", a.toString()).putBoolean("seen", true).apply();
    }

    /** After the photos were opened (or the notification was swiped away). */
    static synchronized void clear(Context c, boolean cancelNote) {
        prefs(c).edit().putString("waiting", "[]").apply();
        if (cancelNote) {
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            if (nm != null) nm.cancel(NOTE_ID);
        }
    }

    static boolean canNotify(Context c) {
        if (Build.VERSION.SDK_INT >= 33
                && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        return nm != null && nm.areNotificationsEnabled();
    }

    /** The build makes no R class, so the icon is looked up by name. */
    static int statusIcon(Context c) {
        int id = c.getResources().getIdentifier("ic_stat_frame", "drawable", c.getPackageName());
        return id != 0 ? id : android.R.drawable.ic_menu_gallery;
    }

    static void notifyPhotos(Context c) {
        List<Uri> list = waiting(c);
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || list.isEmpty() || !canNotify(c)) return;
        if (nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "相機新照片", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("用改過的相機拍完照片時，提醒你可以加參數邊框");
            ch.setSound(null, null);
            ch.enableVibration(false);
            nm.createNotificationChannel(ch);
        }
        Uri latest = list.get(list.size() - 1);
        Intent open = new Intent(c, MainActivity.class).setAction(ACTION_OPEN_PHOTOS).setData(latest);
        ClipData clip = ClipData.newRawUri("", list.get(0));
        for (int i = 1; i < list.size(); i++) clip.addItem(new ClipData.Item(list.get(i)));
        open.setClipData(clip);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent tap = PendingIntent.getActivity(c, 1, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent gone = new Intent(c, BridgeReceiver.class).setAction(ACTION_DISMISSED);
        PendingIntent swipe = PendingIntent.getBroadcast(c, 2, gone, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        int n = list.size();
        Notification.Builder b = new Notification.Builder(c, CHANNEL)
                .setSmallIcon(statusIcon(c))
                .setContentTitle(n == 1 ? "新照片可以加參數邊框" : "有 " + n + " 張新照片可以加參數邊框")
                .setContentText(n == 1 ? "點一下用參數邊框開啟" : "點一下把這 " + n + " 張一起開啟")
                .setContentIntent(tap)
                .setDeleteIntent(swipe)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setNumber(n)
                .setCategory(Notification.CATEGORY_RECOMMENDATION);
        try {
            Bitmap thumb = c.getContentResolver().loadThumbnail(latest, new Size(720, 720), null);
            b.setLargeIcon(thumb).setStyle(new Notification.BigPictureStyle().bigPicture(thumb).bigLargeIcon((Bitmap) null));
        } catch (Exception | OutOfMemoryError e) {
            Log.w(TAG, "thumbnail", e);
        }
        try {
            nm.notify(NOTE_ID, b.build());
        } catch (SecurityException e) {
            Log.w(TAG, "notify", e);
        }
    }
}
