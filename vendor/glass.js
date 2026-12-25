/* 玻璃反光: two networks run on the GPU with WebGL2.
   clean(): what the photo would look like without the glass. Reflection-removal by Katsuya Hyodo (MIT), a DINOv3 ViT-S/16
     (Meta, DINOv3 License; 12 blocks, 384 channels, 6 heads) with a head of dilated convolutions.
   fill():  what could be behind a painted spot. LaMa, big-lama (Apache-2.0, Roman Suvorov et al.), a convolutional network
     whose 18 blocks also look at the whole picture at once through a Fourier transform.
   Weights: glass-refl.bin and glass-fill.bin. 'PFG1', length, JSON [[name, kind, width, height, offset, factor]…].
   Rows are output channels, columns input channels by four times the taps of the kernel. Kinds: n and m = 4 bits a weight,
   with a scale and a zero per output channel, 32 of them to a texel of 128 bits, so that one read brings them all (n: eight
   rows of one column, for the maps; m: four rows of two columns, for the tokens), b = int8, 16 to a texel (four rows of one
   column), h = float16, f = float32.
   Tokens live in textures of 96 texels (384 channels) × one row per token, maps in texture arrays of 4 channels a layer.
   fill() has many maps of many layers. Starting to draw into something else takes time, so its maps are strips: M layers of
   the texture hold the first M layers of the map, below them the next M, and so on. One draw then makes a whole map. */
(function () {
  'use strict';
  var PATCH = 16, C4 = 96, FIRST = 5, BLOCKS = 12, TAKE = [0, 4, 7, 11], IDLE = 45000;
  var st = { gl: null, err: '', file: {}, loading: {}, tex: {}, prog: {}, pool: [], idle: 0, busy: 0, many: 4, mark: null };

  /* ---------- shaders ---------- */
  var VS = '#version 300 es\nvoid main(){vec2 p=vec2(gl_VertexID==1?3.0:-1.0,gl_VertexID==2?3.0:-1.0);gl_Position=vec4(p,0.0,1.0);}';
  var HEAD = '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2D;precision highp usampler2D;precision highp sampler2DArray;\n';
  var ROWS = 'vec4 rows(sampler2D w,int x,int r,vec4 v){return vec4(dot(texelFetch(w,ivec2(x,r),0),v),dot(texelFetch(w,ivec2(x,r+1),0),v),dot(texelFetch(w,ivec2(x,r+2),0),v),dot(texelFetch(w,ivec2(x,r+3),0),v));}\n';
  // The same with weights of 4 bits each: eight rows at once, or four rows for two inputs.
  var BITS = 'vec4 lo(uint s){return vec4((uvec4(s)>>uvec4(12u,8u,4u,0u))&15u);}vec4 hi(uint s){return vec4((uvec4(s)>>uvec4(28u,24u,20u,16u))&15u);}\n' +
    'void rows8(usampler2D w,int x,int r,vec4 v,inout vec4 a,inout vec4 b){uvec4 q=texelFetch(w,ivec2(x,r>>3),0);a+=vec4(dot(lo(q.x),v),dot(hi(q.x),v),dot(lo(q.y),v),dot(hi(q.y),v));b+=vec4(dot(lo(q.z),v),dot(hi(q.z),v),dot(lo(q.w),v),dot(hi(q.w),v));}\n' +
    'vec4 rows2(usampler2D w,int x,int r,vec4 v,vec4 u){uvec4 q=texelFetch(w,ivec2(x,r>>2),0);return vec4(dot(lo(q.x),v)+dot(lo(q.z),u),dot(hi(q.x),v)+dot(hi(q.z),u),dot(lo(q.y),v)+dot(lo(q.w),u),dot(hi(q.y),v)+dot(hi(q.w),u));}\n';
  // And with 8 bits each.
  var BYTES = 'vec4 by(uint s){return vec4(ivec4(s<<24,s<<16,s<<8,s)>>24);}vec4 rows(usampler2D w,int x,int r,vec4 v){uvec4 q=texelFetch(w,ivec2(x,r>>2),0);return vec4(dot(by(q.x),v),dot(by(q.y),v),dot(by(q.z),v),dot(by(q.w),v));}\n';
  var ONE = 'const vec4 one=vec4(1.0);\n';
  // A linear layer on tokens. kind: '' plain, 'gelu', 'res' (added to the tokens before it).
  function linFS(n, kind) {
    return HEAD + 'uniform sampler2D uX,uP,uR;uniform usampler2D uW;out vec4 o;\n' + ONE + BITS +
      (kind === 'gelu' ? 'vec4 erf4(vec4 x){vec4 a=abs(x),t=1.0/(1.0+0.3275911*a);vec4 y=1.0-((((1.061405429*t-1.453152027)*t+1.421413741)*t-0.284496736)*t+0.254829592)*t*exp(-a*a);return sign(x)*y;}\n' : '') +
      'void main(){ivec2 p=ivec2(gl_FragCoord.xy);int r=p.x*4;vec4 a=vec4(0.0),v,u;float t=0.0;\n' +
      'for(int i=0;i<' + n / 2 + ';i++){v=texelFetch(uX,ivec2(2*i,p.y),0);u=texelFetch(uX,ivec2(2*i+1,p.y),0);t+=dot(v+u,one);a+=rows2(uW,i,r,v,u);}\n' +
      'a=a*texelFetch(uP,ivec2(p.x,0),0)+texelFetch(uP,ivec2(p.x,1),0)+t*texelFetch(uP,ivec2(p.x,2),0);\n' +
      (kind === 'gelu' ? 'a=0.5*a*(1.0+erf4(a*0.70710678));\n' : kind === 'res' ? 'a+=texelFetch(uR,p,0);\n' : '') + 'o=a;}';
  }
  var NORM = HEAD + 'uniform sampler2D uX,uP;out vec4 o;\nvoid main(){ivec2 p=ivec2(gl_FragCoord.xy);float m=0.0,s=0.0;\n' +
    'for(int i=0;i<96;i++)m+=dot(texelFetch(uX,ivec2(i,p.y),0),vec4(1.0));m/=384.0;\n' +
    'for(int i=0;i<96;i++){vec4 v=texelFetch(uX,ivec2(i,p.y),0)-m;s+=dot(v,v);}\n' +
    'o=(texelFetch(uX,p,0)-m)*inversesqrt(s/384.0+1e-5)*texelFetch(uP,ivec2(p.x,0),0)+texelFetch(uP,ivec2(p.x,1),0);}';
  // Where a patch lies turns its queries and keys (rotary positions). 16 texels a head: half its channels, then the other half,
  // each with 4 texels for the height and 4 for the width.
  var TURN = HEAD + 'uniform sampler2D uX;uniform ivec2 uG;out vec4 o;\n' +
    'const vec4 per[4]=vec4[4](vec4(1.0,1.3359375,1.78125,2.375),vec4(3.15625,4.21875,5.625,7.5),vec4(10.0,13.3125,17.75,23.75),vec4(31.625,42.25,56.25,75.0));\n' +
    'void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 x=texelFetch(uX,p,0);if(p.y<5||p.x>=192){o=x;return;}\n' +
    'int j=p.x&15,m=j&7,n=p.y-5;bool hi=j>7;vec4 y=texelFetch(uX,ivec2(hi?p.x-8:p.x+8,p.y),0);\n' +
    'float c=m<4?(float(n/uG.x)+0.5)/float(uG.y):(float(n-(n/uG.x)*uG.x)+0.5)/float(uG.x);\n' +
    'vec4 a=6.283185307*(2.0*c-1.0)/per[m&3];o=hi?x*cos(a)+y*sin(a):x*cos(a)-y*sin(a);}';
  // Attention scores: heads side by side, 3 × 2; four keys to a texel across, one query to a row.
  var SCORE = HEAD + 'uniform sampler2D uQ;uniform int uT,uK;out vec4 o;\n' +
    'void main(){ivec2 P=ivec2(gl_FragCoord.xy);int hx=P.x/uK,hy=P.y/uT,b=(hy*3+hx)*16,k=(P.x-hx*uK)*4,q=P.y-hy*uT;vec4 s=vec4(0.0);\n' +
    'for(int d=0;d<16;d++){vec4 v=texelFetch(uQ,ivec2(b+d,q),0);int x=96+b+d;\n' +
    's+=vec4(dot(v,texelFetch(uQ,ivec2(x,k),0)),dot(v,texelFetch(uQ,ivec2(x,min(k+1,uT-1)),0)),dot(v,texelFetch(uQ,ivec2(x,min(k+2,uT-1)),0)),dot(v,texelFetch(uQ,ivec2(x,min(k+3,uT-1)),0)));}\n' +
    'o=s*0.125-20000.0*vec4(greaterThanEqual(ivec4(k,k+1,k+2,k+3),ivec4(uT)));}';
  var STAT = HEAD + 'uniform sampler2D uS;uniform int uK;out vec4 o;\nvoid main(){ivec2 P=ivec2(gl_FragCoord.xy);float m=-30000.0,t=0.0;int x=P.x*uK;\n' +
    'for(int k=0;k<uK;k++){vec4 s=texelFetch(uS,ivec2(x+k,P.y),0);s.xy=max(s.xy,s.zw);m=max(m,max(s.x,s.y));}\n' +
    'for(int k=0;k<uK;k++)t+=dot(exp(texelFetch(uS,ivec2(x+k,P.y),0)-m),vec4(1.0));o=vec4(m,1.0/t,0.0,1.0);}';
  var PROB = HEAD + 'uniform sampler2D uS,uM;uniform int uK;out vec4 o;\nvoid main(){ivec2 P=ivec2(gl_FragCoord.xy);vec4 m=texelFetch(uM,ivec2(P.x/uK,P.y),0);o=exp(texelFetch(uS,P,0)-m.x)*m.y;}';
  // In the first block the scores reach millions, more than a half float holds. They are not stored there but worked out twice.
  var SCORE4 = 'uniform sampler2D uQ;uniform int uT,uK;\nvec4 score(int b,int q,int k){vec4 s=vec4(0.0);for(int d=0;d<16;d++){vec4 v=texelFetch(uQ,ivec2(b+d,q),0);int x=96+b+d;\n' +
    's+=vec4(dot(v,texelFetch(uQ,ivec2(x,k),0)),dot(v,texelFetch(uQ,ivec2(x,min(k+1,uT-1)),0)),dot(v,texelFetch(uQ,ivec2(x,min(k+2,uT-1)),0)),dot(v,texelFetch(uQ,ivec2(x,min(k+3,uT-1)),0)));}\n' +
    'return s*0.125-1e9*vec4(greaterThanEqual(ivec4(k,k+1,k+2,k+3),ivec4(uT)));}\n';
  var STAT1 = HEAD + SCORE4 + 'out vec4 o;\nvoid main(){ivec2 P=ivec2(gl_FragCoord.xy);int hy=P.y/uT,b=(hy*3+P.x)*16,q=P.y-hy*uT;float m=-1e9,t=0.0;\n' +
    'for(int k=0;k<uK;k++){vec4 s=score(b,q,k*4);s.xy=max(s.xy,s.zw);m=max(m,max(s.x,s.y));}\n' +
    'for(int k=0;k<uK;k++)t+=dot(exp(score(b,q,k*4)-m),vec4(1.0));o=vec4(m,1.0/t,0.0,1.0);}';
  var PROB1 = HEAD + SCORE4 + 'uniform sampler2D uM;out vec4 o;\nvoid main(){ivec2 P=ivec2(gl_FragCoord.xy);int hx=P.x/uK,hy=P.y/uT;vec4 m=texelFetch(uM,ivec2(hx,P.y),0);o=exp(score((hy*3+hx)*16,P.y-hy*uT,(P.x-hx*uK)*4)-m.x)*m.y;}';
  var MIX = HEAD + 'uniform sampler2D uA,uQ;uniform int uT,uK;out vec4 o;\nvoid main(){ivec2 p=ivec2(gl_FragCoord.xy);int h=p.x/16,hy=h/3,x=192+p.x,sx=(h-hy*3)*uK,sy=hy*uT+p.y;vec4 a=vec4(0.0);\n' +
    'for(int k=0;k<uK;k++){vec4 w=texelFetch(uA,ivec2(sx+k,sy),0);int r=k*4;\n' +
    'a+=w.x*texelFetch(uQ,ivec2(x,r),0)+w.y*texelFetch(uQ,ivec2(x,min(r+1,uT-1)),0)+w.z*texelFetch(uQ,ivec2(x,min(r+2,uT-1)),0)+w.w*texelFetch(uQ,ivec2(x,min(r+3,uT-1)),0);}o=a;}';
  // Patches of 16 × 16 pixels to tokens; the first five are the network's own.
  var EMBED = HEAD + 'uniform sampler2D uImg,uP,uF;uniform usampler2D uW;uniform ivec2 uG;out vec4 o;\n' + ONE + BITS +
    'void main(){ivec2 p=ivec2(gl_FragCoord.xy);if(p.y<5){o=texelFetch(uF,p,0);return;}\n' +
    'int n=p.y-5;ivec2 g=ivec2(n-(n/uG.x)*uG.x,n/uG.x)*16;vec4 a=vec4(0.0),c,d;float s=0.0;const vec4 m=vec4(0.485,0.456,0.406,0.0),k=vec4(1.0/0.229,1.0/0.224,1.0/0.225,0.0);\n' +
    'for(int t=0;t<256;t+=2){c=(texelFetch(uImg,g+ivec2(t&15,t>>4),0)-m)*k;d=(texelFetch(uImg,g+ivec2((t&15)+1,t>>4),0)-m)*k;s+=dot(c+d,one);a+=rows2(uW,t>>1,p.x*4,c,d);}\n' +
    'o=a*texelFetch(uP,ivec2(p.x,0),0)+texelFetch(uP,ivec2(p.x,1),0)+s*texelFetch(uP,ivec2(p.x,2),0);}';
  // The head's first step: the token maps enlarged to the picture's size, plus the picture itself.
  function enterFS(m) {
    return HEAD + 'uniform sampler2DArray uX;uniform sampler2D uImg,uP;uniform int uO;\n' + outs(m) +
    'vec4 one4(int i){ivec2 p=ivec2(gl_FragCoord.xy);vec3 c=texelFetch(uImg,p,0).rgb;vec4 a=textureLod(uX,vec3(gl_FragCoord.xy/vec2(textureSize(uImg,0)),float(i)),0.0)+texelFetch(uP,ivec2(i,0),0)*c.r+texelFetch(uP,ivec2(i,1),0)*c.g+texelFetch(uP,ivec2(i,2),0)*c.b+texelFetch(uP,ivec2(i,3),0);return max(a,0.2*a);}\n' +
    'void main(){' + each(m, function (i) { return 'o' + i + '=one4(uO+' + i + ');'; }) + '}';
  }
  function each(n, f) { for (var i = 0, s = ''; i < n; i++) s += f(i); return s; }
  function outs(n) { return each(n, function (i) { return 'layout(location=' + i + ') out vec4 o' + i + ';\n'; }); }
  // A layer of a map that is a strip. size: the height of the map, i: which layer.
  function strip(tex, q, i, size) { return 'texelFetch(' + tex + ',ivec3((' + q + ')+ivec2(0,(' + i + ')/' + st.many + '*' + size + '),(' + i + ')%' + st.many + '),0)'; }
  // Where in a strip a pixel is: p in the map, uO the first of the layers made there.
  function place() { return 'ivec2 P=ivec2(gl_FragCoord.xy);int T=P.y/uH;ivec2 p=ivec2(P.x,P.y-T*uH);'; }
  // Up to eight layers of a feature map at once. o: { n: input layers, k: kernel, stride, dil: dilation, pad: 'same' mirrors at the edge,
  // otherwise nothing lies outside, tr: transposed (enlarges twice), tok: the input is tokens, w: the weights' kind,
  // before: a map added before the activation, act: 'relu' | 'leaky' | 'sig', after: a map added after it, m: layers at once,
  // strip: the maps are strips, pairs: real and imaginary parts lie side by side in the input }
  function convFS(o) {
    var kk = o.k * o.k, h = (o.k - 1) / 2, m = o.m || 4, i, s = HEAD + (o.tok ? 'uniform sampler2D uX;' : 'uniform sampler2DArray uX;') +
      'uniform ' + (o.w === 'h' ? '' : 'u') + 'sampler2D uW;uniform sampler2D uP;uniform sampler2DArray uA,uB;uniform ivec2 uIn;uniform int ' + (o.strip ? 'uH' : 'uO') + ';uniform float uM;\n' + ONE + (o.w === 'n' ? BITS : o.w === 'b' ? BYTES : ROWS) + outs(m);
    s += 'void main(){' + (o.strip ? place() + 'int uO=T*' + m + ';' : 'ivec2 p=ivec2(gl_FragCoord.xy);') + 'vec4 v' + each(Math.max(m, 4), function (i) { return ',a' + i + '=vec4(0.0)'; }) + ';float s=0.0;int c=uO*4;\n';
    if (o.tr) s += 'for(int t=0;t<9;t++){ivec2 u=ivec2(t-(t/3)*3,t/3),q=p+1-u;if((q.x&1)==1||(q.y&1)==1)continue;q>>=1;if(q.x>=uIn.x||q.y>=uIn.y)continue;\n';
    else {
      s += 'for(int t=0;t<' + kk + ';t++){ivec2 q=p' + (o.stride === 2 ? '*2' : '') + (o.k > 1 ? '+ivec2(t-(t/' + o.k + ')*' + o.k + '-' + h + ',t/' + o.k + '-' + h + ')*' + (o.dil || 1) : '') + ';\n';
      if (o.k > 1) s += o.pad === 'same' ? 'q=abs(q);q=uIn-1-abs(uIn-1-q);\n' : 'if(q.x<0||q.y<0||q.x>=uIn.x||q.y>=uIn.y)continue;\n';
    }
    s += 'for(int i=0;i<' + o.n + ';i++){v=' + (o.tok ? 'texelFetch(uX,ivec2(i,' + FIRST + '+q.y*uIn.x+q.x),0)' : o.pairs ? strip('uX', 'q', '(i<' + o.n / 2 + '?2*i:2*i-' + (o.n - 1) + ')', 'uIn.y') : o.strip && o.n > 1 ? strip('uX', 'q', 'i', 'uIn.y') : 'texelFetch(uX,ivec3(q,i),0)') + ';' + (o.w === 'n' ? 's+=dot(v,one);' : '') + 'int x=i*' + kk + '+t;\n';
    if (o.w === 'n') for (i = 0; i < Math.max(m, 4); i += 2) s += 'rows8(uW,x,c+' + i * 4 + ',v,a' + i + ',a' + (i + 1) + ');';
    else for (i = 0; i < m; i++) s += 'a' + i + '+=rows(uW,x,c+' + i * 4 + ',v);';
    s += '}}\n';
    for (i = 0; i < m; i++) {
      var y = 'uO+' + i, P = 'texelFetch(uP,ivec2(' + y + ',', same = o.strip ? 'P,' + i : 'p,' + y;
      s += 'v=a' + i + '*' + P + '0),0)+' + P + '1),0)' + (o.w === 'n' ? '+s*' + P + '2),0)' : '') + (o.before ? '+texelFetch(uA,ivec3(' + same + '),0)' : '') + ';\n';
      s += 'o' + i + '=' + (o.act === 'relu' ? 'max(v,0.0)' : o.act === 'leaky' ? 'uM*max(v,0.2*v)' : o.act === 'sig' ? '1.0/(1.0+exp(-v))' : 'v') + (o.after ? '+texelFetch(uB,ivec3(' + same + '),0)' : '') + ';\n';
    }
    return s + '}';
  }
  // The Fourier transform, one direction at a time, straight from its definition: the maps are small (64 or so across).
  // Maps are strips. In the results real and imaginary parts lie side by side: a layer of four real parts, then one with
  // their imaginary parts. m layers come out at once.
  function acrossFS(m) {
    return HEAD + 'uniform sampler2DArray uX;uniform sampler2D uT;uniform int uH,uN;uniform float uM;\n' + outs(m) +
      'void main(){' + place() + 'int c=T*' + m / 2 + ',j=0;vec4 a;vec2 t;' + each(m, function (i) { return 'o' + i + '=vec4(0.0);'; }) + '\n' +
      'for(int n=0;n<uN;n++){t=texelFetch(uT,ivec2(j,0),0).xy;j+=p.x;if(j>=uN)j-=uN;\n' +
      each(m / 2, function (i) { return 'a=' + strip('uX', 'ivec2(n,p.y)', 'c+' + i, 'uH') + ';o' + 2 * i + '+=a*t.x;o' + (2 * i + 1) + '-=a*t.y;\n'; }) + '}\n' +
      each(m, function (i) { return 'o' + i + '*=uM;'; }) + '}';
  }
  // back: what comes in has the real parts of all channels first, then the imaginary ones.
  function downFS(m, back) {
    return HEAD + 'uniform sampler2DArray uX;uniform sampler2D uT;uniform int uH,uN;uniform float uM;\n' + outs(m) +
      'void main(){' + place() + 'int c=T*' + m / 2 + ',j=0;vec4 a,b;vec2 t;' + each(m, function (i) { return 'o' + i + '=vec4(0.0);'; }) + '\n' +
      'for(int n=0;n<uN;n++){t=texelFetch(uT,ivec2(j,0),0).xy;' + (back ? 't.y=-t.y;' : '') + 'j+=p.y;if(j>=uN)j-=uN;\n' +
      each(m / 2, function (i) {
        return 'a=' + strip('uX', 'ivec2(p.x,n)', back ? 'c+' + i : '2*c+' + 2 * i, 'uH') + ';b=' + strip('uX', 'ivec2(p.x,n)', back ? 'c+' + (48 + i) : '2*c+' + (2 * i + 1), 'uH') + ';o' + 2 * i + '+=a*t.x+b*t.y;o' + (2 * i + 1) + '+=b*t.x-a*t.y;\n';
      }) + '}\n' + each(m, function (i) { return 'o' + i + '*=uM;'; }) + '}';
  }
  // Back to pixels; what went in is added.
  function backFS(m) {
    return HEAD + 'uniform sampler2DArray uX,uA;uniform sampler2D uT;uniform int uH,uN,uK;uniform float uM;\n' + outs(m) +
      'void main(){' + place() + 'int c=T*' + 2 * m + ',j=0;vec2 t;' + each(m, function (i) { return 'o' + i + '=vec4(0.0);'; }) + '\n' +
      'for(int k=0;k<uK;k++){t=texelFetch(uT,ivec2(j,0),0).xy*(k==0||2*k==uN?1.0:2.0);j+=p.x;if(j>=uN)j-=uN;\n' +
      each(m, function (i) { return 'o' + i + '+=' + strip('uX', 'ivec2(k,p.y)', 'c+' + 2 * i, 'uH') + '*t.x-' + strip('uX', 'ivec2(k,p.y)', 'c+' + (2 * i + 1), 'uH') + '*t.y;\n'; }) + '}\n' +
      each(m, function (i) { return 'o' + i + '=o' + i + '*uM+texelFetch(uA,ivec3(P,' + i + '),0);'; }) + '}';
  }

  function program(key, src) {
    if (st.prog[key]) return st.prog[key];
    var gl = st.gl;
    function sh(type, text) {
      var x = gl.createShader(type);
      gl.shaderSource(x, text); gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error('glass shader ' + key + ': ' + gl.getShaderInfoLog(x));
      return x;
    }
    var p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, src()));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('glass link ' + key + ': ' + gl.getProgramInfoLog(p));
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
      // Starting to draw into something else takes time, so eight layers are drawn at once where the GPU takes that many.
      st.many = 4;
      if (gl.getParameter(gl.MAX_DRAW_BUFFERS) >= 8 && gl.getParameter(gl.MAX_COLOR_ATTACHMENTS) >= 8) {
        var t = make(8, 8, 8, gl.RGBA16F);
        target(t, run(0, 8, 8));
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) st.many = 8;
        drop([t]);
      }
    } catch (e) {
      st.err = String(e && e.message || e);
      st.gl = null;
    }
    return st.gl;
  }
  function forget() { st.gl = null; st.tex = {}; st.prog = {}; st.pool = []; st.err = ''; st.mark = null; }
  // Textures: { t, w, h, n (layers, 0 = a plain 2D texture), f (format), fb (its framebuffers) }. Work textures go back to a pool.
  function make(w, h, n, f, type, format, data) {
    var gl = st.gl, k = n ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(k, t);
    if (n) gl.texStorage3D(k, 1, f, w, h, n); else gl.texStorage2D(k, 1, f, w, h);
    var filter = n ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(k, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(k, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(k, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(k, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (data) { gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(k, 0, 0, 0, w, h, format, type, data); }
    return { t: t, w: w, h: h, n: n || 0, f: f, fb: {} };
  }
  function get(w, h, n, f) {
    f = f || st.gl.RGBA16F;
    for (var i = 0; i < st.pool.length; i++) { var x = st.pool[i]; if (x.w === w && x.h === h && x.n === (n || 0) && x.f === f) return st.pool.splice(i, 1)[0]; }
    return make(w, h, n, f);
  }
  // A map of n layers as a strip.
  function strips(w, h, n) { return get(w, h * Math.ceil(n / st.many), Math.min(st.many, n)); }
  function give() { for (var i = 0; i < arguments.length; i++) if (arguments[i]) st.pool.push(arguments[i]); }
  function drop(list) { list.forEach(function (x) { Object.keys(x.fb).forEach(function (k) { st.gl.deleteFramebuffer(x.fb[k]); }); st.gl.deleteTexture(x.t); }); }
  // What is drawn next goes into these layers of a texture array, or into a plain texture.
  function target(x, layers) {
    var gl = st.gl, key = layers ? layers.join() : 'all', f = x.fb[key];
    if (f) { gl.bindFramebuffer(gl.FRAMEBUFFER, f); return; }
    f = x.fb[key] = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    if (!layers) { gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x.t, 0); return; }
    gl.drawBuffers(layers.map(function (l, k) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, x.t, 0, l); return gl.COLOR_ATTACHMENT0 + k; }));
  }
  function weight(which, name) {
    var key = which + '/' + name;
    if (st.tex[key]) return st.tex[key];
    var gl = st.gl, F = st.file[which], e = F.map[name], w = e[2], h = e[3], ab = F.data, at = F.base + e[4], n = w * h * 4;
    return st.tex[key] = e[1] === 'h' ? make(w, h, 0, gl.RGBA16F, gl.HALF_FLOAT, gl.RGBA, new Uint16Array(ab, at, n))
      : e[1] === 'f' ? make(w, h, 0, gl.RGBA32F, gl.FLOAT, gl.RGBA, new Float32Array(ab, at, n))
      : make(w, h, 0, gl.RGBA32UI, gl.UNSIGNED_INT, gl.RGBA_INTEGER, new Uint32Array(ab, at, n));
  }
  // Draws one pass into dst, for texture arrays into the given layers. ins: { uniform: texture },
  // nums: { uniform: whole number, [x, y] or { f: number } }.
  function pass(key, src, dst, ins, nums, layers) {
    var gl = st.gl, P = program(key, src), unit = 0;
    gl.bindVertexArray(st.vao);
    target(dst, dst.n ? layers : null);
    gl.useProgram(P.p);
    Object.keys(ins).forEach(function (u) {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(ins[u].n ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, ins[u].t);
      gl.uniform1i(loc(P, u), unit++);
    });
    Object.keys(nums || {}).forEach(function (u) { var v = nums[u]; if (Array.isArray(v)) gl.uniform2i(loc(P, u), v[0], v[1]); else if (typeof v === 'object') gl.uniform1f(loc(P, u), v.f); else gl.uniform1i(loc(P, u), v); });
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, dst.w, dst.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function run(l, n, m) { for (var a = [], i = l; i < Math.min(n, l + m); i++) a.push(i); return a; }
  // Lets the page breathe, and waits until the GPU has done all but the last part of what it was given, so that it is never
  // without work. Otherwise a slow one gets a queue of many seconds, the screen stands still, and after 30 seconds without
  // an answer iOS takes the graphics away.
  function breathe() {
    var gl = st.gl, mark = st.mark, since = performance.now();
    st.mark = st.blind ? null : gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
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
  function readTexture(t, type, out) {
    var gl = st.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb);
    if (t.n) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t.t, 0, 0); else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.t, 0);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, t.w, t.h, gl.RGBA, type, out);
    return out;
  }
  function conv(which, name, x, w, h, o, a, b, more) {
    var e = st.file[which].map[name], out = (o.strip ? strips : get)(w, h, o.out);
    o.w = e[1]; o.m = Math.min(st.many, o.out);
    var key = 'conv' + [o.n, o.k, o.stride || 1, o.dil || 1, o.pad || '', o.tr ? 1 : 0, o.tok ? 1 : 0, o.w, o.before ? 1 : 0, o.act || '', o.after ? 1 : 0, o.m, o.strip ? 1 : 0, o.pairs ? 1 : 0].join('_');
    var ins = { uX: x, uW: weight(which, name), uP: weight(which, name + '.p') };
    if (a) ins.uA = a;
    if (b) ins.uB = b;
    if (o.strip) pass(key, function () { return convFS(o); }, out, ins, Object.assign({ uH: h, uIn: o.strip }, more), run(0, o.m, o.m));
    else for (var l = 0; l < o.out; l += o.m) pass(key, function () { return convFS(o); }, out, ins, Object.assign({ uO: l, uIn: o.tok ? [w, h] : [x.w, x.h] }, more), run(l, o.out, o.m));
    return out;
  }
  function turns(n) {
    for (var a = new Float32Array(n * 4), i = 0; i < n; i++) { a[4 * i] = Math.cos(2 * Math.PI * i / n); a[4 * i + 1] = Math.sin(2 * Math.PI * i / n); }
    return make(n, 1, 0, st.gl.RGBA32F, st.gl.FLOAT, st.gl.RGBA, a);
  }

  /* ---------- a run ---------- */
  // iOS can take the graphics context away, when memory is short or the app was in the background. It then starts again
  // with a new one, after a pause if that one is lost as well.
  async function safely(which, job, opt) {
    opt = opt || {};
    for (var again = 0; ; again++) {
      var gl = init(), made = [];
      try {
        if (!gl) throw Object.assign(new Error('glass: ' + (st.err || 'unavailable')), { lost: st.gone });
        if (!st.file[which]) throw new Error('glass: weights not loaded');
        clearTimeout(st.idle); st.busy++;
        var lost = function () { return gl !== st.gl || gl.isContextLost(); };
        var rest = async function () { await breathe(); if (opt.cancelled && opt.cancelled()) throw new DOMException('Stopped', 'AbortError'); if (lost()) throw new Error('WebGL context lost'); };
        try {
          var out = await job(gl, made, rest);
          if (gl.getError() !== gl.NO_ERROR || lost()) throw new Error('glass: WebGL inference failed');
          return out;
        } catch (e) {
          if (e.name !== 'AbortError' && lost()) e.lost = true;
          throw e;
        } finally {
          st.busy--;
          if (!lost()) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); drop(made); drop(st.pool); st.pool = []; if (st.mark) gl.deleteSync(st.mark); st.mark = null; }
          if (!st.busy) st.idle = setTimeout(release, IDLE);
        }
      } catch (e) {
        if (!e.lost || again === 3) throw e;
        forget();
        if (again) await new Promise(function (r) { setTimeout(r, 1500 * again); });
      }
    }
  }
  // px: RGBA bytes, w × h, both multiples of 16. Gives the photo without the glass as floats, RGBA.
  function clean(px, w, h, opt) {
    opt = opt || {};
    return safely('refl', async function (gl, made, rest) {
      var gw = w / PATCH, gh = h / PATCH, T = gw * gh + FIRST, K = Math.ceil(T / 4), W = function (n) { return weight('refl', n); };
      var img = make(w, h, 0, gl.RGBA8, gl.UNSIGNED_BYTE, gl.RGBA, new Uint8Array(px.buffer, px.byteOffset, w * h * 4)); made.push(img);
      var lin = function (name, x, n, out, kind, res) {
        var ins = { uX: x, uW: W(name), uP: W(name + '.p') };
        if (res) ins.uR = res;
        pass('lin' + n + kind, function () { return linFS(n, kind); }, out, ins);
        return out;
      };
      if (!st.f32) throw new Error('glass: no 32-bit render targets');
      var full = gl.RGBA32F, x = get(C4, T, 0, full), y, z, b, i, mix = null, m2;
      pass('embed', function () { return EMBED; }, x, { uImg: img, uW: W('patch'), uP: W('patch.p'), uF: W('first') }, { uG: [gw, gh] });
      var score = get(3 * K, 2 * T), prob = get(3 * K, 2 * T), stat = get(3, 2 * T, 0, full);
      for (b = 0; b < BLOCKS; b++) {
        var B = 'b' + b + '.', f = b ? gl.RGBA16F : full, nrm = get(C4, T, 0, f), raw = get(3 * C4, T, 0, f), qkv = get(3 * C4, T, 0, f), at = get(C4, T);
        pass('norm', function () { return NORM; }, nrm, { uX: x, uP: W(B + 'n1') });
        lin(B + 'qkv', nrm, 96, raw, '');
        pass('turn', function () { return TURN; }, qkv, { uX: raw }, { uG: [gw, gh] });
        if (b) {
          pass('score', function () { return SCORE; }, score, { uQ: qkv }, { uT: T, uK: K });
          pass('stat', function () { return STAT; }, stat, { uS: score }, { uK: K });
          pass('prob', function () { return PROB; }, prob, { uS: score, uM: stat }, { uK: K });
        } else {
          pass('stat1', function () { return STAT1; }, stat, { uQ: qkv }, { uT: T, uK: K });
          pass('prob1', function () { return PROB1; }, prob, { uQ: qkv, uM: stat }, { uT: T, uK: K });
        }
        pass('mix', function () { return MIX; }, at, { uA: prob, uQ: qkv }, { uT: T, uK: K });
        y = lin(B + 'proj', at, 96, get(C4, T), 'res', x);
        give(x, raw, qkv, at);
        await rest();
        pass('norm', function () { return NORM; }, nrm, { uX: y, uP: W(B + 'n2') });
        z = lin(B + 'fc1', nrm, 96, get(4 * C4, T), 'gelu');
        x = lin(B + 'fc2', z, 384, get(C4, T), 'res', y);
        give(y, z, nrm);
        i = TAKE.indexOf(b);
        if (i >= 0) { m2 = conv('refl', 'mix' + i, x, gw, gh, { n: 96, k: 1, tok: true, before: i > 0, out: 16 }, mix); give(mix); mix = m2; }
        if (opt.progress) opt.progress((b + 1) / (BLOCKS + 8));
        await rest();
      }
      give(x); drop([score, prob, stat]);
      x = get(w, h, 16);
      for (i = 0; i < 16; i += st.many) pass('enter', function () { return enterFS(st.many); }, x, { uX: mix, uImg: img, uP: W('pic') }, { uO: i }, run(i, 16, st.many));
      give(mix);
      for (b = 0; b < 8; b++) {
        y = conv('refl', 'h' + b, x, w, h, { n: 16, k: 3, dil: [1, 2, 4, 8, 16, 32, 64, 1][b], act: 'leaky', after: true, out: 16 }, null, x, { uM: { f: st.file.refl.map['h' + b][5] } });
        give(x); x = y;
        if (opt.progress) opt.progress((BLOCKS + b + 1) / (BLOCKS + 8));
        await rest();
      }
      y = conv('refl', 'last', x, w, h, { n: 16, k: 1, out: 1 });
      var out = readTexture(y, gl.FLOAT, new Float32Array(w * h * 4));
      give(x, y);
      return out;
    }, opt);
  }
  // px: RGBA bytes, w × h, both multiples of 8; hole: 1 where something is to be made up. Gives RGBA bytes for the whole
  // picture; around the hole they are close to what was there.
  function fill(px, hole, w, h, opt) {
    opt = opt || {};
    return safely('fill', async function (gl, made, rest) {
      var a4 = new Uint8Array(w * h * 4), i, j, w8 = w / 8, h8 = h / 8, k8 = (w8 >> 1) + 1, M = st.many, all = run(0, M, M);
      for (i = 0, j = 0; i < w * h; i++, j += 4) { if (hole[i]) a4[j + 3] = 255; else { a4[j] = px[j]; a4[j + 1] = px[j + 1]; a4[j + 2] = px[j + 2]; } }
      var img = make(w, h, 1, gl.RGBA8); made.push(img);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, a4);
      var tw = turns(w8), th = turns(h8), sw = { f: 1 / Math.sqrt(w8) }, sh = { f: 1 / Math.sqrt(h8) }; made.push(tw, th);
      // from: what size the map that goes in has, one of these
      var S1 = [w, h], S2 = [w / 2, h / 2], S4 = [w / 4, h / 4], S8 = [w8, h8], SK = [k8, h8];
      function layer(name, x, from, to, o, a, b) { o.strip = from; return conv('fill', name, x, to[0], to[1], o, a, b); }
      var x = layer('in', img, S1, S1, { n: 1, k: 7, pad: 'same', act: 'relu', out: 16 }), y, l, g;
      await rest();
      y = layer('d1', x, S1, S2, { n: 16, k: 3, stride: 2, pad: 'same', act: 'relu', out: 32 }); give(x); await rest();
      x = layer('d2', y, S2, S4, { n: 32, k: 3, stride: 2, pad: 'same', act: 'relu', out: 64 }); give(y); await rest();
      l = layer('d3l', x, S4, S8, { n: 64, k: 3, stride: 2, pad: 'same', act: 'relu', out: 32 });
      g = layer('d3g', x, S4, S8, { n: 64, k: 3, stride: 2, pad: 'same', act: 'relu', out: 96 }); give(x); await rest();
      for (var b = 0; b < 18; b++) {
        var l0 = l, g0 = g;
        for (var s = 1; s < 3; s++) {
          var q = 'r' + b + '.' + s + '.', end = s === 2;
          var a = layer(q + 'a', g, S8, S8, { n: 96, k: 1, act: 'relu', out: 48 }), f1 = strips(k8, h8, 96), f2 = strips(k8, h8, 96), t;
          pass('across', function () { return acrossFS(M); }, f1, { uX: a, uT: tw }, { uH: h8, uN: w8, uM: sw }, all);
          pass('down', function () { return downFS(M); }, f2, { uX: f1, uT: th }, { uH: h8, uN: h8, uM: sh }, all);
          t = layer(q + 'f', f2, SK, SK, { n: 96, k: 1, act: 'relu', out: 96, pairs: true });
          pass('up', function () { return downFS(M, true); }, f1, { uX: t, uT: th }, { uH: h8, uN: h8, uM: sh }, all);
          var sum = strips(w8, h8, 48);
          pass('back', function () { return backFS(M); }, sum, { uX: f1, uA: a, uT: tw }, { uH: h8, uN: w8, uK: k8, uM: sw }, all);
          give(f1, f2, t, a);
          await rest();
          var p1 = layer(q + 'll', l, S8, S8, { n: 32, k: 3, pad: 'same', out: 32 });
          var nl = layer(q + 'gl', g, S8, S8, { n: 96, k: 3, pad: 'same', before: true, act: 'relu', after: end, out: 32 }, p1, end ? l0 : null);
          var p2 = layer(q + 'b', sum, S8, S8, { n: 48, k: 1, out: 96 });
          var ng = layer(q + 'lg', l, S8, S8, { n: 32, k: 3, pad: 'same', before: true, act: 'relu', after: end, out: 96 }, p2, end ? g0 : null);
          give(p1, p2, sum);
          if (l !== l0) give(l, g);
          l = nl; g = ng;
          await rest();
        }
        give(l0, g0);
        if (opt.progress) opt.progress((b + 1) / 20);
      }
      // Both parts one after the other: 512 channels.
      x = strips(w8, h8, 128);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, st.fb);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, x.t);
      for (i = 0; i < 2 * M; i++) {
        var from = i < M ? l : g;
        gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, from.t, 0, i % M);
        gl.readBuffer(gl.COLOR_ATTACHMENT0);
        gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, i < M ? 0 : l.h, i % M, 0, 0, w8, from.h);
      }
      drop([l, g]); drop(st.pool); st.pool = [];
      y = layer('u1', x, S8, S4, { n: 128, k: 3, tr: true, act: 'relu', out: 64 }); give(x); await rest();
      x = layer('u2', y, S4, S2, { n: 64, k: 3, tr: true, act: 'relu', out: 32 }); give(y); await rest();
      y = layer('u3', x, S2, S1, { n: 32, k: 3, tr: true, act: 'relu', out: 16 }); give(x); await rest();
      x = layer('out', y, S1, S1, { n: 16, k: 7, pad: 'same', act: 'sig', out: 1 });
      var out = readTexture(x, gl.FLOAT, new Float32Array(w * h * 4));
      give(x, y);
      if (opt.progress) opt.progress(1);
      return out;
    }, opt);
  }
  // The weights leave the GPU and the page's memory after a while without use; the next photo loads them again from the cache.
  function release() {
    if (st.busy) return;
    if (st.gl) { drop(Object.keys(st.tex).map(function (k) { return st.tex[k]; })); drop(st.pool); }
    st.tex = {}; st.pool = []; st.file = {}; st.loading = {};
  }

  function parse(ab) {
    var v = new DataView(ab), size = { n: 16, m: 16, b: 16, h: 8, f: 16 };
    if (ab.byteLength < 8 || v.getUint32(0, false) !== 0x50464731) throw new Error('glass: not a weight file');
    var n = v.getUint32(4, true), map = {}, last = 0;
    JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 8, n))).forEach(function (e) { map[e[0]] = e; last = Math.max(last, e[4] + e[2] * e[3] * size[e[1]]); });
    if (8 + n + last > ab.byteLength) throw new Error('glass: weight file cut short');
    return { data: ab, base: 8 + n, map: map };
  }
  // which: 'refl' or 'fill'; from: () => Promise<ArrayBuffer>, so the page decides where the file comes from.
  function load(which, from) {
    if (st.file[which]) return Promise.resolve();
    if (!st.loading[which]) {
      st.loading[which] = Promise.resolve().then(from).then(function (ab) { st.file[which] = parse(ab); clearTimeout(st.idle); st.idle = setTimeout(release, IDLE); })
        .catch(function (e) { delete st.loading[which]; throw e; });
    }
    return st.loading[which];
  }

  /* ---------- what is done with the results ---------- */
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  // Mean over (2r + 1)² pixels, cut off at the edges.
  function mean(a, w, h, r) {
    var t = new Float32Array(w * h), o = new Float32Array(w * h), x, y, s, n;
    for (y = 0; y < h; y++) {
      var row = y * w;
      for (s = 0, n = 0, x = 0; x < Math.min(r, w); x++) { s += a[row + x]; n++; }
      for (x = 0; x < w; x++) { if (x + r < w) { s += a[row + x + r]; n++; } if (x - r > 0) { s -= a[row + x - r - 1]; n--; } t[row + x] = s / n; }
    }
    for (x = 0; x < w; x++) {
      for (s = 0, n = 0, y = 0; y < Math.min(r, h); y++) { s += t[y * w + x]; n++; }
      for (y = 0; y < h; y++) { if (y + r < h) { s += t[(y + r) * w + x]; n++; } if (y - r > 0) { s -= t[(y - r - 1) * w + x]; n--; } o[y * w + x] = s / n; }
    }
    return o;
  }
  function widen(m, w, h, r) {
    var o = new Uint8Array(w * h), t = new Uint8Array(w * h), x, y, k;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) if (m[y * w + x]) for (k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) t[y * w + k] = 1;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) if (t[y * w + x]) for (k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) o[k * w + x] = 1;
    return o;
  }
  // Values known where k is 1 spread smoothly into the rest: averaged to ever smaller maps, then handed back down.
  function spread(maps, k, w, h) {
    if (w < 2 && h < 2) return;
    var W = Math.max(1, w + 1 >> 1), H = Math.max(1, h + 1 >> 1), K = new Float32Array(W * H), M = maps.map(function () { return new Float32Array(W * H); }), x, y, i, j, n = maps.length, c;
    for (y = 0, i = 0; y < h; y++) for (x = 0; x < w; x++, i++) if (k[i]) { j = (y >> 1) * W + (x >> 1); K[j] += k[i]; for (c = 0; c < n; c++) M[c][j] += maps[c][i] * k[i]; }
    for (j = 0; j < K.length; j++) if (K[j]) { for (c = 0; c < n; c++) M[c][j] /= K[j]; K[j] = Math.min(1, K[j]); }
    spread(M, K, W, H);
    for (y = 0, i = 0; y < h; y++) for (x = 0; x < w; x++, i++) {
      if (k[i] >= 1) continue;
      var u = Math.max(0, x / 2 - 0.25), v = Math.max(0, y / 2 - 0.25), x0 = u | 0, y0 = v | 0, x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1), fx = u - x0, fy = v - y0;
      for (c = 0; c < n; c++) {
        var m = M[c], q = (m[y0 * W + x0] * (1 - fx) + m[y0 * W + x1] * fx) * (1 - fy) + (m[y1 * W + x0] * (1 - fx) + m[y1 * W + x1] * fx) * fy;
        maps[c][i] = maps[c][i] * k[i] + q * (1 - k[i]);
      }
    }
    for (i = 0; i < k.length; i++) k[i] = 1;
  }
  // How much light the glass added, from the photo (px) and the photo without it (out), as a map that is smooth except
  // where the photo has edges: added = a · brightness + b, plus its colour c. Lamps and other bright spots stay as they
  // are: the network often takes them for reflections, and nothing can be seen behind them anyway. found: how much it is
  // on average.
  function veil(px, out, w, h) {
    var seen = new Uint8ClampedArray(w * h * 4);
    for (var i = 0; i < seen.length; i++) seen[i] = 255 * out[i];
    return veilMaps(px, seen, w, h, null);
  }
  // The same map with the painted spots (mask: W × H, 1 = painted) left out and filled from around them, so that a sign
  // which is gone does not leave its light or its colour behind.
  function veilAround(v, mask, W, H) {
    var m = new Uint8Array(v.w * v.h), x, y;
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) if (mask[y * W + x]) m[Math.min(v.h - 1, y * v.h / H | 0) * v.w + Math.min(v.w - 1, x * v.w / W | 0)] = 1;
    return veilMaps(v.px, v.out, v.w, v.h, Float32Array.from(widen(m, v.w, v.h, 4), function (p) { return 1 - p; }));
  }
  // keep: null, or 1 for the pixels that count.
  function veilMaps(px, out, w, h, keep) {
    var n = w * h, F = function () { return new Float32Array(n); }, Y = F(), D = F(), C = [F(), F(), F()], YD = F(), YY = F(), i, j, c, x, y, found = 0;
    for (i = 0, j = 0; i < n; i++, j += 4) Y[i] = (0.2126 * px[j] + 0.7152 * px[j + 1] + 0.0722 * px[j + 2]) / 255;
    for (y = 0, i = 0, j = 0; y < h; y++) for (x = 0; x < w; x++, i++, j += 4) {
      var top = 0;
      for (var v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) for (var u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) top = Math.max(top, Y[v * w + u]);
      var t = clamp((top - 0.62) / 0.3, 0, 1), hold = 1 - t * t * (3 - 2 * t), d = [0, 0, 0];
      for (c = 0; c < 3; c++) d[c] = hold * clamp((px[j + c] - out[j + c]) / 255, 0, 1);
      D[i] = 0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2];
      for (c = 0; c < 3; c++) C[c][i] = d[c] - D[i];
      YD[i] = Y[i] * D[i]; YY[i] = Y[i] * Y[i]; found += D[i] / n;
    }
    var r = Math.max(2, Math.round(Math.max(w, h) * 0.0094)), near = keep && mean(keep, w, h, r), known = keep && near.map(function (k) { return k > 1e-4 ? 1 : 0; }), wide = keep && mean(known, w, h, r);
    // Means over the pixels that count: the first time those of keep, after that all that have a value.
    function soft(m, first) {
      if (!keep) return mean(m, w, h, r);
      var use = first ? keep : known, by = first ? near : wide, o = mean(m.map(function (q, k) { return q * use[k]; }), w, h, r);
      for (var k = 0; k < n; k++) o[k] = by[k] > 1e-4 ? o[k] / by[k] : 0;
      return o;
    }
    var mY = soft(Y, true), mD = soft(D, true), mYD = soft(YD, true), mYY = soft(YY, true), a = F(), b = F();
    for (i = 0; i < n; i++) { a[i] = (mYD[i] - mY[i] * mD[i]) / (mYY[i] - mY[i] * mY[i] + 4e-4); b[i] = mD[i] - a[i] * mY[i]; }
    var maps = [soft(a), soft(b)].concat(C.map(function (m) { return soft(soft(soft(m, true))); }));
    if (keep) spread(maps, known.slice(), w, h);
    return { w: w, h: h, px: px, out: out, found: found, maps: maps };
  }
  // Takes it off RGBA bytes of the photo at any size; amount 0…1.
  function lift(d, w, h, v, amount) {
    var M = v.maps, vw = v.w, vh = v.h, x, y, i, c, X0 = new Int32Array(w), X1 = new Int32Array(w), FX = new Float32Array(w), row = M.map(function () { return new Float32Array(vw); }), k = amount / 255, m = [0, 0, 0, 0, 0];
    for (x = 0; x < w; x++) { var u = clamp((x + 0.5) * vw / w - 0.5, 0, vw - 1); X0[x] = u | 0; X1[x] = Math.min(vw - 1, X0[x] + 1); FX[x] = u - X0[x]; }
    for (y = 0, i = 0; y < h; y++) {
      var q = clamp((y + 0.5) * vh / h - 0.5, 0, vh - 1), y0 = q | 0, y1 = Math.min(vh - 1, y0 + 1), fy = q - y0;
      for (c = 0; c < 5; c++) for (x = 0; x < vw; x++) row[c][x] = M[c][y0 * vw + x] * (1 - fy) + M[c][y1 * vw + x] * fy;
      for (x = 0; x < w; x++, i += 4) {
        for (c = 0; c < 5; c++) m[c] = row[c][X0[x]] + (row[c][X1[x]] - row[c][X0[x]]) * FX[x];
        var R = d[i], G = d[i + 1], B = d[i + 2], add = Math.max(0, m[0] * (0.2126 * R + 0.7152 * G + 0.0722 * B) / 255 + m[1]);
        d[i] = Math.max(R * 0.12, R - 255 * amount * (add + m[2])); d[i + 1] = Math.max(G * 0.12, G - 255 * amount * (add + m[3])); d[i + 2] = Math.max(B * 0.12, B - 255 * amount * (add + m[4]));
      }
    }
  }

  // mask: W × H, 1 = painted. What was painted close together is made up in one go. Each group: { x, y, w, h: the part of
  // the photo the network gets to see, nw, nh: the size it sees it at, at most `most` pixels, own: its cells of the grid }.
  function plan(mask, W, H, most) {
    var L = Math.max(W, H), s = Math.max(1, Math.floor(L / 400)), gw = Math.ceil(W / s), gh = Math.ceil(H / s), cell = new Int32Array(gw * gh), x, y, i, j, list = [];
    for (y = 0, i = 0; y < H; y++) for (x = 0; x < W; x++, i++) if (mask[i]) cell[(y / s | 0) * gw + (x / s | 0)] = -1;
    for (i = 0; i < cell.length; i++) {
      if (cell[i] !== -1) continue;
      var id = list.length + 1, q = [i], b = [gw, gh, 0, 0], n = 0;
      cell[i] = id;
      while (q.length) {
        j = q.pop(); x = j % gw; y = (j - x) / gw; n++;
        b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x + 1), Math.max(b[3], y + 1)];
        for (var v = Math.max(0, y - 1); v <= Math.min(gh - 1, y + 1); v++) for (var u = Math.max(0, x - 1); u <= Math.min(gw - 1, x + 1); u++) if (cell[v * gw + u] === -1) { cell[v * gw + u] = id; q.push(v * gw + u); }
      }
      list.push(view({ ids: [id], b: [b[0] * s, b[1] * s, Math.min(W, b[2] * s), Math.min(H, b[3] * s)], n: n * s * s }));
    }
    // What the network sees reaches past the painted part by a bit more than half its width; k: how much smaller it sees it.
    function view(g) {
      var m = Math.max(0.035 * L, 0.6 * Math.sqrt(g.n)), b = g.b;
      g.v = [Math.max(0, Math.floor(b[0] - m)), Math.max(0, Math.floor(b[1] - m)), Math.min(W, Math.ceil(b[2] + m)), Math.min(H, Math.ceil(b[3] + m))];
      var w = g.v[2] - g.v[0], h = g.v[3] - g.v[1];
      g.k = Math.min(1, Math.sqrt(most / (w * h)), 1024 / Math.max(w, h));
      return g;
    }
    // Two groups become one if the network then still sees them almost as well.
    for (var again = true; again;) {
      again = false;
      for (i = 0; i < list.length && !again; i++) for (j = i + 1; j < list.length && !again; j++) {
        var A = list[i], B = list[j], U = view({ ids: A.ids.concat(B.ids), b: [Math.min(A.b[0], B.b[0]), Math.min(A.b[1], B.b[1]), Math.max(A.b[2], B.b[2]), Math.max(A.b[3], B.b[3])], n: A.n + B.n });
        if (U.k >= 0.85 * Math.min(A.k, B.k)) { list[i] = U; list.splice(j, 1); again = true; }
      }
    }
    return list.map(function (g) {
      var w = g.v[2] - g.v[0], h = g.v[3] - g.v[1];
      return { x: g.v[0], y: g.v[1], w: w, h: h, nw: Math.max(64, Math.round(w * g.k / 8) * 8), nh: Math.max(64, Math.round(h * g.k / 8) * 8), ids: g.ids, cell: cell, gw: gw, s: s };
    });
  }
  // The painted share of every small pixel of a group's view, all groups or only its own.
  function shrink(mask, W, g, own) {
    var o = new Float32Array(g.nw * g.nh), n = new Uint32Array(g.nw * g.nh), x, y;
    for (y = 0; y < g.h; y++) {
      var Y = y + g.y, r = Math.min(g.nh - 1, y * g.nh / g.h | 0) * g.nw;
      for (x = 0; x < g.w; x++) {
        var X = x + g.x, i = r + Math.min(g.nw - 1, x * g.nw / g.w | 0);
        n[i]++;
        if (mask[Y * W + X] && (!own || g.ids.indexOf(g.cell[(Y / g.s | 0) * g.gw + (X / g.s | 0)]) >= 0)) o[i]++;
      }
    }
    // Views smaller than the network's least size are enlarged: pixels nothing fell on take their neighbour's value.
    for (y = 0; y < g.nh; y++) for (x = 0; x < g.nw; x++) { var a = y * g.nw + x; if (n[a]) o[a] /= n[a]; else o[a] = x && n[a - 1] ? o[a - 1] : y ? o[a - g.nw] : 0; if (!n[a]) n[a] = 1; }
    return o;
  }
  // Makes one group up. px: its view as RGBA bytes, nw × nh. Gives { x, y, w, h (parts of the photo), pw, ph, rgb, a }:
  // what goes there, and how much of it (a) covers the photo.
  async function patch(px, mask, W, H, g, opt) {
    var nw = g.nw, nh = g.nh, n = nw * nh, all = shrink(mask, W, g, false), own = shrink(mask, W, g, true), hole = new Uint8Array(n), mine = new Uint8Array(n), i, j, c, x, y;
    for (i = 0; i < n; i++) { hole[i] = all[i] > 0.02 ? 1 : 0; mine[i] = own[i] > 0.02 ? 1 : 0; }
    hole = widen(hole, nw, nh, 1); mine = widen(mine, nw, nh, 1);
    var raw = await window.GlassNet.fill(px, hole, nw, nh, opt);
    // Around the hole the network's picture is known to be a little off, mostly in colour. That difference, spread into
    // the hole, is taken off again, so nothing shows where the made-up part begins.
    var off = [0, 1, 2].map(function () { return new Float32Array(n); }), k = new Float32Array(n), kn, m;
    for (i = 0, j = 0; i < n; i++, j += 4) if (!hole[i]) { k[i] = 1; for (c = 0; c < 3; c++) off[c][i] = px[j + c] / 255 - raw[j + c]; }
    kn = mean(k, nw, nh, 3);
    off = off.map(function (o) { m = mean(o, nw, nh, 3); for (var i = 0; i < n; i++) m[i] = k[i] ? m[i] / Math.max(kn[i], 1e-6) : 0; return m; });
    spread(off, k, nw, nh);
    var soft = mean(mean(Float32Array.from(widen(mine, nw, nh, 1)), nw, nh, 1), nw, nh, 1), x0 = nw, y0 = nh, x1 = 0, y1 = 0;
    for (y = 0, i = 0; y < nh; y++) for (x = 0; x < nw; x++, i++) if (soft[i] > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); }
    var pw = Math.max(0, x1 - x0), ph = Math.max(0, y1 - y0), rgb = new Float32Array(pw * ph * 3), a = new Float32Array(pw * ph);
    for (y = 0; y < ph; y++) for (x = 0; x < pw; x++) {
      i = (y + y0) * nw + x + x0; j = y * pw + x;
      a[j] = mine[i] ? 1 : hole[i] ? 0 : soft[i];
      for (c = 0; c < 3; c++) rgb[j * 3 + c] = hole[i] ? clamp(raw[i * 4 + c] + off[c][i], 0, 1) : px[i * 4 + c] / 255;
    }
    return { x: (g.x + x0 * g.w / nw) / W, y: (g.y + y0 * g.h / nh) / H, w: pw * g.w / nw / W, h: ph * g.h / nh / H, pw: pw, ph: ph, rgb: rgb, a: a };
  }
  // Which of the network's pixels lie under n pixels of the photo starting at `from`, with cubic weights.
  function taps(from, n, start, size, count) {
    var at = new Int32Array(n * 4), w = new Float32Array(n * 4);
    for (var i = 0; i < n; i++) {
      var u = (from + i + 0.5 - start) / size * count - 0.5, f = Math.floor(u), t = u - f;
      var q = [((-0.5 * t + 1) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1, ((-1.5 * t + 2) * t + 0.5) * t, (0.5 * t - 0.5) * t * t];
      for (var k = 0; k < 4; k++) { at[i * 4 + k] = clamp(f - 1 + k, 0, count - 1); w[i * 4 + k] = q[k]; }
    }
    return { at: at, w: w };
  }
  // Puts a patch into a picture of W × H pixels. read(x, y, w, h) gives { data: RGBA bytes }, write(it, x, y) takes it back.
  // A made-up part is smoother than the photo around it, so it gets as much fine grain as there is there.
  function paint(read, write, W, H, q) {
    var X = Math.max(0, Math.floor(q.x * W)), Y = Math.max(0, Math.floor(q.y * H)), w = Math.min(W, Math.ceil((q.x + q.w) * W)) - X, h = Math.min(H, Math.ceil((q.y + q.h) * H)) - Y;
    if (w < 1 || h < 1 || !q.pw) return;
    var tx = taps(X, w, q.x * W, q.w * W, q.pw), pw = q.pw, line = new Float32Array(pw * 3), al = new Float32Array(pw), out = new Float32Array(w * 3), cover = new Float32Array(w);
    function row(y, plain) {
      var ty = taps(Y + y, 1, q.y * H, q.h * H, q.ph), x, k, c, i;
      line.fill(0); al.fill(0);
      var v = clamp((Y + y + 0.5 - q.y * H) / (q.h * H) * q.ph - 0.5, 0, q.ph - 1), v0 = v | 0, v1 = Math.min(q.ph - 1, v0 + 1);
      for (k = 0; k < 4; k++) { var o = ty.at[k] * pw * 3, z = ty.w[k]; for (i = 0; i < pw * 3; i++) line[i] += q.rgb[o + i] * z; }
      for (x = 0; x < pw; x++) al[x] = q.a[v0 * pw + x] + (q.a[v1 * pw + x] - q.a[v0 * pw + x]) * (v - v0);
      for (x = 0; x < w; x++) {
        var t0 = tx.at[x * 4], t1 = tx.at[x * 4 + 1], t2 = tx.at[x * 4 + 2], t3 = tx.at[x * 4 + 3], w0 = tx.w[x * 4], w1 = tx.w[x * 4 + 1], w2 = tx.w[x * 4 + 2], w3 = tx.w[x * 4 + 3];
        for (c = 0; c < 3; c++) out[x * 3 + c] = line[t0 * 3 + c] * w0 + line[t1 * 3 + c] * w1 + line[t2 * 3 + c] * w2 + line[t3 * 3 + c] * w3;
        var u = clamp((X + x + 0.5 - q.x * W) / (q.w * W) * pw - 0.5, 0, pw - 1), u0 = u | 0;
        cover[x] = al[u0] + (al[Math.min(pw - 1, u0 + 1)] - al[u0]) * (u - u0);
      }
    }
    // The grain: how far brightness strays from the mean of its neighbours, in the photo around the patch and in the patch.
    function stray(get, sw, sh, use) {
      var v = [], x, y;
      for (y = 1; y < sh - 1; y += 1) for (x = 1 + y % 2; x < sw - 1; x += 2) if (use(x, y)) v.push(Math.abs(get(x, y) - (get(x - 1, y) + get(x + 1, y) + get(x, y - 1) + get(x, y + 1)) / 4));
      if (v.length < 60) return -1;
      v.sort(function (a, b) { return a - b; });
      return v[v.length >> 1] * 1.4826 / 1.118; // the median of |x| of a normal spread; the 5 pixels' own noise
    }
    var around = [], inside = [], side = 96, spots = [[0.5, 0], [0.5, 1], [0, 0.5], [1, 0.5]];
    spots.forEach(function (s) {
      var pad = side >> 1, bx = clamp(Math.round(X + s[0] * w - pad), 0, Math.max(0, W - side)), by = clamp(Math.round(Y + s[1] * h - pad), 0, Math.max(0, H - side)), bw = Math.min(side, W), bh = Math.min(side, H), id = read(bx, by, bw, bh).data;
      var free = function (x, y) { x += bx; y += by; if (x < X || y < Y || x >= X + w || y >= Y + h) return true; var u = clamp((x + 0.5 - q.x * W) / (q.w * W) * pw, 0, pw - 1) | 0, v = clamp((y + 0.5 - q.y * H) / (q.h * H) * q.ph, 0, q.ph - 1) | 0; return q.a[v * pw + u] === 0; };
      var r = stray(function (x, y) { var i = (y * bw + x) * 4; return 0.2126 * id[i] + 0.7152 * id[i + 1] + 0.0722 * id[i + 2]; }, bw, bh, free);
      if (r >= 0) around.push(r);
    });
    var mw = Math.min(w, 160), mh = Math.min(h, 160), mx = w - mw >> 1, my = h - mh >> 1, mid = new Float32Array(mw * mh), y, x, c;
    for (y = 0; y < mh; y++) { row(y + my); for (x = 0; x < mw; x++) mid[y * mw + x] = 255 * (0.2126 * out[(x + mx) * 3] + 0.7152 * out[(x + mx) * 3 + 1] + 0.0722 * out[(x + mx) * 3 + 2]); }
    var had = Math.max(0, stray(function (x, y) { return mid[y * mw + x]; }, mw, mh, function () { return true; }));
    around.sort(function (a, b) { return a - b; });
    var want = around.length ? around[around.length - 1 >> 1] : 0, grain = Math.min(7, Math.sqrt(Math.max(0, want * want - had * had)));
    for (var top = 0; top < h; top += 256) {
      var hh = Math.min(256, h - top), id = read(X, Y + top, w, hh), d = id.data, seed = 1 + (top + Y) * 7919 | 0;
      for (y = 0; y < hh; y++) {
        row(y + top);
        for (x = 0; x < w; x++) {
          var i = (y * w + x) * 4, a = cover[x];
          if (a <= 0) continue;
          var g = 0;
          if (grain) { seed = Math.imul(seed, 1103515245) + 12345 | 0; var r1 = (seed >>> 8 & 4095) / 4096; seed = Math.imul(seed, 1103515245) + 12345 | 0; var r2 = (seed >>> 8 & 4095) / 4096; seed = Math.imul(seed, 1103515245) + 12345 | 0; g = (r1 + r2 + (seed >>> 8 & 4095) / 4096 - 1.5) * 2 * grain; }
          for (c = 0; c < 3; c++) d[i + c] = d[i + c] + (255 * out[x * 3 + c] + g - d[i + c]) * a;
        }
      }
      write(id, X, Y + top);
    }
  }

  window.GlassNet = {
    // One that worked and is gone for the moment comes back.
    available: function () { return !!init() || !!st.worked; },
    error: function () { return st.err; },
    ready: function (which) { return !!st.file[which]; },
    load: load, clean: clean, fill: fill, release: release,
    veil: veil, veilAround: veilAround, lift: lift, plan: plan, patch: patch, paint: paint, spread: spread
  };
})();
