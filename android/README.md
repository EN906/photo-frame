# 參數邊框 — Android app (APK)

The Android app wraps the web app in this repo (`index.html`, `vendor/`, `fonts/`, `icons/`, `licenses/`) in a
WebView. Features are the same as on the website, 數位放大修復 included; the build only changes how pictures are
saved and shared, by exact-match patches in `build_android.py`. If the web app changes in a way a patch no
longer matches, the build stops instead of producing a broken app.

Download: https://github.com/EN906/photo-frame/raw/main/download/photo-frame-android.apk (the built APK is committed at `download/photo-frame-android.apk`).

## What differs from the website
- 存到相簿 writes to `Pictures/參數邊框` through MediaStore; 分享 opens the Android share sheet. Both go through
  the `PFAndroid` bridge (`begin`, `append` base64 chunks, `commit`, `share`). No permissions are needed for these.
- Photos come in from other apps too: the share sheet (`SEND`, `SEND_MULTIPLE`, `image/*`) and galleries' 編輯
  (`EDIT`). `MainActivity` serves each one to the page at `/incoming/<token>` (content:// only) and the page adds
  it with `addIncoming()`: the ones that arrive before the page is ready are taken with `PFAndroid.incoming()`, later
  ones are pushed to `window.__pfIncoming`.
- Camera hand-off: `BridgeReceiver` takes `io.github.en906.photoframe.action.NEW_PHOTO` broadcasts from a patched
  camera app, which grants read access to that one MediaStore photo first. Waiting photos (up to 30) get one
  notification that opens them all. `POST_NOTIFICATIONS` is declared but asked for only after the first such
  photo arrives, so the app asks for nothing unless the hand-off is used.
- The app knows what the phone is called. `PFAndroid.device()` returns `{brand, name, code}`, and the page uses it for
  the sample photo and for photos whose EXIF model is this phone's code; the card 這支手機 in 照片 shows it and takes
  corrections. The name comes from the first of these that has one: a market name in the system properties (any key
  ending in `marketname`, `market.name`, `marketing_name` or `mkt_name`), the public list of certified devices packed
  into the APK, the device name in the phone's settings if it still starts with the brand, and `Build.MODEL`.
  `PFAndroid.phoneName(make, model)` looks up photos from other phones in the same list. Nothing goes online.
- The back key closes the tap-to-pick mode or the result sheet first.
- No offline cache or install manifest: every file is inside the APK, served from
  `https://appassets.androidplatform.net/www/`.

## Layout
- `app/AndroidManifest.xml`, `app/res/`, `app/src/.../MainActivity.java` (WebView, asset server, photo picker,
  incoming photos, bridge), `DeviceName.java` (what a phone is called; no Android classes, so it can be tested on a
  computer), `ShareProvider.java` (read-only share URIs), `BridgeReceiver.java` (camera hand-off and its notification).
- `build_android.py`: page patches, the device list as 128 small files in `assets/devices`, then aapt2 compile/link,
  javac, dx and `apkpack.py`.
- `apkpack.py`: zip with 4-byte aligned stored entries, signed with APK Signature Scheme v2.
- `tests/run_android.py`: checks the built page in Chromium with a stand-in bridge and an Android user agent.
- `tests/DeviceNameTest.java`: checks `DeviceName.java` and the packed list with a plain JDK.

## Toolchain (no Android SDK download; put these in `tools/`, which is not committed)
- `aapt2`: `brut.apktool/apktool-lib/src/main/resources/prebuilt/linux/aapt2` from iBotPeaches/Apktool.
- `android.jar` (API 35): `android-35/android.jar` from Sable/android-platforms.
- `dx.jar`: compile `dx/src` of aosp-mirror/platform_dalvik, tag `android-11.0.0_r48`, with `javac --release 8`.
- `devices.md` and `devices-LICENSE.txt`: `README.md` and `LICENSE` of androidtrackers/certified-android-devices, a copy
  of the public list of certified devices that is updated daily. Fetch it again for each release to know new phones.
- JDK 17 or later; Python with `cryptography` (signing), and `apksigtool` or `androguard` to check the result.

## Build
    PF_ANDROID_KEYS=/path/to/keys python3 android/build_android.py --version-code 7 --version-name 1.4.1
    cp android/out/photo-frame-android-1.4.1.apk download/photo-frame-android.apk   # the download link points here
    # tests
    python3 android/build_android.py --web-only --version-code 0 --version-name test && python3 android/tests/run_android.py
    javac -d /tmp/dn android/app/src/io/github/en906/photoframe/DeviceName.java android/tests/DeviceNameTest.java
    java -cp /tmp/dn io.github.en906.photoframe.DeviceNameTest android/out/assets/devices   # after a full build

Raise `--version-code` by one for every release.

The key folder holds `key.pem` (PKCS#8, unencrypted) and `cert.der`, exported from the owner's backup
`photo-frame-signing-key-2026.p12`. Sign every version with the same key, or Android will not install the
update over the installed app. Keys are never committed.

minSdk 29, targetSdk 34, package `io.github.en906.photoframe`.
Signing certificate SHA-256: `45:C4:B6:6F:17:6F:7F:BD:54:04:90:BF:1C:C2:91:65:E7:4C:0C:F4:9F:5C:87:A6:B7:29:DF:E3:0E:CA:00:93`.

## Versions
- 1.4.1 (code 7): the style names, texts, privacy policy and licence pages the website has now, and its fixes.
- 1.4 (code 6): finds out the phone's brand and model by itself, for the sample photo and the photos it took, and names
  the codes of other phones too; everything the website gained since 1.3. Test build, never on the download link.
- 1.3 (code 5): photos can come in from other apps (share sheet, 編輯) and from the camera hand-off, with a
  notification for the hand-off; the website's installed app gets the same share target.
- 1.2.1 (code 4): 一鍵修復 measures zoom softness on the most detailed parts of the photo instead of
  only the middle, so zoom shots with a plain middle are caught and night shots are left alone.
- 1.2 (code 3): 數位放大修復 replaces the old repair card: new AI repair for photos taken with digital zoom,
  plus the detail, shake and glare repairs it had; the same card is now on the website too. New signing key,
  so 1.0 and 1.1 must be uninstalled first. Android wording for location and saving.
- 1.1 (code 2), 1.0 (code 1): first sideload builds, signed with the old key.
