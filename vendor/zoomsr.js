/* 數位放大修復: Real-ESRGAN (realesr-general-x4v3, SRVGGNetCompact, BSD-3-Clause, Xintao Wang)
   run on the GPU with WebGL2. Weights: vendor/zoomsr-x4.bin, float16, per conv: weight [out,in,3,3], bias [out],
   then the PReLU slope [out] when the conv has one. 34 convs: 3→64, 32 × 64→64, 64→48, then pixel shuffle ×4
   and the nearest-upsampled input added back.
   ZoomSR.available() checks for WebGL2 with float render targets; ZoomSR.load(url) → Promise;
   ZoomSR.run(rgba, w, h) → Uint8ClampedArray RGBA of 4w × 4h, synchronously, in 256 × 256 tiles with 16 px of overlap. */
(function () {
  'use strict';
  var NF = 64, NCONV = 32, UP = 4, TILE = 256, PAD = 16;
  var state = { gl: null, err: '', weights: null, loading: null, prog: {}, ob: 4, tex: null, packed: null };

  function half(u) {
    var out = new Float32Array(u.length);
    for (var i = 0; i < u.length; i++) {
      var h = u[i], s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
      out[i] = e === 0 ? s * m * 5.960464477539063e-8 : e === 31 ? (m ? NaN : s * Infinity) : s * Math.pow(2, e - 15) * (1 + m / 1024);
    }
    return out;
  }

  // Layer list with offsets into the float array.
  function layers(f) {
    var list = [], o = 0;
    function conv(cin, cout, prelu) {
      var L = { cin: cin, cout: cout, w: o, b: o + cout * cin * 9, a: -1 };
      o = L.b + cout;
      if (prelu) { L.a = o; o += cout; }
      list.push(L);
    }
    conv(3, NF, true);
    for (var i = 0; i < NCONV; i++) conv(NF, NF, true);
    conv(NF, 3 * UP * UP, false);
    if (o !== f.length) throw new Error('zoomsr: weight file size ' + f.length + ' != ' + o);
    return list;
  }

  var VS = '#version 300 es\nvoid main(){vec2 p=vec2(gl_VertexID==1?3.0:-1.0,gl_VertexID==2?3.0:-1.0);gl_Position=vec4(p,0.0,1.0);}';

  function convFS(nbIn, ob, prelu) {
    var s = '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2DArray;\n' +
      'uniform sampler2DArray uIn;uniform ivec2 uSize;\n' +
      'layout(std140) uniform Wt{vec4 w[' + (ob * nbIn * 36) + '];};\n' +
      'uniform vec4 uBias[' + ob + '];uniform vec4 uAlpha[' + ob + '];\n';
    for (var k = 0; k < ob; k++) s += 'layout(location=' + k + ') out vec4 o' + k + ';\n';
    s += 'void main(){ivec2 p=ivec2(gl_FragCoord.xy);\n';
    for (k = 0; k < ob; k++) s += 'vec4 a' + k + '=uBias[' + k + '];\n';
    s += 'for(int i=0;i<' + nbIn + ';i++){for(int t=0;t<9;t++){\n' +
      'ivec2 q=p+ivec2(t-3*(t/3)-1,t/3-1);\n' +
      'if(q.x<0||q.y<0||q.x>=uSize.x||q.y>=uSize.y)continue;\n' +
      'vec4 v=texelFetch(uIn,ivec3(q,i),0);int b=(i*9+t)*4;\n';
    for (k = 0; k < ob; k++) {
      var o = k * nbIn * 36;
      s += 'a' + k + '+=w[' + o + '+b]*v.x+w[' + o + '+b+1]*v.y+w[' + o + '+b+2]*v.z+w[' + o + '+b+3]*v.w;\n';
    }
    s += '}}\n';
    for (k = 0; k < ob; k++) s += prelu ? 'o' + k + '=max(a' + k + ',0.0)+uAlpha[' + k + ']*min(a' + k + ',0.0);\n' : 'o' + k + '=a' + k + ';\n';
    return s + '}';
  }

  var SHUF = '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2DArray;\n' +
    'uniform sampler2DArray uConv;uniform sampler2DArray uSrc;out vec4 o;\n' +
    'void main(){ivec2 P=ivec2(gl_FragCoord.xy);ivec2 p=P/4;int sub=(P.y-4*p.y)*4+(P.x-4*p.x);\n' +
    'vec3 c;for(int k=0;k<3;k++){int idx=k*16+sub;vec4 v=texelFetch(uConv,ivec3(p,idx/4),0);int j=idx-4*(idx/4);\n' +
    'c[k]=j==0?v.x:j==1?v.y:j==2?v.z:v.w;}\n' +
    'c+=texelFetch(uSrc,ivec3(p,0),0).rgb;o=vec4(clamp(c,0.0,1.0),1.0);}';

  function compile(gl, vs, fs) {
    function sh(type, src) {
      var x = gl.createShader(type);
      gl.shaderSource(x, src); gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error('zoomsr shader: ' + gl.getShaderInfoLog(x));
      return x;
    }
    var p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('zoomsr link: ' + gl.getProgramInfoLog(p));
    return p;
  }

  function init() {
    if (state.gl || state.err) return state.gl;
    try {
      var c = document.createElement('canvas');
      c.width = c.height = 1;
      var gl = c.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('no WebGL2');
      // Right after the graphics were lost a new context can be lost, too. That is not for good, so it is not kept as an error.
      if (gl.isContextLost()) return null;
      if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('no float render targets');
      var ubo = gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE), db = gl.getParameter(gl.MAX_DRAW_BUFFERS);
      state.ob = ubo >= 4 * 16 * 576 && db >= 4 ? 4 : ubo >= 2 * 16 * 576 && db >= 2 ? 2 : 1;
      if (ubo < 16 * 576) throw new Error('uniform block too small');
      c.addEventListener('webglcontextlost', function (e) { e.preventDefault(); state.gl = null; state.tex = null; state.packed = null; state.prog = {}; state.err = ''; });
      state.gl = gl; state.worked = true;
    } catch (e) {
      state.err = String(e && e.message || e);
      state.gl = null;
    }
    return state.gl;
  }

  // Weights for each pass, laid out as the shader reads them: per output block (4 channels), input block, tap,
  // input channel, a vec4 of the four output channels' weights.
  function pack(gl) {
    var f = state.weights, L = layers(f), ob = state.ob, passes = [];
    L.forEach(function (l, li) {
      var nbIn = Math.ceil(l.cin / 4), nbOut = Math.ceil(l.cout / 4);
      for (var o0 = 0; o0 < nbOut; o0 += ob) {
        var buf = new Float32Array(ob * nbIn * 36 * 4), bias = new Float32Array(ob * 4), alpha = new Float32Array(ob * 4);
        for (var k = 0; k < ob; k++) {
          for (var r = 0; r < 4; r++) {
            var oc = (o0 + k) * 4 + r;
            if (oc >= l.cout) continue;
            bias[k * 4 + r] = f[l.b + oc];
            alpha[k * 4 + r] = l.a >= 0 ? f[l.a + oc] : 0;
            for (var ib = 0; ib < nbIn; ib++) for (var t = 0; t < 9; t++) for (var c = 0; c < 4; c++) {
              var ic = ib * 4 + c;
              if (ic >= l.cin) continue;
              buf[((((k * nbIn + ib) * 9 + t) * 4 + c) * 4) + r] = f[l.w + (oc * l.cin + ic) * 9 + t];
            }
          }
        }
        var u = gl.createBuffer();
        gl.bindBuffer(gl.UNIFORM_BUFFER, u);
        gl.bufferData(gl.UNIFORM_BUFFER, buf, gl.STATIC_DRAW);
        passes.push({ layer: li, o0: o0, n: Math.min(ob, nbOut - o0), ubo: u, bias: bias, alpha: alpha });
      }
    });
    gl.bindBuffer(gl.UNIFORM_BUFFER, null);
    state.packed = { layers: L, passes: passes };
  }

  function arrayTex(gl, w, h, depth, fmt) {
    var t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, fmt, w, h, depth);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  function textures(gl) {
    if (state.tex) return state.tex;
    var S = TILE + 2 * PAD, F = gl.RGBA16F;
    var o = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, o);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, S * UP, S * UP);
    state.tex = {
      src: arrayTex(gl, S, S, 1, F), a: arrayTex(gl, S, S, 16, F), b: arrayTex(gl, S, S, 16, F), last: arrayTex(gl, S, S, 12, F),
      out: o, fb: gl.createFramebuffer(), vao: gl.createVertexArray(), buf: new Float32Array(S * S * 4), px: new Uint8Array(S * UP * S * UP * 4)
    };
    return state.tex;
  }

  function runPass(gl, prog, pass, inTex, outTex, w, h) {
    var T = state.tex, n = pass.n, bufs = [];
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb);
    for (var k = 0; k < state.ob; k++) {
      if (k < n) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, outTex, 0, pass.o0 + k); bufs.push(gl.COLOR_ATTACHMENT0 + k); }
      else { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, null, 0, 0); bufs.push(gl.NONE); }
    }
    gl.drawBuffers(bufs);
    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, inTex);
    gl.uniform1i(gl.getUniformLocation(prog, 'uIn'), 0);
    gl.uniform2i(gl.getUniformLocation(prog, 'uSize'), w, h);
    gl.uniform4fv(gl.getUniformLocation(prog, 'uBias'), pass.bias);
    gl.uniform4fv(gl.getUniformLocation(prog, 'uAlpha'), pass.alpha);
    gl.uniformBlockBinding(prog, gl.getUniformBlockIndex(prog, 'Wt'), 0);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, pass.ubo);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // One tile: input rows y0..y1, cols x0..x1 of the source (already padded), result into out (4× size).
  function runTile(gl, rgba, W, H, x0, y0, x1, y1, out) {
    var T = state.tex, P = state.packed, w = x1 - x0, h = y1 - y0, b = T.buf, i = 0;
    for (var y = y0; y < y1; y++) for (var x = x0; x < x1; x++) {
      var s = (y * W + x) * 4;
      b[i++] = rgba[s] / 255; b[i++] = rgba[s + 1] / 255; b[i++] = rgba[s + 2] / 255; b[i++] = 0;
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, T.src);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, w, h, 1, gl.RGBA, gl.FLOAT, b.subarray(0, w * h * 4));
    gl.bindVertexArray(T.vao);
    // Layer 0 reads the source, then the features go back and forth between a and b; the last conv writes 'last'.
    var nL = P.layers.length;
    P.passes.forEach(function (ps) {
      var li = ps.layer;
      var inTex = li === 0 ? T.src : (li % 2 ? T.a : T.b);
      var outTex = li === nL - 1 ? T.last : (li % 2 ? T.b : T.a);
      var prog = li === 0 ? state.prog.first : li === nL - 1 ? state.prog.last : state.prog.body;
      runPass(gl, prog, ps, inTex, outTex, w, h);
    });
    // pixel shuffle + input
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb);
    for (var k = 1; k < state.ob; k++) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, null, 0, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, T.out, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    var sp = state.prog.shuf;
    gl.useProgram(sp);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, T.last);
    gl.uniform1i(gl.getUniformLocation(sp, 'uConv'), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, T.src);
    gl.uniform1i(gl.getUniformLocation(sp, 'uSrc'), 1);
    gl.viewport(0, 0, w * UP, h * UP);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, w * UP, h * UP, gl.RGBA, gl.UNSIGNED_BYTE, T.px);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.activeTexture(gl.TEXTURE0);
    return T.px;
  }

  function prepare() {
    var gl = init();
    if (!gl) throw new Error(state.err ? 'zoomsr: ' + state.err : 'WebGL context lost');
    if (!state.weights) throw new Error('zoomsr: weights not loaded');
    if (!state.prog.shuf) {
      state.prog.first = compile(gl, VS, convFS(1, state.ob, true));
      state.prog.body = compile(gl, VS, convFS(16, state.ob, true));
      state.prog.last = compile(gl, VS, convFS(16, state.ob, false));
      state.prog.shuf = compile(gl, VS, SHUF);
    }
    if (!state.packed) pack(gl);
    textures(gl);
    return gl;
  }

  // Reuse one GPU buffer and consume the padded output before the next tile.
  // The 34 spatial convolutions can reach up to 34 source pixels beyond each edge.
  async function stream(rgba, W, H, consume, cancelled, bounds) {
    var gl = prepare(), step = 208, pad = 34;
    var count = 0, done = 0;
    function needed(x,y){
      return !bounds || (x < bounds.right && y < bounds.bottom && x+step > bounds.left && y+step > bounds.top);
    }
    for (var j=0;j<H;j+=step) for (var i=0;i<W;i+=step) if(needed(i,j))count++;
    try {
      for (var y = 0; y < H; y += step) for (var x = 0; x < W; x += step) {
        if(!needed(x,y))continue;
        if (cancelled && cancelled()) throw new DOMException('Stopped', 'AbortError');
        if (gl.isContextLost() || gl !== state.gl) throw new Error('WebGL context lost');
        var left = Math.max(0, x - pad), top = Math.max(0, y - pad);
        var right = Math.min(W, x + step + pad), bottom = Math.min(H, y + step + pad);
        var px = runTile(gl, rgba, W, H, left, top, right, bottom);
        if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('WebGL inference failed');
        consume(px, { x, y, x2: Math.min(x+step,W), y2: Math.min(y+step,H), left, top,
          w: (right-left)*UP, h: (bottom-top)*UP, done: ++done, count });
        if (done < count) await new Promise(resolve => setTimeout(resolve, 0));
      }
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  }

  function run(rgba, W, H, onTile) {
    var gl = prepare();
    var OW = W * UP, OH = H * UP, out = new Uint8ClampedArray(OW * OH * 4), nT = Math.ceil(W / TILE) * Math.ceil(H / TILE), done = 0;
    for (var ty = 0; ty < H; ty += TILE) for (var tx = 0; tx < W; tx += TILE) {
      var x0 = Math.max(0, tx - PAD), y0 = Math.max(0, ty - PAD), x1 = Math.min(W, tx + TILE + PAD), y1 = Math.min(H, ty + TILE + PAD);
      var px = runTile(gl, rgba, W, H, x0, y0, x1, y1, out), tw = (x1 - x0) * UP;
      var cx0 = (tx - x0) * UP, cy0 = (ty - y0) * UP, cw = Math.min(TILE, W - tx) * UP, ch = Math.min(TILE, H - ty) * UP;
      for (var y = 0; y < ch; y++) {
        var s = ((cy0 + y) * tw + cx0) * 4, d = ((ty * UP + y) * OW + tx * UP) * 4;
        out.set(px.subarray(s, s + cw * 4), d);
      }
      done++;
      if (onTile) onTile(done, nT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return out;
  }

  function load(url) {
    if (state.weights) return Promise.resolve();
    if (!state.loading) {
      state.loading = fetch(url).then(function (r) {
        if (!r.ok) throw new Error('zoomsr: ' + r.status);
        return r.arrayBuffer();
      }).then(function (ab) {
        var f = half(new Uint16Array(ab));
        layers(f);
        state.weights = f;
      }).catch(function (e) { state.loading = null; throw e; });
    }
    return state.loading;
  }

  window.ZoomSR = {
    scale: UP,
    available: function () { return !!init() || !!state.worked; },
    error: function () { return state.err; },
    ready: function () { return !!state.weights; },
    load: load,
    stream: stream,
    run: run
  };
})();
