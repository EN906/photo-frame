"""Build the Android app (APK) of the photo frame from the web app in this repo.

    python3 android/build_android.py --version-code 3 --version-name 1.2 [--web-only]

The page is the repo's index.html with a few Android-only changes applied by exact-match patches (each must
match exactly once, so a change in the web app makes the build stop instead of silently doing the wrong
thing): saving and sharing go through the PFAndroid bridge, the back key closes sheets first, photos handed
over by other apps are taken from the bridge, and the offline cache and install manifest are left out because
everything ships inside the APK. Every feature, including 數位放大修復, is the same as on the website.
The public list of certified devices goes in as well, so the app can tell what a model code is called.

Tools (not committed; see README.md): tools/aapt2, tools/android.jar, tools/dx.jar, tools/devices.md and
tools/devices-LICENSE.txt, or set PF_ANDROID_TOOLS.
Signing key (never committed): keys/key.pem and keys/cert.der, or set PF_ANDROID_KEYS.
"""
import argparse
import os
import pathlib
import re
import shutil
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent
APP = HERE / 'app'
OUT = HERE / 'out'
TOOLS = pathlib.Path(os.environ.get('PF_ANDROID_TOOLS', HERE / 'tools'))
KEYS = pathlib.Path(os.environ.get('PF_ANDROID_KEYS', HERE / 'keys'))
AAPT2, ANDROID_JAR, DX_JAR = TOOLS / 'aapt2', TOOLS / 'android.jar', TOOLS / 'dx.jar'
DEVICES, DEVICES_LICENSE = TOOLS / 'devices.md', TOOLS / 'devices-LICENSE.txt'
KEY, CERT = KEYS / 'key.pem', KEYS / 'cert.der'
BUCKETS = 128  # as in DeviceName.java
WEB_DIRS = ('vendor', 'fonts', 'icons', 'licenses')
WEB_PAGES = ('privacy.html', 'licenses.html')


def rep(s, old, new, count=1):
    n = s.count(old)
    assert n == count, f'expected {count} match(es), found {n}: {old[:80]!r}'
    return s.replace(old, new)


def rep_region(s, start, end, new):
    assert s.count(start) == 1, f'region start not unique: {start[:80]!r}'
    i = s.index(start)
    j = s.index(end, i)
    return s[:i] + new + s[j:]


SHEET = r'''  var BRIDGE = window.PFAndroid || null;
  function refreshSheetButtons() {
    var save = $('#resSave'), all = $('#resSaveAll'), share = $('#resShare');
    var r = results[resIdx];
    save.hidden = false;
    all.hidden = results.length < 2;
    share.hidden = !BRIDGE;
    save.disabled = !r || saving;
    all.disabled = !results.length || exporting || saving;
    share.disabled = !r || saving;
    save.textContent = BRIDGE ? (r && r.saved ? '再存一次' : '存到相簿') : '下載這張';
    all.textContent = BRIDGE ? '全部存到相簿（' + results.length + ' 張）' : '全部下載';
    $('#resHint').textContent = BRIDGE
      ? '存到相簿會放在「Pictures/參數邊框」，相簿 App 也看得到；「分享」可以直接傳到 LINE、IG 或其他 App。'
      : '這個瀏覽器不能直接存到相簿，按「下載」存檔。';
    $$('#resStrip button').forEach(function (b, j) { b.classList.toggle('saved', !!(results[j] && results[j].saved)); });
  }
  var saving = false;
  function blobToB64(blob) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { var s = String(fr.result); res(s.slice(s.indexOf(',') + 1)); };
      fr.onerror = function () { rej(fr.error || new Error('read')); };
      fr.readAsDataURL(blob);
    });
  }
  // Hand one finished picture to the app in 512 KB pieces. action: 'save' (gallery) or 'stage' (for sharing).
  function bridgeSend(r, action) {
    return blobToB64(r.blob).then(function (b64) {
      var id = BRIDGE.begin(r.name, r.blob.type || 'image/jpeg');
      if (!id) throw new Error('begin');
      for (var i = 0; i < b64.length; i += 524288) if (!BRIDGE.append(id, b64.slice(i, i + 524288))) throw new Error('append');
      var res = String(BRIDGE.commit(id, action));
      if (res.indexOf('ok') !== 0) throw new Error(res);
      return id;
    });
  }
  function bridgeRun(list, action) {
    saving = true; refreshSheetButtons();
    var done = [], chain = Promise.resolve();
    list.forEach(function (r) { chain = chain.then(function () { return bridgeSend(r, action).then(function (id) { done.push(id); if (action === 'save') r.saved = true; }); }); });
    return chain.then(function () { saving = false; refreshSheetButtons(); return done; }, function (e) { saving = false; refreshSheetButtons(); throw e; });
  }
  function downloadResult(r) {
    var a = document.createElement('a');
    a.href = r.url; a.download = r.name;
    document.body.appendChild(a); a.click(); a.remove();
  }
'''

WIRE = r'''    $('#resSave').addEventListener('click', function () {
      var r = results[resIdx];
      if (!r) return;
      if (!BRIDGE) { downloadResult(r); r.saved = true; refreshSheetButtons(); return; }
      bridgeRun([r], 'save').then(function () { toast('已存到相簿'); }, function (e) { console.error(e); toast('存到相簿沒有成功，可以再按一次'); });
    });
    $('#resSaveAll').addEventListener('click', function () {
      if (!results.length) return;
      if (!BRIDGE) { results.forEach(function (r) { downloadResult(r); r.saved = true; }); refreshSheetButtons(); return; }
      var list = results.slice();
      bridgeRun(list, 'save').then(function () { toast('已把 ' + list.length + ' 張存到相簿'); }, function (e) { console.error(e); toast('有照片沒存成功，可以點縮圖一張一張存'); });
    });
    $('#resShare').addEventListener('click', function () {
      var r = results[resIdx];
      if (!r || !BRIDGE) return;
      bridgeRun([r], 'stage').then(function (ids) {
        var res = String(BRIDGE.share(ids.join(',')));
        if (res.indexOf('ok') !== 0) throw new Error(res);
      }).catch(function (e) { console.error(e); toast('分享沒有成功，可以先存到相簿再從相簿分享'); });
    });
'''

BACK = r'''  // Android back key: close the tap-to-pick mode or the result sheet first; otherwise let the app go back.
  window.__pfBack = function () {
    if (wbPick) { setWbPick(null); return true; }
    if (!$('#docSheet').hidden) { closeDoc(); return true; }
    if (sheetOpen) { closeSheet(); return true; }
    return false;
  };
  // Photos handed over by other apps (share sheet, 編輯, the camera hand-off): the app serves them at
  // /incoming/… and pushes later ones here; the ones that came before the page was ready are asked for below.
  window.__pfIncoming = function (list) { addIncoming(list); };
  init();
  if (BRIDGE && BRIDGE.incoming) {
    try { addIncoming(JSON.parse(String(BRIDGE.incoming() || '[]'))); } catch (e) { console.warn('incoming photos', e); }
  }
})();'''


def build_page():
    h = (REPO / 'index.html').read_text(encoding='utf-8')
    # pieces of the standalone website the app does not use: everything is inside the APK already
    h = rep(h, '<link rel="manifest" href="manifest.webmanifest">\n', '')
    h = rep(h, '''<script>
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
}
</script>
''', '')
    # saving and sharing through the app
    h = rep(h, '<button class="btn" id="resSaveAll" type="button" hidden>全部存到相簿</button></div>',
               '<button class="btn" id="resSaveAll" type="button" hidden>全部存到相簿</button><button class="btn" id="resShare" type="button" hidden>分享</button></div>')
    h = rep_region(h, '  var CAN_SHARE = (function () {', '  function exportList(list) {', SHEET)
    h = rep_region(h, "    $('#resSave').addEventListener('click', function () {", "    window.addEventListener('resize', requestRender);", WIRE)
    h = rep(h, '  function initDownloads() { /* standalone build: saving goes through the share sheet */ }',
               '  function initDownloads() { /* Android app: saving goes through the PFAndroid bridge */ }')
    h = rep(h, '  init();\n})();', BACK)
    assert 'serviceWorker' not in h and 'navigator.share' not in h and 'CAN_SHARE' not in h
    return h


def bucket(code):
    """Java's String.hashCode() of the code, folded like DeviceName.bucket()."""
    n = 0
    for unit in memoryview(code.encode('utf-16-le')).cast('H'):
        n = (31 * n + unit) & 0xffffffff
    return (n & 0x7fffffff) % BUCKETS


def device_files(table):
    """The table | brand | name | device | code | as {file name: text}: only codes that have another name, the
    shortest name first, one line per code and device: code TAB device TAB brand TAB name."""
    names = {}
    for line in table.splitlines():
        cells = [re.sub(r'\s+', ' ', c).strip() for c in line[1:-1].split('|')] if line.startswith('|') else []
        if len(cells) != 4 or cells[0] in ('Retail Branding', '---'):
            continue
        brand, name, device, code = cells
        name = re.sub(r'[ _]EEA$', '', name).replace('_', ' ').strip()
        code = code.lower()
        if brand and name and code and name.lower() != code:
            names.setdefault(code, []).append((len(name), name, brand, device))
    files = {}
    for code in sorted(names):
        seen = set()
        for _, name, brand, device in sorted(names[code], key=lambda e: e[0]):
            if device not in seen:
                seen.add(device)
                files.setdefault(f'{bucket(code):02x}.txt', []).append('\t'.join((code, device, brand, name)))
    assert sum(map(len, files.values())) > 20000 and len(files) == BUCKETS, 'device list looks wrong'
    return {name: '\n'.join(lines) + '\n' for name, lines in files.items()}


def run(cmd, **kw):
    r = subprocess.run([str(c) for c in cmd], capture_output=True, text=True, **kw)
    out = '\n'.join(l for l in (r.stdout + r.stderr).splitlines() if '_OPTIONS' not in l)
    if r.returncode != 0:
        print(out)
        raise SystemExit(f'failed: {cmd[0]}')
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--version-code', type=int, required=True)
    ap.add_argument('--version-name', required=True)
    ap.add_argument('--web-only', action='store_true', help='only write out/assets/www (for testing in a browser)')
    a = ap.parse_args()
    if OUT.exists():
        shutil.rmtree(OUT)
    www = OUT / 'assets/www'
    www.mkdir(parents=True)
    (www / 'index.html').write_text(build_page(), encoding='utf-8')
    for d in WEB_DIRS:
        shutil.copytree(REPO / d, www / d, ignore=shutil.ignore_patterns('og-image.png'))  # link preview: website only
    for f in WEB_PAGES:
        shutil.copy(REPO / f, www / f)
    if a.web_only:
        print('web build in', www)
        return
    for t in (AAPT2, ANDROID_JAR, DX_JAR, DEVICES, DEVICES_LICENSE, KEY, CERT):
        if not t.exists():
            raise SystemExit(f'missing {t} (see android/README.md)')
    (OUT / 'assets/devices').mkdir()
    for name, text in device_files(DEVICES.read_text(encoding='utf-8')).items():
        (OUT / 'assets/devices' / name).write_text(text, encoding='utf-8')
    shutil.copy(DEVICES_LICENSE, www / 'licenses/certified-android-devices-MIT.txt')
    # resources and manifest
    run([AAPT2, 'compile', '--dir', APP / 'res', '-o', OUT / 'res.zip'])
    run([AAPT2, 'link', '-o', OUT / 'base.apk', '-I', ANDROID_JAR, '--manifest', APP / 'AndroidManifest.xml',
         '--min-sdk-version', '29', '--target-sdk-version', '34',
         '--version-code', str(a.version_code), '--version-name', a.version_name,
         '-A', OUT / 'assets', OUT / 'res.zip'])
    # code
    cls = OUT / 'classes'
    cls.mkdir()
    srcs = sorted(str(p) for p in (APP / 'src').rglob('*.java'))
    run(['javac', '-nowarn', '-encoding', 'UTF-8', '--release', '8', '-classpath', ANDROID_JAR, '-d', cls] + srcs)
    run(['java', '-cp', DX_JAR, 'com.android.dx.command.Main', '--dex', '--min-sdk-version=26', '--output=' + str(OUT / 'classes.dex'), cls])
    # pack, align, sign
    apk = OUT / f'photo-frame-android-{a.version_name}.apk'
    print(run([sys.executable, HERE / 'apkpack.py', OUT / 'base.apk', apk, KEY, CERT, 'classes.dex=' + str(OUT / 'classes.dex')]))
    print('APK:', apk, apk.stat().st_size, 'bytes')


if __name__ == '__main__':
    main()
