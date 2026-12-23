# Serves the page and prints what it reports. /new/ and /old/ are two versions of the site with a small reporter added.
import http.server, sys, time, os
ROOT = os.path.dirname(os.path.abspath(__file__)); T = time.time()
REPORT = '''<script>(function(){var t0=performance.now();function log(s){fetch('/log',{method:'POST',body:NAME+' '+((performance.now()-t0)/1000).toFixed(1)+' '+s}).catch(function(){})}window.__log=log;
addEventListener('error',function(e){log('ERROR '+e.message+' @'+e.lineno)});addEventListener('unhandledrejection',function(e){log('REJECT '+(e.reason&&e.reason.message))});
['error','warn'].forEach(function(k){var f=console[k];console[k]=function(){log(k+' '+[].slice.call(arguments).map(function(a){return a&&a.stack?a.message+' '+a.stack.split('\\\\n').slice(0,3).join(' < '):String(a)}).join(' ').slice(0,400));f.apply(console,arguments)}});
log('page loads');var last='';setInterval(function(){var c=document.querySelector('#preview'),s='no preview';if(c&&c.width>1){var t=document.createElement('canvas');t.width=t.height=8;try{var g=t.getContext('2d',{willReadFrequently:true});g.drawImage(c,0,0,8,8);var d=g.getImageData(0,0,8,8).data,a=0,b=0;for(var i=0;i<256;i+=4){a+=d[i+3];b+=d[i]+d[i+1]+d[i+2]}s='preview alpha '+Math.round(a/64)+' light '+Math.round(b/192)}catch(e){s='preview throws '+e.message}}
s+=', thumbs '+document.querySelectorAll('#strip .thumb').length;if(s!==last){last=s;log(s)}},400);})();</script>'''
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(self, *a): pass
    def do_POST(self):
        b = self.rfile.read(int(self.headers.get('content-length', 0))).decode('utf-8', 'replace'); print('PAGE %6.1f %s' % (time.time() - T, b), flush=True); self.send_response(204); self.end_headers()
    def do_GET(self):
        p = self.path.split('?')[0]
        if p in ('/new/', '/old/'):
            s = open(ROOT + p + 'index.html', encoding='utf-8').read(); i = s.index('<head>') + 6; s = s[:i] + REPORT.replace('NAME', "'" + self.path.strip('/').replace('/?', ' ') + "'") + s[i:]; b = s.encode()
            self.send_response(200); self.send_header('content-type', 'text/html; charset=utf-8'); self.send_header('content-length', str(len(b))); self.end_headers(); self.wfile.write(b); return
        super().do_GET()
print('serving', flush=True); http.server.ThreadingHTTPServer(('127.0.0.1', 8765), H).serve_forever()
