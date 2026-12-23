# Serves the page and prints what it reports. /new/ and /old/ are two versions of the site with a small reporter added.
import http.server, sys, time, os
ROOT = os.path.dirname(os.path.abspath(__file__)); T = time.time()
REPORT = '''<script>(function(){var t0=performance.now();function log(s){fetch('/log',{method:'POST',body:NAME+' '+((performance.now()-t0)/1000).toFixed(1)+' '+s}).catch(function(){})}window.__log=log;
addEventListener('error',function(e){log('ERROR '+e.message+' @'+e.lineno)});addEventListener('unhandledrejection',function(e){log('REJECT '+(e.reason&&e.reason.message))});
['error','warn'].forEach(function(k){var f=console[k];console[k]=function(){log(k+' '+[].slice.call(arguments).map(function(a){return a&&a.stack?a.message+' '+a.stack.split('\\\\n').slice(0,3).join(' < '):String(a)}).join(' ').slice(0,400));f.apply(console,arguments)}});
log('page loads');var last='';setInterval(function(){var c=document.querySelector('#preview'),s='no preview';if(c&&c.width>1){var t=document.createElement('canvas');t.width=t.height=8;try{var g=t.getContext('2d',{willReadFrequently:true});g.drawImage(c,0,0,8,8);var d=g.getImageData(0,0,8,8).data,a=0,b=0;for(var i=0;i<256;i+=4){a+=d[i+3];b+=d[i]+d[i+1]+d[i+2]}s='preview alpha '+Math.round(a/64)+' light '+Math.round(b/192)}catch(e){s='preview throws '+e.message}}
s+=', thumbs '+document.querySelectorAll('#strip .thumb').length;if(s!==last){last=s;log(s)}},400);
if(/export/.test(location.search))setTimeout(async function(){try{var $=function(q){return document.querySelector(q)},wait=function(ms){return new Promise(function(r){setTimeout(r,ms)})},until=async function(f,ms){for(var i=0;i<ms/100;i++){if(f())return true;await wait(100)}return false};
var c=document.createElement('canvas');c.width=4032;c.height=3024;var g=c.getContext('2d'),q=g.createLinearGradient(0,0,4032,3024);q.addColorStop(0,'#e8c070');q.addColorStop(1,'#305890');g.fillStyle=q;g.fillRect(0,0,4032,3024);for(var i=0;i<900;i++){g.fillStyle='hsl('+(i*37%360)+',60%,'+(30+i%50)+'%)';g.beginPath();g.arc((i*733)%4032,(i*419)%3024,20+i%60,0,7);g.fill()}
var b=await new Promise(function(r){c.toBlob(r,'image/jpeg',.9)}),d=new DataTransfer();d.items.add(new File([b],'big.jpg',{type:'image/jpeg'}));$('#fileInput').files=d.files;$('#fileInput').dispatchEvent(new Event('change',{bubbles:true}));
await until(function(){return !$('#btnSave').hidden&&$('#busy').hidden},60000);await wait(1500);$('#tab-filter').click();await wait(1200);document.querySelectorAll('.ftile')[4].click();await wait(2500);
for(var n=1;n<=2;n++){log('EXPORT '+n);var t=performance.now();$('#btnSave').click();await until(function(){return /^blob:/.test($('#resImg').src)||/失敗|failed/.test($('#resProgress').textContent)},150000);var m;
if(/^blob:/.test($('#resImg').src)){var u=$('#resImg').src;for(var k=0;k<40;k++){var im=new Image();im.src=u;try{await im.decode();var t8=document.createElement('canvas');t8.width=t8.height=8;var x=t8.getContext('2d',{willReadFrequently:true});x.drawImage(im,0,0,8,8);var z=x.getImageData(0,0,8,8).data,l=[],a=0;for(var j=0;j<256;j+=4){a+=z[j+3];l.push(Math.round((z[j]+z[j+1]+z[j+2])/3))}if(a>0){m=im.naturalWidth+'x'+im.naturalHeight+' light '+l.filter(function(v,j){return j%9===0}).join(' ');break}}catch(e){}await wait(500)}}else m=$('#resProgress').textContent;
log('RESULT '+n+' after '+((performance.now()-t)/1000).toFixed(1)+' s: '+m);$('#sheetClose').click();await wait(3000)}log('END')}catch(e){log('SCRIPT '+e.message)}},4000);
})();</script>'''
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
