"""Checks for the Android build's page (android/out/assets/www) in Chromium, with a stand-in PFAndroid bridge
and an Android WebView user agent.

    python3 android/build_android.py --web-only --version-code 0 --version-name test
    python3 android/tests/run_android.py [--photo ZOOMED.jpg]

Without --photo, a stand-in "digital zoom" photo is made (a sharp test pattern shrunk 3.5× and enlarged back).
Zoom repair runs on the GPU; in headless Chromium that is SwiftShader on the CPU, so it takes a while.
"""
import argparse
import base64
import functools
import http.server
import io
import pathlib
import shutil
import socketserver
import sys
import tempfile
import threading

import numpy as np
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
WWW = ROOT / 'out/assets'
UA = ('Mozilla/5.0 (Linux; Android 15; Phone Build/TEST.1; wv) AppleWebKit/537.36 (KHTML, like Gecko) '
      'Version/4.0 Chrome/142.0.7444.102 Mobile Safari/537.36')
MOCK = r'''
window.__bridgeLog = [];
window.PFAndroid = {
  _jobs: {}, _n: 0,
  begin: function (name, mime) { var id = 'j' + (++this._n); this._jobs[id] = { name: name, mime: mime, parts: [] }; __bridgeLog.push(['begin', name, mime]); return id; },
  append: function (id, b64) { var j = this._jobs[id]; if (!j) return false; j.parts.push(b64); return true; },
  commit: function (id, action) { var j = this._jobs[id]; if (!j) return 'error:no job'; j.action = action; __bridgeLog.push(['commit', id, action, j.parts.length]); window.__lastJob = j; return 'ok:' + id; },
  share: function (ids) { __bridgeLog.push(['share', ids]); return 'ok'; },
  incoming: function () { __bridgeLog.push(['incoming']); return JSON.stringify(window.__incomingSeed || []); }
};
window.__incomingSeed = [{ url: '/www/__incoming-test.jpg', name: 'PXL_20261213_101500000.jpg', type: 'image/jpeg', time: 1797150900000 }];
'''

results = []


def check(name, ok, info=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (('  — ' + str(info)) if info != '' else ''))


class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.bin': 'application/octet-stream'}

    def log_message(self, *a):
        pass


def serve():
    httpd = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(WWW)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f'http://127.0.0.1:{httpd.server_address[1]}/www/index.html'


def stand_in_photo(path):
    rng = np.random.default_rng(7)
    im = Image.new('RGB', (1400, 1050), (182, 190, 198))
    d = ImageDraw.Draw(im)
    for _ in range(90):
        x, y = rng.integers(0, 1400), rng.integers(0, 1050)
        w, h = rng.integers(20, 260), rng.integers(10, 160)
        d.rectangle([x, y, x + w, y + h], fill=tuple(int(v) for v in rng.integers(0, 255, 3)))
    for _ in range(60):
        x, y = rng.integers(0, 1400), rng.integers(0, 1050)
        d.line([x, y, x + rng.integers(-300, 300), y + rng.integers(-300, 300)], fill=tuple(int(v) for v in rng.integers(0, 255, 3)), width=int(rng.integers(1, 6)))
    for i in range(12):
        d.text((60 + i * 100, 980), 'EXIT 42', fill=(20, 20, 20))
    small = im.resize((400, 300), Image.LANCZOS)
    soft = small.resize((1400, 1050), Image.BICUBIC)
    exif = Image.Exif()
    exif[0x010F], exif[0x0110] = 'Camera', 'AB-1234'
    exif.get_ifd(0x8769)[0xA404] = 3.5
    soft.save(path, quality=92, exif=exif)
    return path


def sharpness(im):
    """Steepness of the strongest edges (99th percentile of the gradient). The mean would also count noise,
    which the repair removes, so a cleaner and sharper photo could score lower."""
    a = np.asarray(im.convert('L'), np.float32)
    g = np.hypot(np.diff(a, axis=1)[:-1, :], np.diff(a, axis=0)[:, :-1])
    return float(np.percentile(g, 99))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--photo', help='a photo taken with digital zoom (default: a made-up one)')
    a = ap.parse_args()
    photo = a.photo or stand_in_photo(str(pathlib.Path(tempfile.mkdtemp()) / 'zoomed.jpg'))
    httpd, url = serve()
    errs = []
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = b.new_context(viewport={'width': 412, 'height': 915}, is_mobile=True, has_touch=True, device_scale_factor=2.6, user_agent=UA)
        ctx.add_init_script(MOCK)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        shutil.copy(photo, WWW / 'www/__incoming-test.jpg')  # stands in for a photo shared from another app
        page.goto(url)
        page.wait_for_timeout(1200)

        check('no offline cache or install manifest in the app',
              page.evaluate("() => !document.querySelector('link[rel=manifest]') && !document.documentElement.outerHTML.includes('serviceWorker.register')"))
        real = "document.querySelectorAll('#strip .thumb:not(.add):not([aria-label=\"範例照片\"])').length"
        page.wait_for_function(f"() => {real} >= 1 && document.getElementById('busy').hidden", timeout=60000)
        check('a photo handed over before the page was ready is asked for and added',
              any(e[0] == 'incoming' for e in page.evaluate("() => window.__bridgeLog")) and page.evaluate(f"() => {real}") == 1
              and page.evaluate("() => !document.getElementById('btnSave').hidden"))
        page.evaluate("() => window.__pfIncoming([{ url: '/www/__incoming-test.jpg', name: 'shared-again.jpg', type: 'image/jpeg' }])")
        page.wait_for_function(f"() => {real} === 2 && document.getElementById('busy').hidden", timeout=60000)
        check('a photo pushed later by the app is added too', page.evaluate(f"() => {real}") == 2)
        page.evaluate("() => window.__pfIncoming([{ url: '/www/__missing.jpg', name: 'gone.jpg', type: 'image/jpeg' }])")
        page.wait_for_function("() => /沒收到/.test(document.getElementById('toast').textContent)", timeout=30000)
        check('a photo the app could not serve is reported', True)
        errs[:] = [e for e in errs if 'status of 404' not in e]  # the browser logs that missing file itself
        page.evaluate("() => { document.getElementById('toast').textContent = ''; }")

        page.set_input_files('#fileInput', [photo])
        page.wait_for_function("() => !document.getElementById('btnSave').hidden", timeout=60000)
        page.wait_for_timeout(1500)

        def val(k):
            return page.evaluate(f"() => {{ const e = document.getElementById('fx-{k}'); return e ? +e.value : null; }}")

        page.click('#tab-fix'); page.wait_for_timeout(500)
        titles = page.evaluate("() => [...document.querySelectorAll('#panel-fix section.card h2')].map(h => h.textContent)")
        check('數位放大修復 is the first repair card', titles[1:2] == ['數位放大修復'], titles)
        check('zoom repair available (WebGL 2)', page.evaluate("() => !!window.ZoomSR && ZoomSR.available()"))

        page.evaluate("() => { document.getElementById('toast').textContent = ''; [...document.querySelectorAll('#panel-fix button')].find(b => b.textContent.trim() === '一鍵修復').click(); }")
        page.wait_for_function("() => document.getElementById('toast').textContent.length > 0", timeout=120000)
        msg = page.evaluate("() => document.getElementById('toast').textContent")
        check('一鍵修復 turns on zoom repair', val('zr') == 100 and '放大' in msg, (msg, val('zr'), val('zrk')))
        page.wait_for_function("() => document.getElementById('busy').hidden", timeout=300000)

        def export():
            page.evaluate("() => { window.__bridgeLog.length = 0; window.__lastJob = null; }")
            page.click('#btnSave')
            page.wait_for_function("() => !!document.getElementById('resImg').getAttribute('src')", timeout=600000)
            page.click('#resSave')
            page.wait_for_function("() => window.__lastJob && window.__lastJob.action === 'save'", timeout=60000)
            job = page.evaluate("() => ({ mime: window.__lastJob.mime, b64: window.__lastJob.parts.join('') })")
            return Image.open(io.BytesIO(base64.b64decode(job['b64']))), job

        fixed, job = export()
        orig = Image.open(photo)
        check('save goes through the bridge as JPEG at full size', job['mime'] == 'image/jpeg' and fixed.format == 'JPEG' and fixed.size == orig.size, (fixed.size, orig.size))
        s0, s1 = sharpness(orig), sharpness(fixed)
        check('edges in the saved photo are steeper than in the original', s1 > s0 * 1.25, f'{s0:.1f} -> {s1:.1f}')
        page.evaluate("() => { window.__bridgeLog.length = 0; }")
        page.click('#resShare')
        page.wait_for_function("() => window.__bridgeLog.some(e => e[0] === 'share')", timeout=30000)
        log = page.evaluate("() => window.__bridgeLog")
        check('share stages, then opens the share sheet', any(e[0] == 'commit' and e[2] == 'stage' for e in log), log)
        first, second = page.evaluate("() => window.__pfBack()"), page.evaluate("() => window.__pfBack()")
        check('back closes the sheet first', first is True and second is False and page.evaluate("() => document.getElementById('sheet').hidden"))

        page.click('#tab-out'); page.wait_for_timeout(400)
        out_text = page.evaluate("() => document.getElementById('panel-out').textContent")
        check('Android wording in 輸出, no iPhone picker tip, no APK link inside the app',
              'Android 挑照片時' in out_text and '「選項」' not in out_text and '下載 APK' not in out_text)
        check('no page errors', not errs, errs[:5])
        b.close()
    httpd.shutdown()
    (WWW / 'www/__incoming-test.jpg').unlink(missing_ok=True)
    bad = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(bad)}/{len(results)} passed' + (' — failed: ' + ', '.join(bad) if bad else ''))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
