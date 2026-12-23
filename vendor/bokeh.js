/* 散景: a lens blur worked out from a depth map, on the GPU with WebGL2.
   The photo is cut into layers by how large a point of light becomes there (its circle of confusion). Every layer is
   blurred in linear light with the shape of the aperture, using only its own pixels, and the layers are put back
   together from far to near. So what is sharp keeps clean edges, its colours do not bleed into the background, and
   something near the lens spreads over what is behind it, as with a real lens.
   Bokeh.available() checks for WebGL2 with float render targets.
   Bokeh.apply(rgba, w, h, depth, o) changes rgba in place. depth: { w, h, data } from 0 (far) to 1 (near), any size, and
   optionally hand: { w, h, data, far }, RGBA bytes of what was painted by hand: red moves a place into the focus, green
   sends it to the depth far.
   o: { focus: 0..1, lo, hi: the depths that stay sharp around it, f: f-number, light: 0..1 brighter light spots, blades:
   0 or 6, near: blur what is in front of the focus too, scale: 0..1 less blur for a scene with little depth, key: a name
   for this photo and size, so moving a slider reuses the edges found before, paint: another RGBA picture of the same size
   to blur in place of rgba, which then only shows where the edges are, linear: its values are light already }
   Bokeh.sharp(rgba, w, h, depth, o, color) returns { w, h, data }: the colour where the photo stays sharp, clear elsewhere. */
(function () {
  'use strict';
  var WORK = 1600, R1 = 1.5, STEP = 1.4, MAXR = 0.034, KNEE = 0.06, STRIP = 512, PAD = 8, IDLE = 60000;
  var st = { gl: null, err: '', prog: {}, pool: [], keep: null, idle: 0 };

  var VS = '#version 300 es\nvoid main(){vec2 p=vec2(gl_VertexID==1?3.0:-1.0,gl_VertexID==2?3.0:-1.0);gl_Position=vec4(p,0.0,1.0);}';
  var HEAD = '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2D;\n' +
    'uniform vec2 uSize;\n#define XY ivec2(gl_FragCoord.xy)\n#define UV (gl_FragCoord.xy/uSize)\n' +
    // Reads a picture at its own size. Plain texture() asks the neighbouring pixels which size is needed, and in a place
    // that not all of them come to, some graphics chips then give the others nothing at all.
    '#define tex(s,p) textureLod(s,p,0.0)\n' +
    'float luma(vec3 c){return dot(c,vec3(0.2126,0.7152,0.0722));}\n' +
    'vec3 lin(vec3 c){return mix(c/12.92,pow((c+0.055)/1.055,vec3(2.4)),step(0.04045,c));}\n' +
    'vec3 enc(vec3 c){c=clamp(c,0.0,1.0);return mix(c*12.92,1.055*pow(c,vec3(1.0/2.4))-0.055,step(0.0031308,c));}\n';
  // uLens: focus, largest radius in pixels of the working copy, and from where to where it is sharp. The blur grows with
  // the distance from the focus, as in a lens, once a depth is outside the sharp range. Radius > 0 in front of the focus.
  var LENS = 'uniform vec4 uLens;uniform int uPlain;\nvec3 dec(vec3 c){return uPlain==1?c:lin(c);}\n' +
    'float coc(float d){float e=max(max(uLens.z-d,d-uLens.w),0.0),t=min(e*' + (1 + KNEE).toFixed(2) + '/(e+' + KNEE.toFixed(2) + '),1.0);return uLens.y*(d-uLens.x)*t*t;}\n' +
    'float lev(float r){return log2(max(r,0.001)/' + R1.toFixed(2) + ')/log2(' + STEP.toFixed(2) + ');}\n' +
    // At the edge of hair two depths share a pixel. x: the nearer one, y: the farther one, z: the share of the nearer.
    // d: the depth of the pixel, and the nearest and farthest around it, which are never halfway between the two.
    'vec3 pair(vec3 d,vec4 t){bool m=2.0*d.x>=t.r+t.g;return t.a<=0.0?vec3(d.xx,1.0):vec3(m?mix(d.x,d.y,t.a):t.r,m?t.g:mix(d.x,d.z,t.a),mix(m?1.0:0.0,t.b,t.a));}\n';
  // What a colour says about the share of the nearer depth, as far as something near (or far) is close by.
  var SHARE = 'vec4 share(vec3 c,vec4 f,vec4 r){float k=clamp(dot(f.rgb,c)+f.a,0.0,1.0);return vec4(r.rg,(1.0-(1.0-k)*smoothstep(0.02,0.2,1.0-r.b))*smoothstep(0.02,0.2,r.b),r.a);}\n';
  var SRC = {
    // Box average of the photo; and its brightness only.
    shrink: 'uniform sampler2D uI;uniform vec2 uFrom;out vec4 o;void main(){vec2 b=uFrom/uSize;ivec2 n=ivec2(ceil(b));vec3 a=vec3(0.0);vec2 g=floor(gl_FragCoord.xy)*b;\n' +
      'for(int j=0;j<n.y;j++)for(int i=0;i<n.x;i++)a+=texelFetch(uI,min(ivec2(g+(vec2(i,j)+0.5)*b/vec2(n)),ivec2(uFrom)-1),0).rgb;o=vec4(a/float(n.x*n.y),1.0);}',
    grey: 'uniform sampler2D uI;out vec4 o;void main(){o=vec4(luma(tex(uI,UV).rgb));}',
    // Smallest or largest value in a line of 15 pixels.
    ends: 'uniform sampler2D uX;uniform ivec2 uDir;uniform float uSign;out vec4 o;void main(){float m=-9.0;ivec2 s=ivec2(uSize)-1;for(int i=-7;i<=7;i++)m=max(m,uSign*texelFetch(uX,clamp(XY+uDir*i,ivec2(0),s),0).r);o=vec4(uSign*m);}',
    // The depth map enlarged along the photo's own edges: nearby depths count when their colour matches.
    edges: 'uniform sampler2D uI,uC,uD;uniform vec2 uLow;out vec4 o;void main(){vec3 p=texelFetch(uI,XY,0).rgb;vec2 s=UV*uLow-0.5;ivec2 b=ivec2(floor(s+0.5));float n=0.0,w=1e-8,a=9.0,z=-9.0;\n' +
      'for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){ivec2 q=clamp(b+ivec2(i,j),ivec2(0),ivec2(uLow)-1);float d=texelFetch(uD,q,0).r;vec3 c=texelFetch(uC,q,0).rgb-p;vec2 e=vec2(b+ivec2(i,j))-s;\n' +
      'float g=exp(-dot(e,e)/2.42),t=g*exp(-dot(c,c)/0.0098)+1e-6*g;n+=t*d;w+=t;a=min(a,d);z=max(z,d);}o=vec4(n/w,a,z,1.0);}',
    // Once more among each pixel's own neighbours, then depths halfway across an edge are pushed to one side of it.
    settle: 'uniform sampler2D uI,uA;out vec4 o;void main(){vec3 p=tex(uI,(gl_FragCoord.xy+0.5)/uSize).rgb;float n=0.0,w=1e-8;ivec2 m=ivec2(uSize)-1;\n' +
      'for(int j=-3;j<=3;j++)for(int i=-3;i<=3;i++){vec2 e=vec2(i,j);vec3 c=tex(uI,(gl_FragCoord.xy+0.5+e)/uSize).rgb-p;float t=exp(-dot(e,e)/8.0-dot(c,c)/0.0072);n+=t*texelFetch(uA,clamp(XY+ivec2(i,j),ivec2(0),m),0).r;w+=t;}\n' +
      'vec4 a=texelFetch(uA,XY,0);float d=n/w,r=a.z-a.y,s=smoothstep(0.3,0.7,(d-a.y)/max(r,1e-6))*r+a.y;o=vec4(mix(d,s,smoothstep(0.05,0.15,r)));}',
    // What was painted by hand: red into the focus, green to the back.
    hand: 'uniform sampler2D uX,uHand;uniform vec2 uTo;out vec4 o;void main(){float d=texelFetch(uX,XY,0).r;vec2 m=smoothstep(0.3,0.7,tex(uHand,UV).rg);o=vec4(mix(mix(d,min(d,uTo.y),m.y),uTo.x,m.x));}',
    // The depth itself, the nearest one and the farthest one within two pixels.
    around: 'uniform sampler2D uX;out vec4 o;void main(){vec2 m=vec2(-9.0,9.0);ivec2 s=ivec2(uSize)-1;for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){float v=texelFetch(uX,clamp(XY+ivec2(i,j),ivec2(0),s),0).r;m=vec2(max(m.x,v),min(m.y,v));}o=vec4(texelFetch(uX,XY,0).r,m,1.0);}',
    // Largest and smallest depth in blocks of the working copy, then in a line of blocks.
    block: 'uniform sampler2D uX;uniform vec2 uFrom;out vec4 o;void main(){vec2 k=uFrom/uSize,m=vec2(-9.0,9.0);ivec2 a=ivec2(floor(floor(gl_FragCoord.xy)*k)),b=min(ivec2(ceil((floor(gl_FragCoord.xy)+1.0)*k)),ivec2(uFrom));for(int j=a.y;j<b.y;j++)for(int i=a.x;i<b.x;i++){float v=texelFetch(uX,ivec2(i,j),0).r;m=vec2(max(m.x,v),min(m.y,v));}o=vec4(m,0.0,1.0);}',
    span: 'uniform sampler2D uX;uniform ivec2 uDir;uniform int uN;out vec4 o;void main(){vec2 m=vec2(-9.0,9.0);ivec2 s=ivec2(uSize)-1;for(int i=-uN;i<=uN;i++){vec2 v=texelFetch(uX,clamp(XY+uDir*i,ivec2(0),s),0).rg;m=vec2(max(m.x,v.x),min(m.y,v.y));}o=vec4(m,0.0,1.0);}',
    // Hair and fur: where two depths meet, how much of the nearer one is in a pixel follows from its colour. In the window
    // around each point the straight line that best explains near and far by colour is fitted (a guided filter, He et al.
    // 2010); it varies slowly, so a small picture of it will do, and it can be used on the photo at any size.
    // b: the depth close by on the near side and on the far side, how much of what is close by is near, and how far the
    // colours can be trusted.
    fit: 'uniform sampler2D uI,uX,uSpan;uniform vec2 uFrom;uniform float uStep;layout(location=0) out vec4 a;layout(location=1) out vec4 b;void main(){vec2 r=texelFetch(uSpan,XY,0).rg;a=vec4(0.0,0.0,0.0,0.5);b=vec4(r,0.5,0.0);if(r.x-r.y<0.05)return;\n' +
      'ivec2 l=ivec2(uFrom)-1;vec2 B=UV*uFrom;vec3 M=vec3(0.0),Q=vec3(0.0),D=vec3(0.0),O=vec3(0.0),c0=texelFetch(uI,min(ivec2(B),l),0).rgb;float W=0.0,P=0.0,V=0.0;vec4 G=vec4(1e-5*r,1e-5,1e-5);\n' +
      'for(int j=-6;j<=6;j++)for(int i=-6;i<=6;i++){ivec2 q=clamp(ivec2(floor(B+uStep*vec2(i,j))),ivec2(0),l);float e=float(i*i+j*j),w=exp(-e/26.0),g=exp(-e/4.5);vec2 s=tex(uSpan,(vec2(q)+0.5)/uFrom).rg;float k=s.x-s.y,z=texelFetch(uX,q,0).r,p=k<0.1?0.5:smoothstep(0.35,0.65,(z-s.y)/k);\n' +
      'vec3 c=texelFetch(uI,q,0).rgb-c0;W+=w;P+=w*p;V+=w*p*p;G+=g*vec4(p*z,(1.0-p)*z,p,1.0-p);M+=w*c;Q+=w*p*c;D+=w*c*c;O+=w*c.xxy*c.yzz;}\n' +
      'P/=W;V=V/W-P*P;M/=W;Q=Q/W-P*M;D=D/W-M*M+1e-4;O=O/W-M.xxy*M.yzz;vec3 n=inverse(mat3(D.x,O.x,O.y,O.x,D.y,O.z,O.y,O.z,D.z))*Q;a=vec4(n,P-dot(n,M+c0));\n' +
      'G.xy/=G.zw;b=vec4(G.xy,G.z/(G.z+G.w),smoothstep(0.08,0.16,G.x-G.y)*smoothstep(0.25,0.55,dot(n,Q)/max(V,0.01)));}',
    // The two depths, the share of the nearer one, and how much of an edge there is at all.
    matte: SHARE + 'uniform sampler2D uI,uFit,uRim;out vec4 o;void main(){o=share(texelFetch(uI,XY,0).rgb,tex(uFit,UV),tex(uRim,UV));}',
    // One layer: its colours (premultiplied) and its share of each pixel; b: the share of this layer and all farther
    // (in front of the focus: all nearer) ones. Background mixed with something nearer is left out.
    take: LENS + 'uniform sampler2D uP,uD,uH,uM;uniform vec2 uFrom;uniform float uLevel,uLight;uniform int uNear,uN;layout(location=0) out vec4 a;layout(location=1) out vec4 b;\n' +
      'void main(){vec2 k=uFrom/uSize,g=floor(gl_FragCoord.xy)*k;ivec2 m=ivec2(uFrom)-1;vec4 A=vec4(0.0);float F=0.0,z=uNear==1?1.0:-1.0;\n' +
      'for(int j=0;j<uN;j++)for(int i=0;i<uN;i++){vec2 P=g+(vec2(i,j)+0.5)*k/float(uN);ivec2 q=min(ivec2(P),m);vec3 d=texelFetch(uD,q,0).rgb,e=pair(d,texelFetch(uM,q,0));\n' +
      'vec2 r=z*vec2(coc(e.x),coc(e.y));if(max(r.x,r.y)<=0.0)continue;vec2 u=vec2(lev(r.x),lev(r.y))-uLevel,c=vec2(e.z,1.0-e.z)*step(vec2(1e-6),r);\n' +
      'if(uNear==0)c*=(1.0-smoothstep(0.04,0.12,d.g-e.xy))*vec2(1.0,1.0-smoothstep(0.02,0.35,e.z));F+=dot(clamp(u+1.0,0.0,1.0),c);float t=dot(max(vec2(0.0),1.0-abs(u)),c);if(t<=0.0)continue;\n' +
      'vec3 s=texelFetch(uP,q,0).rgb;float y=luma(s),h=smoothstep(0.88,0.99,y)*smoothstep(0.15,0.5,y-tex(uH,P/uFrom).r);A+=vec4(dec(s)*(1.0+uLight*h),1.0)*t;}\n' +
      'float n=float(uN*uN);a=A/n;b=vec4(F/n);}',
    blur: 'uniform sampler2D uA,uB;uniform float uR;uniform int uN,uBlades;layout(location=0) out vec4 a;layout(location=1) out vec4 b;\n' +
      'float len(vec2 v){if(uBlades==0)return length(v);v=abs(v);return max(v.y,v.x*0.8660254+v.y*0.5)*1.0996;}\n' +
      'void main(){ivec2 m=ivec2(uSize)-1;vec4 A=vec4(0.0);float F=0.0,W=0.0;for(int y=-uN;y<=uN;y++)for(int x=-uN;x<=uN;x++){float w=min(uR+0.5-len(vec2(x,y)),1.0);if(w<=0.0)continue;\n' +
      'ivec2 q=XY+ivec2(x,y);if(q.x<0||q.y<0||q.x>m.x||q.y>m.y)continue;A+=w*texelFetch(uA,q,0);F+=w*texelFetch(uB,q,0).r;W+=w;}a=A/W;b=vec4(F/W);}',
    layFar: 'uniform sampler2D uA,uB;out vec4 o;void main(){vec4 A=tex(uA,UV);float F=tex(uB,UV).r;o=vec4(A.rgb/max(A.a,1e-6),clamp(A.a/max(F,1e-6),0.0,1.0)*smoothstep(0.0,0.02,F));}',
    layNear: 'uniform sampler2D uA,uB;out vec4 o;void main(){vec4 A=tex(uA,UV);float F=tex(uB,UV).r,a=clamp(F,0.0,1.0)*smoothstep(0.02,0.2,A.a/max(F,1e-6));o=vec4(A.rgb/max(A.a,1e-6)*a,a);}',
    // Colours to spread into places a layer hides: the background (uNear 0), or everything behind the foreground (1).
    seed: LENS + 'uniform sampler2D uP,uD,uM;uniform vec2 uFrom;uniform int uNear;out vec4 o;void main(){vec2 k=uFrom/uSize,g=floor(gl_FragCoord.xy)*k;ivec2 m=ivec2(uFrom)-1;vec4 A=vec4(0.0);\n' +
      'for(int j=0;j<6;j++)for(int i=0;i<6;i++){ivec2 q=min(ivec2(g+(vec2(i,j)+0.5)*k/6.0),m);vec3 d=texelFetch(uD,q,0).rgb,e=pair(d,texelFetch(uM,q,0));float h=smoothstep(0.02,0.35,e.z);\n' +
      'float w=uNear==1?1.0-max(smoothstep(1.0,3.0,coc(d.g)),h*smoothstep(1.0,3.0,coc(e.x))):dot(vec2(e.z,1.0-h)*(1.0-smoothstep(0.04,0.12,d.g-e.xy)),vec2(smoothstep(0.5,2.0,-coc(e.x)),smoothstep(0.5,2.0,-coc(e.y))));A+=vec4(dec(texelFetch(uP,q,0).rgb),1.0)*w;}o=A/36.0;}',
    spread: 'uniform sampler2D uA;uniform float uTop;out vec4 o;void main(){vec4 a=vec4(0.0);float k=1.0;for(float l=0.0;l<=uTop;l+=1.0){a+=textureLod(uA,UV,l)*k;k*=0.02;}o=vec4(a.rgb/max(a.a,1e-12),1.0);}',
    // Where it stays sharp, for showing it while painting.
    tint: LENS + 'uniform sampler2D uD;uniform vec4 uColor;out vec4 o;void main(){float s=0.0;for(int i=0;i<4;i++){float d=tex(uD,UV+(vec2(float(i&1),float(i>>1))-0.5)*0.5/uSize).r;s+=1.0-smoothstep(0.01,0.06,max(uLens.z-d,d-uLens.w));}o=vec4(uColor.rgb,uColor.a*s*0.25);}',
    // The finished picture, strip by strip at full size.
    finish: LENS + SHARE + 'uniform sampler2D uS,uI,uD,uFit,uRim,uBg,uFr,uFill;uniform vec2 uOut,uFrom;uniform float uTop,uScale;uniform int uPad,uGuide,uFront;out vec4 o;\n' +
      'float keen(float r){return r>0.0?1.0:clamp(-lev(-r),0.0,1.0);}\n' +
      'float near4(vec2 P,vec3 p){vec2 s=P/uOut*uFrom-0.5;ivec2 b=ivec2(floor(s)),m=ivec2(uFrom)-1;float n=0.0,w=1e-9;for(int j=-1;j<=2;j++)for(int i=-1;i<=2;i++){ivec2 q=clamp(b+ivec2(i,j),ivec2(0),m);vec2 e=vec2(b+ivec2(i,j))-s;\n' +
      'vec3 c=texelFetch(uI,q,0).rgb-p;float g=exp(-dot(e,e)/1.2),t=g*exp(-dot(c,c)/0.0072)+1e-6*g;n+=t*texelFetch(uD,q,0).r;w+=t;}return n/w;}\n' +
      'void main(){ivec2 p=XY+ivec2(0,uPad);vec2 P=vec2(gl_FragCoord.x,gl_FragCoord.y+uTop),uv=P/uOut;vec4 s0=texelFetch(uS,p,0);float d=uGuide==1?near4(P,s0.rgb):tex(uD,uv).r,r=coc(d),a=abs(r),sh=0.0;\n' +
      'if(uGuide==1)sh=clamp(-lev(a),0.0,1.0);else for(int i=0;i<4;i++)sh+=0.25*clamp(-lev(abs(coc(tex(uD,(P+vec2(float(i&1)-0.5,float(i>>1)-0.5)*0.6)/uOut).r))),0.0,1.0);\n' +
      'vec4 N=uFront==1?tex(uFr,uv):vec4(0.0),t=share(uGuide==1?s0.rgb:tex(uI,uv).rgb,tex(uFit,uv),tex(uRim,uv));if(r>0.0)sh=1.0;float cover=smoothstep(3.0,7.0,r);\n' +
      'if(t.a>0.0){vec3 e=pair(vec3(d,tex(uD,uv).gb),t);float rn=coc(e.x),k=smoothstep(0.03,0.6,e.z);sh=mix(sh,mix(keen(coc(e.y)),keen(rn),k),t.a);if(t.a*k>0.4)a=min(a,abs(rn));cover=max(cover,smoothstep(0.02,0.35,e.z)*smoothstep(3.0,7.0,rn));}\n' +
      'float ro=min(a*uScale,' + (PAD - 1) + '.0);if(sh>=1.0&&ro<0.5&&N.a<0.002&&cover*float(uFront)<=0.0){o=s0;return;}\n' +
      'vec3 S=dec(s0.rgb);if(ro>=0.5&&sh>0.0&&r<3.0+4.0*float(1-uFront)){vec4 A=vec4(0.0);int n=int(ceil(ro));for(int y=-n;y<=n;y++)for(int x=-n;x<=n;x++){float w=min(ro+0.5-length(vec2(x,y)),1.0);if(w<=0.0)continue;\n' +
      'ivec2 q=p+ivec2(x,y);if(q.x<0||q.x>=int(uOut.x)||P.y+float(y)<0.0||P.y+float(y)>=uOut.y)continue;float e=tex(uD,(P+vec2(x,y))/uOut).r-d;w*=1.0-smoothstep(0.03,0.1,abs(e));A+=vec4(dec(texelFetch(uS,q,0).rgb),1.0)*w;}if(A.a>0.0)S=A.rgb/A.a;}\n' +
      'vec3 c=sh<1.0?mix(tex(uBg,uv).rgb,S,sh):S;if(uFront==1){if(cover>0.0)c=mix(c,tex(uFill,uv).rgb,cover);c=c*(1.0-N.a)+N.rgb;}\n' +
      'float z=fract(52.9829189*fract(dot(P,vec2(0.06711056,0.00583715))));o=vec4((uPlain==1?c:enc(c))+(z-0.5)/255.0,s0.a);}'
  };

  function program(key) {
    if (st.prog[key]) return st.prog[key];
    var gl = st.gl, p = gl.createProgram();
    [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, HEAD + SRC[key]]].forEach(function (s) {
      var x = gl.createShader(s[0]);
      gl.shaderSource(x, s[1]); gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error('bokeh shader ' + key + ': ' + gl.getShaderInfoLog(x));
      gl.attachShader(p, x);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('bokeh link ' + key + ': ' + gl.getProgramInfoLog(p));
    return st.prog[key] = { p: p, u: {} };
  }
  // Nothing on the GPU can be used any more; the next call starts with a new context.
  function forget() { st.gl = null; st.prog = {}; st.pool = []; st.keep = null; st.err = ''; }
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
      if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('no float render targets');
      if (gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096) throw new Error('GPU limits');
      c.addEventListener('webglcontextlost', function (e) { e.preventDefault(); if (st.gl === gl) forget(); });
      st.gl = gl; st.vao = gl.createVertexArray(); st.fb = gl.createFramebuffer(); st.worked = true; st.err = '';
    } catch (e) {
      st.err = String(e && e.message || e);
      st.gl = null;
    }
    return st.gl;
  }
  function make(w, h, f, mip) {
    var gl = st.gl, t = gl.createTexture(), n = mip ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, n, f, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_NEAREST : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { t: t, w: w, h: h, f: f, mip: !!mip, levels: n };
  }
  function get(w, h, f, mip) {
    f = f || st.gl.RGBA16F;
    for (var i = 0; i < st.pool.length; i++) { var x = st.pool[i]; if (x.w === w && x.h === h && x.f === f && x.mip === !!mip) return st.pool.splice(i, 1)[0]; }
    return make(w, h, f, mip);
  }
  function give() { for (var i = 0; i < arguments.length; i++) if (arguments[i]) st.pool.push(arguments[i]); }
  function drop(list) { list.forEach(function (x) { if (x) st.gl.deleteTexture(x.t); }); }
  function fill(t, format, type, data, w, h) {
    var gl = st.gl;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w || t.w, h || t.h, format, type, data);
    return t;
  }
  // out: a texture, two textures, or null for the framebuffer that is bound. ins: textures by name; vals: numbers, [2] or [4] floats; ints by a leading '#'.
  function pass(key, out, ins, vals, blend, view) {
    var gl = st.gl, P = program(key), unit = 0, list = Array.isArray(out) ? out : [out];
    gl.bindVertexArray(st.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb);
    for (var k = 0; k < 2; k++) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, list[k] ? list[k].t : null, 0);
    gl.drawBuffers(list.length > 1 ? [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1] : [gl.COLOR_ATTACHMENT0]);
    gl.useProgram(P.p);
    function at(n) { if (!(n in P.u)) P.u[n] = gl.getUniformLocation(P.p, n); return P.u[n]; }
    Object.keys(ins).forEach(function (n) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, ins[n].t); gl.uniform1i(at(n), unit++); });
    Object.keys(vals || {}).forEach(function (n) {
      var v = vals[n], i = n.charAt(0) === '#', u = at(i ? n.slice(1) : n);
      if (Array.isArray(v)) { if (i) gl.uniform2i(u, v[0], v[1]); else if (v.length === 4) gl.uniform4f(u, v[0], v[1], v[2], v[3]); else gl.uniform2f(u, v[0], v[1]); }
      else if (i) gl.uniform1i(u, v); else gl.uniform1f(u, v);
    });
    var w = view ? view[0] : list[0].w, h = view ? view[1] : list[0].h;
    gl.uniform2f(at('uSize'), w, h);
    if (blend) { gl.enable(gl.BLEND); gl.blendFunc(blend === 'over' ? gl.ONE : gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); } else gl.disable(gl.BLEND);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  }
  function clear(t) {
    var gl = st.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + 1, gl.TEXTURE_2D, null, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.t, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  }
  // Average of blocks, for a copy small enough to work on.
  function reduce(d, w, h, W, H) {
    var out = new Uint8Array(W * H * 4), acc = new Float32Array(W * 3), cnt = new Float32Array(W), cx = new Int32Array(w), x, y, i, p, row = 0, c;
    for (x = 0; x < w; x++) cx[x] = Math.min(W - 1, Math.floor(x * W / w));
    function flush() { for (var j = 0, q = row * W * 4; j < W; j++, q += 4) { c = cnt[j] || 1; out[q] = acc[j * 3] / c + 0.5; out[q + 1] = acc[j * 3 + 1] / c + 0.5; out[q + 2] = acc[j * 3 + 2] / c + 0.5; out[q + 3] = 255; } acc.fill(0); cnt.fill(0); }
    for (y = 0; y < h; y++) {
      var r = Math.min(H - 1, Math.floor(y * H / h));
      if (r !== row) { flush(); row = r; }
      for (x = 0, p = y * w * 4; x < w; x++, p += 4) { i = cx[x]; acc[i * 3] += d[p]; acc[i * 3 + 1] += d[p + 1]; acc[i * 3 + 2] += d[p + 2]; cnt[i]++; }
    }
    flush();
    return out;
  }
  // The working copy, the depth along its edges and the local floor of brightness: the same for any lens setting.
  function prepare(d, w, h, depth, o, job) {
    var gl = st.gl, k = st.keep, hand = depth.hand, key = o.key ? o.key + (hand ? '|' + o.focus.toFixed(4) : '') : '';
    if (k && key && k.key === key && k.depth === depth.data && k.hand === (hand && hand.data)) { job.small = k.small; return k; }
    if (k) { drop([k.I, k.D, k.H, k.M, k.F, k.E]); st.keep = null; }
    var s = Math.min(1, WORK / Math.max(w, h)), W = Math.max(1, Math.round(w * s)), H = Math.max(1, Math.round(h * s));
    var small = job.small || (job.small = s < 1 ? reduce(d, w, h, W, H) : new Uint8Array(d.buffer, d.byteOffset, w * h * 4).slice());
    var I = fill(make(W, H, gl.RGBA8), gl.RGBA, gl.UNSIGNED_BYTE, small);
    var low = make(depth.w, depth.h, gl.R32F), half = new Float32Array(depth.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    fill(low, gl.RED, gl.FLOAT, half);
    var C = get(depth.w, depth.h, gl.RGBA8), a = get(W, H), b = get(W, H, gl.R16F), D = make(W, H, gl.RGBA16F);
    pass('shrink', C, { uI: I }, { uFrom: [W, H] });
    pass('edges', a, { uI: I, uC: C, uD: low }, { uLow: [depth.w, depth.h] });
    pass('settle', b, { uI: I, uA: a });
    if (hand) {
      var by = fill(make(hand.w, hand.h, gl.RGBA8), gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(hand.data.buffer, hand.data.byteOffset, hand.w * hand.h * 4)), b2 = get(W, H, gl.R16F);
      pass('hand', b2, { uX: b, uHand: by }, { uTo: [o.focus, hand.far] });
      give(b); drop([by]); b = b2;
    }
    pass('around', D, { uX: b });
    var q = Math.min(1, 500 / Math.max(W, H)), qw = Math.max(8, Math.round(W * q)), qh = Math.max(8, Math.round(H * q)), x = get(qw, qh, gl.R16F), y = get(qw, qh, gl.R16F);
    pass('grey', x, { uI: I });
    pass('ends', y, { uX: x }, { '#uDir': [1, 0], uSign: -1 }); pass('ends', x, { uX: y }, { '#uDir': [0, 1], uSign: -1 });
    pass('ends', y, { uX: x }, { '#uDir': [1, 0], uSign: 1 });
    var Hi = make(qw, qh, gl.R16F);
    pass('ends', Hi, { uX: y }, { '#uDir': [0, 1], uSign: 1 });
    // The window for hair reaches about 1.2 % of the long side to each side.
    var win = Math.max(W, H) * 0.012, lw = Math.max(4, Math.round(W / 4)), lh = Math.max(4, Math.round(H / 4)), s1 = get(lw, lh, gl.RG16F), s2 = get(lw, lh, gl.RG16F), n = Math.max(1, Math.round(win / 2)), F = make(lw, lh, gl.RGBA16F), E = make(lw, lh, gl.RGBA16F), M = make(W, H, gl.RGBA16F);
    pass('block', s2, { uX: b }, { uFrom: [W, H] });
    pass('span', s1, { uX: s2 }, { '#uDir': [1, 0], '#uN': n }); pass('span', s2, { uX: s1 }, { '#uDir': [0, 1], '#uN': n });
    pass('fit', [F, E], { uI: I, uX: b, uSpan: s2 }, { uFrom: [W, H], uStep: win / 6 });
    pass('matte', M, { uI: I, uFit: F, uRim: E });
    give(a, b, x, y, C, s1, s2); drop([low]);
    return st.keep = { key: key, depth: depth.data, hand: hand && hand.data, small: small, W: W, H: H, I: I, D: D, H: Hi, M: M, F: F, E: E, Hh: H };
  }
  function radius(d, L) { var e = Math.max(L[2] - d, d - L[3], 0), t = Math.min(e * (1 + KNEE) / (e + KNEE), 1); return L[1] * Math.abs(d - L[0]) * t * t; }

  // iOS can take the graphics context away, when memory is short or the app was in the background. The work then goes on
  // with a new one, from the first strip that is not done.
  function apply(d, w, h, depth, o) { twice(draw, d, w, h, depth, o); }
  function sharp(d, w, h, depth, o, color) { return twice(show, d, w, h, depth, Object.assign({ color: color }, o)); }
  function twice(work, d, w, h, depth, o) {
    var job = { from: 0, above: null, small: null, paint: null };
    try { return render(work, d, w, h, depth, o, job); } catch (e) {
      if (!e.lost) throw e;
      forget();
      return render(work, d, w, h, depth, o, job);
    }
  }
  function render(work, d, w, h, depth, o, job) {
    var gl = init();
    if (!gl) throw Object.assign(new Error('bokeh: ' + (st.err || 'unavailable')), { lost: st.gone });
    if (w > gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw new Error('bokeh: photo too wide');
    clearTimeout(st.idle);
    try { return work(gl, d, w, h, depth, o, job); } catch (e) { if (gl.isContextLost()) e.lost = true; throw e; }
  }
  function show(gl, d, w, h, depth, o, job) {
    var K = prepare(d, w, h, depth, o, job), k = Math.min(1, 1200 / Math.max(K.W, K.Hh)), W = Math.max(1, Math.round(K.W * k)), H = Math.max(1, Math.round(K.Hh * k)), t = make(W, H, gl.RGBA8), out = new Uint8ClampedArray(W * H * 4);
    try {
      pass('tint', t, { uD: K.D }, { uLens: [o.focus, 1, o.lo, o.near ? o.hi : 9], uColor: [o.color[0] / 255, o.color[1] / 255, o.color[2] / 255, 1] });
      gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(out.buffer));
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('bokeh: WebGL failed');
    } finally { if (st.gl === gl && !gl.isContextLost()) { drop([t]); after(gl, o.key); } }
    return { w: W, h: H, data: out };
  }
  // Only what the next slider step needs stays on the GPU, and not for long.
  function after(gl, key) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!key) { release(); return; }
    if (st.pool.length > 60) { drop(st.pool); st.pool = []; }
    st.idle = setTimeout(release, IDLE);
  }
  function draw(gl, d, w, h, depth, o, job) {
    var K = prepare(d, w, h, depth, o, job), W = K.W, H = K.Hh, big = MAXR * Math.max(W, H) * 1.4 / o.f * (o.scale || 1), lens = [o.focus, big, 'lo' in o ? o.lo : o.focus, 'hi' in o ? o.hi : o.focus], i, side;
    // Which layers the photo has at all, on either side of the focus.
    var used = [{}, {}], top = [-1, -1], data = depth.data, lg = Math.log(STEP);
    function mark(v) {
      side = v > o.focus ? 1 : 0;
      if (side && !o.near) return;
      var u = Math.log(Math.max(radius(v, lens), 0.001) / R1) / lg;
      if (u <= -1) return;
      for (var l = Math.max(0, Math.floor(u) - 1); l <= Math.floor(u) + 2; l++) used[side][l] = 1;
      top[side] = Math.max(top[side], Math.floor(u) + 1);
    }
    for (i = 0; i < data.length; i++) mark(data[i]);
    if (depth.hand) mark(depth.hand.far);
    var bg = get(W, H), fr = null, back = null, plain = o.linear ? 1 : 0, P = K.I;
    if (o.paint) {
      if (!job.paint) job.paint = W < w || H < h ? reduce(o.paint, w, h, W, H) : new Uint8Array(o.paint.buffer, o.paint.byteOffset, w * h * 4).slice();
      P = fill(make(W, H, gl.RGBA8), gl.RGBA, gl.UNSIGNED_BYTE, job.paint);
    }
    function spread(near, out) {
      var sw = Math.max(4, Math.round(W / 8)), sh = Math.max(4, Math.round(H / 8)), s = get(sw, sh, gl.RGBA16F, true);
      pass('seed', s, { uP: P, uD: K.D, uM: K.M }, { uFrom: [W, H], uLens: lens, '#uPlain': plain, '#uNear': near });
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s.t); gl.generateMipmap(gl.TEXTURE_2D);
      pass('spread', out, { uA: s }, { uTop: s.levels - 1 });
      give(s);
    }
    function layer(level, near, onto) {
      var R = R1 * Math.pow(STEP, level), s = Math.max(1, R / 7), lw = Math.max(2, Math.round(W / s)), lh = Math.max(2, Math.round(H / s)), rr = R * lw / W;
      var a = get(lw, lh), b = get(lw, lh, gl.R16F), a2 = get(lw, lh), b2 = get(lw, lh, gl.R16F);
      pass('take', [a, b], { uP: P, uD: K.D, uH: K.H, uM: K.M }, { uFrom: [W, H], uLens: lens, '#uPlain': plain, uLevel: level, uLight: 12 * (o.light || 0), '#uNear': near, '#uN': Math.min(8, Math.ceil(s)) });
      pass('blur', [a2, b2], { uA: a, uB: b }, { uR: rr, '#uN': Math.ceil(rr), '#uBlades': o.blades || 0 });
      pass(near ? 'layNear' : 'layFar', onto, { uA: a2, uB: b2 }, null, near ? 'over' : 'mix');
      give(a, b, a2, b2);
    }
    spread(0, bg);
    for (i = top[0]; i >= 0; i--) if (used[0][i]) layer(i, 0, bg);
    if (o.near && top[1] >= 0) {
      fr = get(W, H); clear(fr);
      for (i = 0; i <= top[1]; i++) if (used[1][i]) layer(i, 1, fr);
      back = get(Math.max(4, W >> 2), Math.max(4, H >> 2));
      spread(1, back);
    }
    // At full size, a strip at a time. The rows above a strip are kept from before they were changed.
    var guide = !o.paint && w / W > 1.15, dst = o.paint || d, src = new Uint8Array(dst.buffer, dst.byteOffset, w * h * 4), above = job.above, S = make(w, Math.min(h, STRIP) + 2 * PAD, gl.RGBA8), Z = make(w, Math.min(h, STRIP), gl.RGBA8), blank = fr || bg;
    try {
      if (gl.isContextLost()) throw new Error('bokeh: WebGL failed');
      var got = new Uint8Array(w * Math.min(h, STRIP) * 4);
      for (var y0 = job.from; y0 < h; y0 += STRIP) {
        var y1 = Math.min(h, y0 + STRIP), end = Math.min(h, y1 + PAD);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, S.t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        if (above) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, PAD, gl.RGBA, gl.UNSIGNED_BYTE, above);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, PAD, w, end - y0, gl.RGBA, gl.UNSIGNED_BYTE, src.subarray(y0 * w * 4, end * w * 4));
        if (y1 < h) above = src.slice((y1 - PAD) * w * 4, y1 * w * 4);
        pass('finish', Z, { uS: S, uI: K.I, uD: K.D, uFit: K.F, uRim: K.E, uBg: bg, uFr: blank, uFill: back || bg },
          { uLens: lens, '#uPlain': plain, uOut: [w, h], uFrom: [W, H], uTop: y0, uScale: w / W, '#uPad': PAD, '#uGuide': guide ? 1 : 0, '#uFront': fr ? 1 : 0 }, null, [w, y1 - y0]);
        gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
        gl.readPixels(0, 0, w, y1 - y0, gl.RGBA, gl.UNSIGNED_BYTE, got);
        if (gl.isContextLost()) throw new Error('bokeh: WebGL failed');
        src.set(got.subarray(0, w * (y1 - y0) * 4), y0 * w * 4);
        job.from = y1; job.above = above;
      }
      if (gl.getError() !== gl.NO_ERROR) throw new Error('bokeh: WebGL failed');
    } finally {
      if (st.gl === gl && !gl.isContextLost()) {
        drop([S, Z, P === K.I ? null : P]); give(bg, fr, back);
        after(gl, o.key);
      }
    }
  }
  function release() {
    clearTimeout(st.idle);
    if (!st.gl) return;
    drop(st.pool); st.pool = [];
    if (st.keep) { drop([st.keep.I, st.keep.D, st.keep.H, st.keep.M, st.keep.F, st.keep.E]); st.keep = null; }
  }

  window.Bokeh = { available: function () { return !!init() || !!st.worked; }, error: function () { return st.err; }, apply: apply, sharp: sharp, release: release };
})();
