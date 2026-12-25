// GPU makeup engine. How pro AR try-on works: every product is a soft mask painted once in the
// canonical face layout (MediaPipe's UV map), then stretched onto her face mesh on the GPU and
// blended with a per-product formula: pigment for shadow and blush, texture-keeping colour for
// lips, a light-and-smooth pass for base, glow for highlight. Masks are face-independent, so they
// are painted once and reused for every face and every video frame.
import { P, roleShapes, concealerShapes, shadowPts, hlSpots, blurCanvas, paintOrder } from './makeup.js';

const MS = 1024; // mask size (UV space)
let mesh = null, meshP = null;
export function loadMesh() {
  return meshP || (meshP = fetch(new URL('data/face_mesh.json', import.meta.url)).then((r) => r.json()).then((m) => (mesh = m)).catch((e) => { console.warn('mesh', e); meshP = null; }));
}

// ---------- masks, painted in UV space ----------
const U = () => mesh.uv.map(([u, v]) => ({ x: u * MS, y: v * MS }));
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const avg = (pts) => ({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length });
function poly(x, pts) { x.beginPath(); pts.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y))); x.closePath(); }
function curve(x, pts) { x.beginPath(); x.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length - 1; i++) { const m = lerp(pts[i], pts[i + 1], 0.5); x.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y); } x.lineTo(pts.at(-1).x, pts.at(-1).y); }
function dab(x, p, r, a = 1) { const g = x.createRadialGradient(p.x, p.y, 0, p.x, p.y, r); g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(0.5, `rgba(255,255,255,${a * 0.6})`); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.beginPath(); x.arc(p.x, p.y, r, 0, 7); x.fill(); }
// closed outline through the midpoints, so corners come out round
function smooth(x, pts) { const n = pts.length, m = (i) => lerp(pts[i % n], pts[(i + 1) % n], 0.5); x.beginPath(); x.moveTo(m(0).x, m(0).y); for (let i = 1; i <= n; i++) { const p = pts[i % n], q = m(i); x.quadraticCurveTo(p.x, p.y, q.x, q.y); } x.closePath(); }
function cut(x, pts) { x.globalCompositeOperation = 'destination-out'; x.fillStyle = '#fff'; poly(x, pts); x.fill(); x.globalCompositeOperation = 'source-over'; }

const maskCache = new Map();
// Which mask a step uses (shape only; colour and strength come later).
const maskKey = (s) => s.cat + (s.role ? ':' + s.role : '') + (s.deep ? ':deep' : '') + (s.spot ? ':spot' : '') + (s.wing ? ':wing' : '');
function mask(s) {
  const key = maskKey(s);
  if (maskCache.has(key)) return maskCache.get(key);
  const L = U(), g = (ids) => ids.map((i) => L[i]), faceW = dist(L[234], L[454]);
  const c = document.createElement('canvas'); c.width = c.height = MS;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.strokeStyle = '#fff'; x.lineCap = 'round'; x.lineJoin = 'round';
  const eyeHole = (e) => [...g(e.up), ...g(e.low).reverse()];
  let blur = 0;
  const cutEyes = () => P.eyes.forEach((e) => cut(x, eyeHole(e)));
  switch (s.cat) {
    case 'foundation': case 'powder': {
      // whole face incl. forehead to the hairline, fading at the edges
      // shrink a little so the soft edge fades out inside the face, never a line at the mesh border
      const c0 = avg(g(P.oval));
      poly(x, g(P.oval).map((p) => lerp(c0, p, p.y < L[168].y ? 0.88 : 0.93))); x.fill();
      // brows: taken out before the blur, so there is no hard-edged patch around them
      P.eyes.forEach((e) => cut(x, g(e.browPoly)));
      blur = faceW * 0.05;
      c.__post = () => { cutEyes(); cut(x, g(P.lipOut)); };
      break;
    }
    case 'concealer':
      for (const z of concealerShapes(L, g, faceW, s)) { if (z.poly) { poly(x, z.poly); x.fill(); } else dab(x, z.circle, z.r * 1.2); }
      blur = faceW * (s.spot ? 0.01 : 0.03); c.__post = cutEyes; break;
    case 'brows':
      for (const e of P.eyes) {
        // soft, airy start near the nose, defined toward the arch and tail (like a real brow)
        const b = g(e.brow), inner = b.at(-1), outer = b[0];
        // a rounded outline (no straight cuts), pulled in a little so the soft edge stays on the brow,
        // with the tail tapering to a point and the start fading out before the nose
        const bp = g(e.browPoly), c0 = avg(bp), shape = bp.map((p) => lerp(c0, p, 0.9));
        const gr = x.createLinearGradient(inner.x, inner.y, outer.x, outer.y);
        gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.12, 'rgba(255,255,255,.3)'); gr.addColorStop(0.4, 'rgba(255,255,255,.85)');
        gr.addColorStop(0.85, 'rgba(255,255,255,.95)'); gr.addColorStop(1, 'rgba(255,255,255,.35)');
        x.fillStyle = gr; smooth(x, shape); x.fill();
      }
      x.fillStyle = '#fff'; blur = faceW * 0.024; break;
    case 'eyeshadow': {
      for (const e of P.eyes) {
        const up = g(e.up), ew = dist(up[0], up.at(-1));
        if (s.role === 'lid') {
          for (const z of roleShapes(g, e, 'lid', faceW)) { poly(x, z.poly); x.fill(); }
          x.lineWidth = ew * 0.22; curve(x, up); x.stroke(); // densest at the lashes
        } else if (s.role) {
          for (const z of roleShapes(g, e, s.role, faceW)) { if (z.poly) { poly(x, z.poly); x.fill(); } else dab(x, z.circle, z.r * 1.3); }
          if (s.role === 'depth') { x.lineWidth = ew * 0.16; curve(x, up.slice(0, Math.ceil(up.length * 0.55))); x.stroke(); }
        } else { poly(x, shadowPts(g, e, s.deep)); x.fill(); }
      }
      blur = faceW * (s.role === 'transition' ? 0.045 : s.role === 'highlight' ? 0.015 : 0.03);
      c.__post = cutEyes; break;
    }
    case 'eyeliner':
      for (const e of P.eyes) {
        const up = g(e.up), outer = up[0], inner = up.at(-1), ew = dist(outer, inner), pts = up.slice().reverse();
        if (s.wing) { const bt = g(e.brow)[0]; pts.push({ x: outer.x + (outer.x - inner.x) * 0.22 + (bt.x - outer.x) * 0.1, y: outer.y + (bt.y - outer.y) * 0.32 }); }
        // tapered: thin at the inner corner, fuller outside
        for (let i = 1; i < pts.length; i++) { x.lineWidth = ew * (0.012 + 0.03 * (i / pts.length)) * (s.wing ? 1.3 : 1); x.beginPath(); x.moveTo(pts[i - 1].x, pts[i - 1].y); x.lineTo(pts[i].x, pts[i].y); x.stroke(); }
      }
      blur = faceW * 0.003; break;
    case 'mascara':
      for (const e of P.eyes) { const up = g(e.up), ew = dist(up[0], up.at(-1)); x.lineWidth = ew * 0.07; curve(x, up.map((p) => ({ x: p.x, y: p.y - ew * 0.02 }))); x.stroke(); }
      blur = faceW * 0.008; c.__post = cutEyes; break;
    case 'blush':
      for (const e of P.eyes) {
        // on the apple of the cheek, swept up toward the temple
        const ctr = avg(g(e.cheek)), tp = L[e.temple], ang = Math.atan2(tp.y - ctr.y, tp.x - ctr.x), r = faceW * 0.13;
        x.save(); x.translate(ctr.x, ctr.y); x.rotate(ang); x.scale(1.5, 0.8);
        const gr = x.createRadialGradient(r * 0.25, 0, 0, r * 0.25, 0, r); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.6, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = gr; x.beginPath(); x.arc(r * 0.25, 0, r, 0, 7); x.fill(); x.restore();
      }
      blur = faceW * 0.02; break;
    case 'highlighter':
      for (const { p, r } of hlSpots(L, g, faceW)) dab(x, p, r * 1.3);
      blur = faceW * 0.015; break;
    case 'lipstick':
      // rounded outline: no beak or straight cut at the corners
      smooth(x, g(P.lipOut)); x.fill(); x.globalCompositeOperation = 'destination-out'; smooth(x, g(P.lipIn)); x.fill(); x.globalCompositeOperation = 'source-over';
      blur = faceW * 0.006; break;
    case 'lipliner':
      // the lip line, inside the lip only, with a little fill inward
      x.save(); poly(x, g(P.lipOut)); x.clip(); x.lineWidth = faceW * 0.022; poly(x, g(P.lipOut)); x.stroke(); x.restore();
      cut(x, g(P.lipIn));
      blur = faceW * 0.003; break;
  }
  if (blur) blurCanvas(c, blur);
  c.__post?.();
  maskCache.set(key, c);
  return c;
}

// ---------- GPU ----------
const VS_MESH = `attribute vec2 aPos; attribute vec2 aUv; uniform vec2 uRes; varying vec2 vUv;
void main(){ vUv=aUv; vec2 c=aPos/uRes*2.0-1.0; gl_Position=vec4(c.x,-c.y,0.,1.); }`;
const VS_QUAD = `attribute vec2 aPos; void main(){ gl_Position=vec4(aPos,0.,1.); }`;
// background: the photo/video, placed by the view transform (and mirrored for the live mirror)
const FS_BG = `precision highp float; uniform sampler2D uSrc; uniform vec2 uRes; uniform vec4 uView; uniform vec2 uSrcSize; uniform float uMirror;
void main(){ vec2 p=vec2(gl_FragCoord.x, uRes.y-gl_FragCoord.y); vec2 s=(p-uView.yz)/uView.x; if(uMirror>.5) s.x=uSrcSize.x-s.x;
  vec2 t=s/uSrcSize; if(t.x<0.||t.y<0.||t.x>1.||t.y>1.){ gl_FragColor=vec4(0.); return; } gl_FragColor=vec4(texture2D(uSrc,t).rgb,1.); }`;
const FS_COPY = `precision highp float; uniform sampler2D uPrev; uniform vec2 uRes; void main(){ gl_FragColor=texture2D(uPrev,gl_FragCoord.xy/uRes); }`;
const FS_LAYER = `precision highp float; uniform sampler2D uPrev; uniform sampler2D uMask; uniform vec2 uRes; uniform vec3 uCol; uniform float uA; uniform int uMode; uniform float uBlur; varying vec2 vUv;
float lum(vec3 c){ return dot(c,vec3(.299,.587,.114)); }
vec3 soft(vec3 b,vec3 s){ return mix(2.*b*s+b*b*(1.-2.*s), sqrt(b)*(2.*s-1.)+2.*b*(1.-s), step(.5,s)); }
vec3 smoothed(vec2 t){ vec3 a=vec3(0.); float w=0.; for(int i=-2;i<=2;i++) for(int j=-2;j<=2;j++){ float k=exp(-float(i*i+j*j)/4.); a+=texture2D(uPrev,t+vec2(float(i),float(j))*uBlur/uRes).rgb*k; w+=k; } return a/w; }
void main(){ vec2 t=gl_FragCoord.xy/uRes; vec3 b=texture2D(uPrev,t).rgb; float m=texture2D(uMask,vUv).a*uA; vec3 o=b;
  if(uMode==0){ // base: even out the skin (keep detail), then a light tint toward the foundation
    vec3 s=smoothed(t); vec3 d=b-s; vec3 e=s+d*.45; o=mix(e,soft(e,uCol),.45); o=mix(o, o+ (uCol-o)*.12, 1.);
  } else if(uMode==1){ // pigment: shadow, blush, brows, transition: multiply toward the colour, a little soft-light
    o=mix(b*uCol*1.08, soft(b,uCol), .3);
  } else if(uMode==2){ // lips: her lip texture under a new colour, shine kept
    float l=lum(b); vec3 c=uCol*(.55+1.1*(l-.35)); float sp=smoothstep(.55,.9,l)*.35; o=clamp(c+sp,0.,1.);
  } else if(uMode==3){ // glow: highlight, shimmer
    o=1.-(1.-b)*(1.-uCol*.85);
  } else if(uMode==4){ // liner, mascara: deep colour
    o=mix(b*.25, uCol, .6);
  } else if(uMode==5){ // cover: concealer
    vec3 s=smoothed(t); o=mix(s, uCol, .35); o=soft(o,uCol*.5+.25);
  }
  gl_FragColor=vec4(mix(b,o,clamp(m,0.,1.)),1.); }`;

let G = null;
function setup() {
  // the browser may close the GPU context (memory, a sleeping phone); everything went black until a reload (QA-20)
  if (G && G.gl.isContextLost()) G = null;
  if (G !== null) return G;
  const c = document.createElement('canvas');
  c.addEventListener('webglcontextlost', () => setTimeout(() => dispatchEvent(new Event('makeup-lost')), 300)); // still pictures repaint once
  const gl = c.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: true });
  if (!gl) return (G = false);
  const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const prog = (vs, fs) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
  try {
    const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    G = { c, gl, quad, bg: prog(VS_QUAD, FS_BG), copy: prog(VS_QUAD, FS_COPY), layer: prog(VS_MESH, FS_LAYER),
      pos: gl.createBuffer(), uv: gl.createBuffer(), idx: gl.createBuffer(), src: tex(gl), fb: [], masks: new Map(), W: 0, H: 0, uvSet: false };
  } catch (e) { console.warn('makeup gl', e); G = false; }
  return G;
}
function tex(gl) { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; }
function target(gl, W, H) { const t = tex(gl); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, f }; }

// What each step does on the GPU: [mode, strength] passes.
function passes(s) {
  const a = s.a ?? 1;
  switch (s.cat) {
    case 'foundation': return [[0, 0.85 * a]];
    case 'powder': return [[0, 0.25 * a]];
    case 'concealer': return s.spot ? [[5, 0.6 * a]] : [[5, 0.45 * a], [3, 0.12 * a]];
    case 'brows': return [[1, 0.5 * a]];
    case 'eyeshadow':
      if (s.role === 'highlight') return [[3, 0.45 * a]];
      if (s.role === 'lid') return [[1, 0.7 * a], [3, 0.2 * a]];
      if (s.role === 'depth' || s.deep) return [[1, 0.9 * a]];
      if (s.role === 'transition') return [[1, 0.7 * a]];
      return [[1, 0.7 * a]].concat(s.shimmer ? [[3, 0.15 * a]] : []);
    case 'eyeliner': return [[4, 0.9 * a]];
    case 'mascara': return [[4, 0.55 * Math.min(1, a)]];
    case 'blush': return [[1, 0.45 * a]];
    case 'highlighter': return [[3, 0.35 * a]];
    case 'lipstick': return [[2, 0.8 * Math.min(1.1, a)]];
    case 'lipliner': return [[2, 0.75 * a]];
  }
  return [];
}
const hexV = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

// Returns false when the GPU path is not available (then the 2D painter is used).
export function renderGL(ctx, src, lmNorm, steps, upto, view, mirror) {
  if (!mesh || !lmNorm) return false;
  const g0 = setup(); if (!g0) return false;
  const { gl } = g0, W = ctx.canvas.width, H = ctx.canvas.height;
  const sw = src.videoWidth || src.naturalWidth || src.width, sh = src.videoHeight || src.naturalHeight || src.height;
  if (g0.W !== W || g0.H !== H) { for (const o of g0.fb) { gl.deleteTexture(o.t); gl.deleteFramebuffer(o.f); } g0.c.width = W; g0.c.height = H; g0.fb = [target(gl, W, H), target(gl, W, H)]; g0.W = W; g0.H = H; }
  gl.viewport(0, 0, W, H);
  // source image
  gl.bindTexture(gl.TEXTURE_2D, g0.src); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  const quad = (p) => { gl.bindBuffer(gl.ARRAY_BUFFER, g0.quad); const l = gl.getAttribLocation(p, 'aPos'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.disableVertexAttribArray(l); };
  const { k, ox, oy } = view;
  // pass: photo into fb0
  let cur = 0;
  gl.bindFramebuffer(gl.FRAMEBUFFER, g0.fb[0].f);
  gl.useProgram(g0.bg);
  gl.uniform1i(gl.getUniformLocation(g0.bg, 'uSrc'), 0); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, g0.src);
  gl.uniform2f(gl.getUniformLocation(g0.bg, 'uRes'), W, H); gl.uniform4f(gl.getUniformLocation(g0.bg, 'uView'), k, ox, oy, 0);
  gl.uniform2f(gl.getUniformLocation(g0.bg, 'uSrcSize'), sw, sh); gl.uniform1f(gl.getUniformLocation(g0.bg, 'uMirror'), mirror ? 1 : 0);
  quad(g0.bg);
  // mesh in canvas pixels
  const pos = new Float32Array(468 * 2);
  for (let i = 0; i < 468; i++) { const p = lmNorm[i]; pos[i * 2] = (mirror ? (1 - p.x) : p.x) * sw * k + ox; pos[i * 2 + 1] = p.y * sh * k + oy; }
  gl.bindBuffer(gl.ARRAY_BUFFER, g0.pos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
  if (!g0.uvSet) {
    gl.bindBuffer(gl.ARRAY_BUFFER, g0.uv); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh.uv.flat()), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g0.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(mesh.tri), gl.STATIC_DRAW);
    g0.uvSet = true;
  }
  const faceW = Math.hypot(pos[234 * 2] - pos[454 * 2], pos[234 * 2 + 1] - pos[454 * 2 + 1]);
  const lp = g0.layer, uLoc = (n) => gl.getUniformLocation(lp, n);
  for (const s of paintOrder(steps.slice(0, upto))) {
    if (!passes(s).length) continue; // e.g. setting spray: nothing to paint
    const m = mask(s);
    let mt = g0.masks.get(m);
    if (!mt) { mt = tex(gl); gl.bindTexture(gl.TEXTURE_2D, mt); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, m); g0.masks.set(m, mt); }
    for (const [mode, a] of passes(s)) {
      const nxt = 1 - cur;
      // copy, then paint the mesh reading the previous result
      gl.bindFramebuffer(gl.FRAMEBUFFER, g0.fb[nxt].f);
      gl.useProgram(g0.copy); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, g0.fb[cur].t);
      gl.uniform1i(gl.getUniformLocation(g0.copy, 'uPrev'), 0); gl.uniform2f(gl.getUniformLocation(g0.copy, 'uRes'), W, H); quad(g0.copy);
      gl.useProgram(lp);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, g0.fb[cur].t); gl.uniform1i(uLoc('uPrev'), 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, mt); gl.uniform1i(uLoc('uMask'), 1);
      gl.uniform2f(uLoc('uRes'), W, H); gl.uniform3fv(uLoc('uCol'), hexV(s.c)); gl.uniform1f(uLoc('uA'), a); gl.uniform1i(uLoc('uMode'), mode);
      gl.uniform1f(uLoc('uBlur'), Math.max(1, faceW * 0.006));
      const aP = gl.getAttribLocation(lp, 'aPos'), aU = gl.getAttribLocation(lp, 'aUv');
      gl.bindBuffer(gl.ARRAY_BUFFER, g0.pos); gl.enableVertexAttribArray(aP); gl.vertexAttribPointer(aP, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, g0.uv); gl.enableVertexAttribArray(aU); gl.vertexAttribPointer(aU, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g0.idx); gl.drawElements(gl.TRIANGLES, mesh.tri.length, gl.UNSIGNED_SHORT, 0);
      gl.disableVertexAttribArray(aP); gl.disableVertexAttribArray(aU);
      gl.activeTexture(gl.TEXTURE0);
      cur = nxt;
    }
  }
  // to screen
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.useProgram(g0.copy); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, g0.fb[cur].t);
  gl.uniform1i(gl.getUniformLocation(g0.copy, 'uPrev'), 0); gl.uniform2f(gl.getUniformLocation(g0.copy, 'uRes'), W, H); quad(g0.copy);
  if (gl.isContextLost()) return false; // lost while drawing: the 2D painter takes this frame
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); ctx.drawImage(g0.c, 0, 0); ctx.restore();
  return true;
}
