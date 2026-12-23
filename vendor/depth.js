/* 景深估計: Depth Anything V2 Small (Apache-2.0, Lihe Yang et al.) run on the GPU with WebGL2.
   Weights: vendor/depth-s.bin, int8 with one scale per output channel, rows already in the order the shaders read
   (RGBA texels), everything else float16. Header: 'PFD1', length, JSON [[name, kind, width, height, offset]…].
   The network is a ViT-S/14 (12 blocks, 384 channels, 6 heads) with a DPT head. Tokens live in textures of
   96 texels (384 channels) × one row per token, feature maps in texture arrays of 4 channels per layer.
   DepthNet.available() checks for WebGL2 with float render targets; load(url, progress) → Promise;
   run(canvas, { long, cancelled, progress }) → Promise<{ w, h, data }>, data = relative inverse depth, larger is nearer. */
(function () {
  'use strict';
  var PATCH = 14, C4 = 96, HEADS = 6, BLOCKS = 12, TAKE = [2, 5, 8, 11], IDLE = 45000;
  var st = { gl: null, err: '', file: null, tex: {}, prog: {}, loading: null, pool: [], idle: 0, busy: 0 };

  function half(u) {
    var out = new Float32Array(u.length);
    for (var i = 0; i < u.length; i++) {
      var h = u[i], s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
      out[i] = e === 0 ? s * m * 5.960464477539063e-8 : e === 31 ? (m ? NaN : s * Infinity) : s * Math.pow(2, e - 15) * (1 + m / 1024);
    }
    return out;
  }

  /* ---------- shaders ---------- */
  var VS = '#version 300 es\nvoid main(){vec2 p=vec2(gl_VertexID==1?3.0:-1.0,gl_VertexID==2?3.0:-1.0);gl_Position=vec4(p,0.0,1.0);}';
  var HEAD = '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2D;precision highp sampler2DArray;\n';
  var ROWS = 'vec4 rows(sampler2D w,int x,int r,vec4 v){return vec4(dot(texelFetch(w,ivec2(x,r),0),v),dot(texelFetch(w,ivec2(x,r+1),0),v),dot(texelFetch(w,ivec2(x,r+2),0),v),dot(texelFetch(w,ivec2(x,r+3),0),v));}\n';
  // A linear layer on tokens. kind: '' plain, 'gelu', 'res' (scaled by the layer's gamma and added to the tokens before it).
  function linFS(n, kind) {
    return HEAD + 'uniform sampler2D uX,uW,uP,uR;out vec4 o;\n' + ROWS +
      (kind === 'gelu' ? 'vec4 erf4(vec4 x){vec4 a=abs(x),t=1.0/(1.0+0.3275911*a);vec4 y=1.0-((((1.061405429*t-1.453152027)*t+1.421413741)*t-0.284496736)*t+0.254829592)*t*exp(-a*a);return sign(x)*y;}\n' : '') +
      'void main(){ivec2 p=ivec2(gl_FragCoord.xy);int r=p.x*4;vec4 a=vec4(0.0);\n' +
      'for(int i=0;i<' + n + ';i++)a+=rows(uW,i,r,texelFetch(uX,ivec2(i,p.y),0));\n' +
      'a=a*texelFetch(uP,ivec2(p.x,0),0)+texelFetch(uP,ivec2(p.x,1),0);\n' +
      (kind === 'gelu' ? 'a=0.5*a*(1.0+erf4(a*0.70710678));\n' : kind === 'res' ? 'a=texelFetch(uR,p,0)+a*texelFetch(uP,ivec2(p.x,2),0);\n' : '') + 'o=a;}';
  }
  var NORM = HEAD + 'uniform sampler2D uX,uP;out vec4 o;\nvoid main(){ivec2 p=ivec2(gl_FragCoord.xy);float m=0.0,s=0.0;\n' +
    'for(int i=0;i<96;i++)m+=dot(texelFetch(uX,ivec2(i,p.y),0),vec4(1.0));m/=384.0;\n' +
    'for(int i=0;i<96;i++){vec4 v=texelFetch(uX,ivec2(i,p.y),0)-m;s+=dot(v,v);}\n' +
    'o=(texelFetch(uX,p,0)-m)*inversesqrt(s/384.0+1e-6)*texelFetch(uP,ivec2(p.x,0),0)+texelFetch(uP,ivec2(p.x,1),0);}';
  // Attention scores: heads side by side, 3 × 2; four keys to a texel across, one query to a row.
  var SCORE = HEAD + 'uniform sampler2D uQ;uniform int uT,uK;out vec4 o;\n' + ROWS +
    'void main(){ivec2 P=ivec2(gl_FragCoord.xy);int hx=P.x/uK,hy=P.y/uT,b=(hy*3+hx)*16,k=(P.x-hx*uK)*4,q=P.y-hy*uT;vec4 s=vec4(0.0);\n' +
    'for(int d=0;d<16;d++){vec4 v=texelFetch(uQ,ivec2(b+d,q),0);int x=96+b+d;\n' +
    's+=vec4(dot(v,texelFetch(uQ,ivec2(x,k),0)),dot(v,texelFetch(uQ,ivec2(x,min(k+1,uT-1)),0)),dot(v,texelFetch(uQ,ivec2(x,min(k+2,uT-1)),0)),dot(v,texelFetch(uQ,ivec2(x,min(k+3,uT-1)),0)));}\n' +
    'o=s*0.125-20000.0*vec4(greaterThanEqual(ivec4(k,k+1,k+2,k+3),ivec4(uT)));}';
  var STAT = HEAD + 'uniform sampler2D uS;uniform int uK;out vec4 o;\nvoid main(){ivec2 P=ivec2(gl_FragCoord.xy);float m=-30000.0,t=0.0;int x=P.x*uK;\n' +
    'for(int k=0;k<uK;k++){vec4 s=texelFetch(uS,ivec2(x+k,P.y),0);s.xy=max(s.xy,s.zw);m=max(m,max(s.x,s.y));}\n' +
    'for(int k=0;k<uK;k++)t+=dot(exp(texelFetch(uS,ivec2(x+k,P.y),0)-m),vec4(1.0));o=vec4(m,1.0/t,0.0,1.0);}';
  var PROB = HEAD + 'uniform sampler2D uS,uM;uniform int uK;out vec4 o;\nvoid main(){ivec2 P=ivec2(gl_FragCoord.xy);vec4 m=texelFetch(uM,ivec2(P.x/uK,P.y),0);o=exp(texelFetch(uS,P,0)-m.x)*m.y;}';
  var MIX = HEAD + 'uniform sampler2D uA,uQ;uniform int uT,uK;out vec4 o;\nvoid main(){ivec2 p=ivec2(gl_FragCoord.xy);int h=p.x/16,hy=h/3,x=192+p.x,sx=(h-hy*3)*uK,sy=hy*uT+p.y;vec4 a=vec4(0.0);\n' +
    'for(int k=0;k<uK;k++){vec4 w=texelFetch(uA,ivec2(sx+k,sy),0);int r=k*4;\n' +
    'a+=w.x*texelFetch(uQ,ivec2(x,r),0)+w.y*texelFetch(uQ,ivec2(x,min(r+1,uT-1)),0)+w.z*texelFetch(uQ,ivec2(x,min(r+2,uT-1)),0)+w.w*texelFetch(uQ,ivec2(x,min(r+3,uT-1)),0);}o=a;}';
  // Patches of 14 × 14 pixels to tokens; row 0 is the class token. Positions are added here.
  var EMBED = HEAD + 'uniform sampler2D uImg,uW,uP,uPos,uCls;uniform int uGw;out vec4 o;\n' + ROWS +
    'void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 a;if(p.y==0)a=texelFetch(uCls,ivec2(p.x,0),0);else{int n=p.y-1;ivec2 g=ivec2(n-(n/uGw)*uGw,n/uGw)*14;a=vec4(0.0);\n' +
    'for(int t=0;t<196;t++){vec3 c=(texelFetch(uImg,g+ivec2(t-(t/14)*14,t/14),0).rgb-vec3(0.485,0.456,0.406))/vec3(0.229,0.224,0.225);a+=rows(uW,t,p.x*4,vec4(c,0.0));}\n' +
    'a=a*texelFetch(uP,ivec2(p.x,0),0)+texelFetch(uP,ivec2(p.x,1),0);}o=a+texelFetch(uPos,p,0);}';
  // Four layers of a feature map at once. o: { n: input layers, k: 1 or 3, stride, relu, add: extra maps added,
  // up: the input is enlarged to the output's size first (corners aligned), tok: the input is tokens, tr: transposed (k = stride) }
  function convFS(o) {
    var kk = o.k * o.k, i, s = HEAD + (o.tok ? 'uniform sampler2D uX;' : 'uniform sampler2DArray uX;') + 'uniform sampler2D uW,uP;uniform sampler2DArray uA,uB;uniform ivec2 uIn,uOut;uniform int uO;\n' + ROWS;
    for (i = 0; i < 4; i++) s += 'layout(location=' + i + ') out vec4 o' + i + ';\n';
    s += 'void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 a0=vec4(0.0),a1=a0,a2=a0,a3=a0,v;int c=uO*4;\n';
    if (o.tr) {
      s += 'ivec2 q=p/' + o.k + ',m=p-q*' + o.k + ';int t=m.y*' + o.k + '+m.x;for(int i=0;i<' + o.n + ';i++){v=texelFetch(uX,ivec3(q,i),0);int x=i*' + kk + '+t;\n';
    } else {
      s += 'for(int t=0;t<' + kk + ';t++){ivec2 q=p' + (o.stride === 2 ? '*2' : '') + (o.k === 3 ? '+ivec2(t-(t/3)*3-1,t/3-1)' : '') + ';\n';
      var lim = o.up ? 'uOut' : 'uIn';
      if (o.k === 3) s += 'if(q.x<0||q.y<0||q.x>=' + lim + '.x||q.y>=' + lim + '.y)continue;\n';
      if (o.up) s += 'vec2 uv=(vec2(q)*vec2(uIn-1)/vec2(max(uOut-1,1))+0.5)/vec2(uIn);\n';
      s += 'for(int i=0;i<' + o.n + ';i++){v=' + (o.tok ? 'texelFetch(uX,ivec2(i,1+q.y*uIn.x+q.x),0)' : o.up ? 'textureLod(uX,vec3(uv,float(i)),0.0)' : 'texelFetch(uX,ivec3(q,i),0)') + ';' +
        (o.relu ? 'v=max(v,0.0);' : '') + 'int x=i*' + kk + '+t;\n';
    }
    for (i = 0; i < 4; i++) s += 'a' + i + '+=rows(uW,x,c+' + i * 4 + ',v);';
    s += '}' + (o.tr ? '' : '}') + '\n';
    for (i = 0; i < 4; i++) {
      s += 'o' + i + '=a' + i + '*texelFetch(uP,ivec2(uO+' + i + ',0),0)+texelFetch(uP,ivec2(uO+' + i + ',1),0)' +
        (o.add > 0 ? '+texelFetch(uA,ivec3(p,uO+' + i + '),0)' : '') + (o.add > 1 ? '+texelFetch(uB,ivec3(p,uO+' + i + '),0)' : '') + ';\n';
    }
    return s + '}';
  }
  var LAST = HEAD + 'uniform sampler2DArray uX;uniform sampler2D uW,uP;out vec4 o;\nvoid main(){ivec2 p=ivec2(gl_FragCoord.xy);float a=0.0;\n' +
    'for(int i=0;i<8;i++)a+=dot(texelFetch(uW,ivec2(i,0),0),max(texelFetch(uX,ivec3(p,i),0),0.0));o=vec4(max(a*texelFetch(uP,ivec2(0),0).x+texelFetch(uP,ivec2(0,1),0).x,0.0),0.0,0.0,1.0);}';

  function program(key, src) {
    if (st.prog[key]) return st.prog[key];
    var gl = st.gl;
    function sh(type, text) {
      var x = gl.createShader(type);
      gl.shaderSource(x, text); gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error('depth shader ' + key + ': ' + gl.getShaderInfoLog(x));
      return x;
    }
    var p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, src()));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('depth link ' + key + ': ' + gl.getProgramInfoLog(p));
    st.prog[key] = { p: p, u: {} };
    return st.prog[key];
  }
  function loc(P, name) { if (!(name in P.u)) P.u[name] = st.gl.getUniformLocation(P.p, name); return P.u[name]; }

  /* ---------- GL ---------- */
  function init() {
    if (st.gl && st.gl.isContextLost()) forget();
    if (st.gl || (st.err && !st.worked && !st.gone)) return st.gl;
    st.gone = false;
    try {
      var c = document.createElement('canvas');
      c.width = c.height = 1;
      var gl = c.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('no WebGL2');
      // Right after the graphics were lost a new context can be lost, too: whatever it is asked, the answer is no.
      if (gl.isContextLost()) { st.gone = true; throw new Error('WebGL context lost'); }
      st.f32 = !!gl.getExtension('EXT_color_buffer_float');
      if (!st.f32 && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('no float render targets');
      if (gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096 || gl.getParameter(gl.MAX_DRAW_BUFFERS) < 4) throw new Error('GPU limits');
      c.addEventListener('webglcontextlost', function (e) { e.preventDefault(); if (st.gl === gl) forget(); window.dispatchEvent(new Event('graphicslost')); });
      st.gl = gl; st.vao = gl.createVertexArray(); st.fb = gl.createFramebuffer(); st.worked = true; st.err = '';
    } catch (e) {
      st.err = String(e && e.message || e);
      st.gl = null;
    }
    return st.gl;
  }
  function forget() { st.gl = null; st.tex = {}; st.prog = {}; st.pool = []; st.err = ''; }
  // Textures: { t, w, h, n (layers, 0 = a plain 2D texture), f (format) }. Work textures go back to a pool.
  function make(w, h, n, f, type, format, data) {
    var gl = st.gl, k = n ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(k, t);
    if (n) gl.texStorage3D(k, 1, f, w, h, n); else gl.texStorage2D(k, 1, f, w, h);
    var filter = n ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(k, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(k, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(k, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(k, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (data) { gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(k, 0, 0, 0, w, h, format, type, data); }
    return { t: t, w: w, h: h, n: n || 0, f: f };
  }
  function get(w, h, n, f) {
    f = f || st.gl.RGBA16F;
    for (var i = 0; i < st.pool.length; i++) { var x = st.pool[i]; if (x.w === w && x.h === h && x.n === (n || 0) && x.f === f) return st.pool.splice(i, 1)[0]; }
    return make(w, h, n, f);
  }
  function give() { for (var i = 0; i < arguments.length; i++) if (arguments[i]) st.pool.push(arguments[i]); }
  function drop(list) { list.forEach(function (x) { st.gl.deleteTexture(x.t); }); }
  function weight(name) {
    if (st.tex[name]) return st.tex[name];
    var gl = st.gl, e = st.file.map[name], w = e[2], h = e[3], ab = st.file.data, at = st.file.base + e[4], n = w * h * 4;
    return st.tex[name] = e[1] === 'b' ? make(w, h, 0, gl.RGBA8_SNORM, gl.BYTE, gl.RGBA, new Int8Array(ab, at, n))
      : make(w, h, 0, gl.RGBA32F, gl.FLOAT, gl.RGBA, half(new Uint16Array(ab, at, n)));
  }
  // Draws one pass into dst (layers from `first` on for texture arrays). ins: { uniform: texture }, ints: { uniform: value or [x, y] }.
  function pass(key, src, dst, ins, ints, first) {
    var gl = st.gl, P = program(key, src), unit = 0, bufs = [], k;
    gl.bindVertexArray(st.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb);
    var many = dst.n ? Math.min(4, dst.n - (first || 0)) : 1;
    for (k = 0; k < 4; k++) {
      if (dst.n) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, k < many ? dst.t : null, 0, k < many ? first + k : 0);
      else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, k ? null : dst.t, 0);
      bufs.push(k < many ? gl.COLOR_ATTACHMENT0 + k : gl.NONE);
    }
    gl.drawBuffers(dst.n ? bufs : [gl.COLOR_ATTACHMENT0]);
    gl.useProgram(P.p);
    Object.keys(ins).forEach(function (u) {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(ins[u].n ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, ins[u].t);
      gl.uniform1i(loc(P, u), unit++);
    });
    Object.keys(ints || {}).forEach(function (u) { var v = ints[u]; if (Array.isArray(v)) gl.uniform2i(loc(P, u), v[0], v[1]); else gl.uniform1i(loc(P, u), v); });
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, dst.w, dst.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* ---------- the network ---------- */
  function lin(name, x, n, out, kind, res) {
    var ins = { uX: x, uW: weight(name), uP: weight(name + '.p') };
    if (res) ins.uR = res;
    pass('lin' + n + kind, function () { return linFS(n, kind); }, out, ins);
    return out;
  }
  function conv(name, x, w, h, o, a, b) {
    var out = get(w, h, o.out), W = weight(name), P = weight(name + '.p');
    var key = 'conv' + [o.n, o.k, o.stride || 1, o.relu ? 1 : 0, o.add || 0, o.up ? 1 : 0, o.tok ? 1 : 0, o.tr ? 1 : 0].join('_');
    var ins = { uX: x, uW: W, uP: P };
    if (a) ins.uA = a;
    if (b) ins.uB = b;
    for (var l = 0; l < o.out; l += 4) pass(key, function () { return convFS(o); }, out, ins, { uO: l, uIn: o.tok ? [w, h] : [x.w, x.h], uOut: [w, h] }, l);
    return out;
  }
  // Learned positions for another patch grid: bicubic from 37 × 37, as the original does it.
  function positions(gw, gh) {
    var e = st.file.map.pos, p = half(new Uint16Array(st.file.data, st.file.base + e[4], 1370 * 384));
    function cub(t) { t = Math.abs(t); var A = -0.75; return t <= 1 ? ((A + 2) * t - (A + 3)) * t * t + 1 : t < 2 ? (((t - 5) * t + 8) * t - 4) * A : 0; }
    function axis(m) {
      var s = 37 / (m + 0.1), list = [];
      for (var j = 0; j < m; j++) { var x = (j + 0.5) * s - 0.5, f = Math.floor(x), w = []; for (var k = -1; k < 3; k++) w.push([Math.min(36, Math.max(0, f + k)), cub(x - (f + k))]); list.push(w); }
      return list;
    }
    var out = new Float32Array((gw * gh + 1) * 384), ax = axis(gw), ay = axis(gh), x, y, c, i, tmp = new Float32Array(37 * gw * 384);
    out.set(p.subarray(0, 384), 0);
    if (gw === 37 && gh === 37) { out.set(p); return out; }
    for (y = 0; y < 37; y++) for (x = 0; x < gw; x++) for (i = 0; i < 4; i++) {
      var a = (1 + y * 37 + ax[x][i][0]) * 384, d = (y * gw + x) * 384, w = ax[x][i][1];
      for (c = 0; c < 384; c++) tmp[d + c] += w * p[a + c];
    }
    for (y = 0; y < gh; y++) for (i = 0; i < 4; i++) for (x = 0; x < gw; x++) {
      var a2 = (ay[y][i][0] * gw + x) * 384, d2 = (1 + y * gw + x) * 384, w2 = ay[y][i][1];
      for (c = 0; c < 384; c++) out[d2 + c] += w2 * tmp[a2 + c];
    }
    return out;
  }
  function read(t) {
    var gl = st.gl, out = new Float32Array(t.w * t.h), px = new Float32Array(t.w * t.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb);
    for (var k = 1; k < 4; k++) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, null, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.t, 0);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, px);
    for (var i = 0; i < out.length; i++) out[i] = px[i * 4];
    return out;
  }
  // Lets the page breathe, and waits until the GPU has done what it was given. Otherwise a slow one gets a queue of many
  // seconds, the screen stands still, and after 30 seconds without an answer iOS takes the graphics away.
  function breathe() {
    var gl = st.gl, mark = st.blind ? null : gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), since = performance.now();
    gl.flush();
    return new Promise(function (done) {
      (function look() {
        setTimeout(function () {
          if (mark && !gl.isContextLost() && gl.clientWaitSync(mark, 0, 0) === gl.TIMEOUT_EXPIRED) {
            if (performance.now() - since < 15000) return look();
            st.blind = true; // nothing takes that long: this browser does not say when it is done
          }
          if (mark) gl.deleteSync(mark);
          done();
        }, 0);
      })();
    });
  }

  // iOS can take the graphics context away, when memory is short or the app was in the background. It then starts again
  // with a new one, after a pause if that one is lost as well.
  async function run(src, opt) {
    for (var again = 0; ; again++) {
      try { return await once(src, opt); } catch (e) {
        if (!e.lost || again === 3) throw e;
        forget();
        if (again) await new Promise(function (r) { setTimeout(r, 1500 * again); });
      }
    }
  }
  async function once(src, opt) {
    opt = opt || {};
    var gl = init();
    if (!gl) throw Object.assign(new Error('depth: ' + (st.err || 'unavailable')), { lost: st.gone });
    if (!st.file) throw new Error('depth: weights not loaded');
    clearTimeout(st.idle); st.busy++;
    var made = [], lost = function () { return gl !== st.gl || gl.isContextLost(); };
    function check() { if (opt.cancelled && opt.cancelled()) throw new DOMException('Stopped', 'AbortError'); if (lost()) throw new Error('WebGL context lost'); }
    try {
      var sw = src.width, sh = src.height, L = opt.long || 518, k = L / Math.max(sw, sh);
      var gw = opt.gw || Math.max(8, Math.round(sw * k / PATCH)), gh = opt.gh || Math.max(8, Math.round(sh * k / PATCH)), T = gw * gh + 1, K = Math.ceil(T / 4);
      var img;
      if (src.data) img = make(sw, sh, 0, gl.RGBA8, gl.UNSIGNED_BYTE, gl.RGBA, new Uint8Array(src.data.buffer, src.data.byteOffset, sw * sh * 4));
      else {
        // Shrunk in halves, so no pixel of the photo is skipped.
        var c = src, w = sw, h = sh, W = gw * PATCH, H = gh * PATCH;
        while (w > 2 * W || h > 2 * H || c === src) {
          w = Math.max(W, Math.ceil(w / 2)); h = Math.max(H, Math.ceil(h / 2));
          if (w <= W * 1.0001 && h <= H * 1.0001) { w = W; h = H; }
          var n = document.createElement('canvas'); n.width = w; n.height = h;
          var g = n.getContext('2d', { willReadFrequently: true });
          g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, w, h); c = n;
          if (w === W && h === H) break;
        }
        if (c.width !== W || c.height !== H) { var f = document.createElement('canvas'); f.width = W; f.height = H; var fg = f.getContext('2d', { willReadFrequently: true }); fg.imageSmoothingQuality = 'high'; fg.drawImage(c, 0, 0, W, H); c = f; }
        img = make(W, H, 0, gl.RGBA8, gl.UNSIGNED_BYTE, gl.RGBA, new Uint8Array(c.getContext('2d').getImageData(0, 0, W, H).data.buffer));
      }
      made.push(img);
      var pos = make(C4, T, 0, gl.RGBA32F, gl.FLOAT, gl.RGBA, positions(gw, gh)); made.push(pos);
      var x = get(C4, T), y, z, b, feats = [];
      pass('embed', function () { return EMBED; }, x, { uImg: img, uW: weight('patch'), uP: weight('patch.p'), uPos: pos, uCls: weight('cls') }, { uGw: gw });
      var score = get(3 * K, 2 * T, 0, st.f32 && opt.exact ? gl.RGBA32F : gl.RGBA16F), prob = get(3 * K, 2 * T), stat = get(3, 2 * T, 0, st.f32 ? gl.RGBA32F : gl.RGBA16F);
      for (b = 0; b < BLOCKS; b++) {
        var B = 'b' + b + '.', nrm = get(C4, T), qkv = get(3 * C4, T), mix = get(C4, T);
        pass('norm', function () { return NORM; }, nrm, { uX: x, uP: weight(B + 'n1') });
        lin(B + 'qkv', nrm, 96, qkv, '');
        pass('score', function () { return SCORE; }, score, { uQ: qkv }, { uT: T, uK: K });
        pass('stat', function () { return STAT; }, stat, { uS: score }, { uK: K });
        pass('prob', function () { return PROB; }, prob, { uS: score, uM: stat }, { uK: K });
        pass('mix', function () { return MIX; }, mix, { uA: prob, uQ: qkv }, { uT: T, uK: K });
        y = lin(B + 'proj', mix, 96, get(C4, T), 'res', x);
        give(x, qkv, mix);
        await breathe(); check();
        pass('norm', function () { return NORM; }, nrm, { uX: y, uP: weight(B + 'n2') });
        z = lin(B + 'fc1', nrm, 96, get(4 * C4, T), 'gelu');
        x = lin(B + 'fc2', z, 384, get(C4, T), 'res', y);
        give(y, z, nrm);
        if (TAKE.indexOf(b) >= 0) { var fe = get(C4, T); pass('norm', function () { return NORM; }, fe, { uX: x, uP: weight('norm') }); feats.push(fe); }
        if (opt.progress) opt.progress((b + 1) / (BLOCKS + 3));
        await breathe(); check();
      }
      give(x, score, prob, stat);
      // The head: four depths of the network as maps at 4×, 2×, 1× and ½ the patch grid, merged from coarse to fine.
      var l = [], dims = [[4 * gw, 4 * gh], [2 * gw, 2 * gh], [gw, gh], [Math.ceil(gw / 2), Math.ceil(gh / 2)]], chn = [12, 24, 48, 96], i, t, u;
      for (i = 0; i < 4; i++) {
        t = conv('pr' + i, feats[i], gw, gh, { n: 96, k: 1, tok: true, out: chn[i] });
        give(feats[i]);
        if (i < 2) { u = conv('up' + i, t, dims[i][0], dims[i][1], { n: chn[i], k: i ? 2 : 4, tr: true, out: chn[i] }); give(t); t = u; }
        if (i === 3) { u = conv('dn3', t, dims[3][0], dims[3][1], { n: 96, k: 3, stride: 2, out: 96 }); give(t); t = u; }
        l.push(conv('rn' + (i + 1), t, dims[i][0], dims[i][1], { n: chn[i], k: 3, out: 16 })); give(t);
        await breathe(); check();
      }
      var path = null;
      for (i = 4; i >= 1; i--) {
        var m = l[i - 1], dw = dims[i - 1][0], dh = dims[i - 1][1], sum;
        if (path) {
          t = conv('f' + i + '.11', m, dw, dh, { n: 16, k: 3, relu: true, out: 16 });
          sum = conv('f' + i + '.12', t, dw, dh, { n: 16, k: 3, relu: true, add: 2, out: 16 }, m, path);
          give(t, m, path);
        } else sum = m;
        t = conv('f' + i + '.21', sum, dw, dh, { n: 16, k: 3, relu: true, out: 16 });
        u = conv('f' + i + '.22', t, dw, dh, { n: 16, k: 3, relu: true, add: 1, out: 16 }, sum);
        give(t, sum);
        var nw = i > 1 ? dims[i - 2][0] : 8 * gw, nh = i > 1 ? dims[i - 2][1] : 8 * gh;
        path = conv('f' + i + '.o', u, nw, nh, { n: 16, k: 1, up: true, out: 16 });
        give(u);
        await breathe(); check();
      }
      if (opt.progress) opt.progress((BLOCKS + 2) / (BLOCKS + 3));
      t = conv('h1', path, 8 * gw, 8 * gh, { n: 16, k: 3, out: 8 }); give(path);
      await breathe(); check();
      u = conv('h2', t, PATCH * gw, PATCH * gh, { n: 8, k: 3, up: true, out: 8 }); give(t);
      var last = get(PATCH * gw, PATCH * gh);
      pass('last', function () { return LAST; }, last, { uX: u, uW: weight('h3'), uP: weight('h3.p') });
      give(u);
      var out = { w: last.w, h: last.h, data: read(last) };
      give(last);
      if (gl.getError() !== gl.NO_ERROR || lost()) throw new Error('depth: WebGL inference failed');
      if (opt.progress) opt.progress(1);
      return out;
    } catch (e) {
      if (e.name !== 'AbortError' && lost()) e.lost = true;
      throw e;
    } finally {
      st.busy--;
      if (!lost()) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        drop(made); drop(st.pool); st.pool = [];
      }
      if (!st.busy) st.idle = setTimeout(release, IDLE);
    }
  }
  // The weights leave the GPU and the page's memory after a while without use; the next photo loads them again from the cache.
  function release() {
    if (st.busy) return;
    if (st.gl) { drop(Object.keys(st.tex).map(function (k) { return st.tex[k]; })); drop(st.pool); }
    st.tex = {}; st.pool = []; st.file = null; st.loading = null;
  }

  function parse(ab) {
    var v = new DataView(ab);
    if (ab.byteLength < 8 || v.getUint32(0, false) !== 0x50464431) throw new Error('depth: not a weight file');
    var n = v.getUint32(4, true), map = {}, last = 0;
    JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 8, n))).forEach(function (e) { map[e[0]] = e; last = Math.max(last, e[4] + e[2] * e[3] * (e[1] === 'b' ? 4 : 8)); });
    if (8 + n + last > ab.byteLength) throw new Error('depth: weight file cut short');
    return { data: ab, base: 8 + n, map: map };
  }
  // get: () => Promise<ArrayBuffer>, so the page decides where the file comes from (its own cache, the app, the network).
  function load(from) {
    if (st.file) return Promise.resolve();
    if (!st.loading) {
      st.loading = Promise.resolve().then(from).then(function (ab) { st.file = parse(ab); clearTimeout(st.idle); st.idle = setTimeout(release, IDLE); })
        .catch(function (e) { st.loading = null; throw e; });
    }
    return st.loading;
  }

  // Takes threads and specks out of a depth map that seem near but touch nothing near: a piece of wire behind the subject
  // would stay sharp all by itself. An opening with a cross of 5 pixels, then what is left grows back within the map
  // (reconstruction, Vincent 1993), so a cable that hangs on something keeps its length. Changes o.data in place.
  function tidy(o) {
    var w = o.w, h = o.h, d = o.data, n = w * h, a = new Float32Array(n), m = new Float32Array(n), x, y, i, j, v, q = [], at = 0;
    function cross(from, to, up) {
      for (y = 0, i = 0; y < h; y++) for (x = 0; x < w; x++, i++) {
        v = from[i];
        var l = x ? from[i - 1] : v, r = x < w - 1 ? from[i + 1] : v, t = y ? from[i - w] : v, b = y < h - 1 ? from[i + w] : v;
        to[i] = up ? Math.max(v, l, r, t, b) : Math.min(v, l, r, t, b);
      }
    }
    cross(d, a, false); cross(a, m, true);
    for (y = 0, i = 0; y < h; y++) for (x = 0; x < w; x++, i++) {
      v = m[i];
      if (x) v = Math.max(v, m[i - 1]);
      if (y) { v = Math.max(v, m[i - w]); if (x) v = Math.max(v, m[i - w - 1]); if (x < w - 1) v = Math.max(v, m[i - w + 1]); }
      m[i] = Math.min(v, d[i]);
    }
    for (y = h - 1, i = n - 1; y >= 0; y--) for (x = w - 1; x >= 0; x--, i--) {
      var near = [];
      if (x < w - 1) near.push(i + 1);
      if (y < h - 1) { near.push(i + w); if (x < w - 1) near.push(i + w + 1); if (x) near.push(i + w - 1); }
      v = m[i];
      for (j = 0; j < near.length; j++) v = Math.max(v, m[near[j]]);
      v = m[i] = Math.min(v, d[i]);
      for (j = 0; j < near.length; j++) if (m[near[j]] < v && m[near[j]] < d[near[j]]) { q.push(i); break; }
    }
    while (at < q.length) {
      i = q[at++]; x = i % w; y = (i - x) / w; v = m[i];
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
        j = i + dy * w + dx;
        if (m[j] < v && m[j] < d[j]) { m[j] = Math.min(v, d[j]); q.push(j); }
      }
    }
    d.set(m);
    return o;
  }

  window.DepthNet = {
    // One that worked and is gone for the moment comes back.
    available: function () { return !!init() || !!st.worked; },
    error: function () { return st.err; },
    ready: function () { return !!st.file; },
    load: load, run: run, tidy: tidy, release: release
  };
})();
