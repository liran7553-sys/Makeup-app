// GPU makeup engine. How pro AR try-on works: every product is a soft mask painted once in the
// canonical face layout (MediaPipe's UV map), then stretched onto her face mesh on the GPU and
// blended with a per-product formula: pigment for shadow and blush, texture-keeping colour for
// lips, a light-and-smooth pass for base, glow for highlight. Masks are face-independent, so they
// are painted once and reused for every face and every video frame.
import { P, roleShapes, concealerShapes, shadowPts, hlSpots, blurCanvas, paintOrder, mouthOpen } from './makeup.js';
import { stripes } from './brush.js';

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

const rnd = (n) => { const v = Math.sin(n * 91.7) * 43758.5453; return v - Math.floor(v); };
// one hair: a filled sliver, full at the root and gone at the tip
function hair(x, p, q, bend, w, a) {
  const dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l, m = { x: (p.x + q.x) / 2 + nx * bend, y: (p.y + q.y) / 2 + ny * bend };
  x.globalAlpha = a; x.beginPath(); x.moveTo(p.x + nx * w / 2, p.y + ny * w / 2); x.quadraticCurveTo(m.x + nx * w * 0.35, m.y + ny * w * 0.35, q.x, q.y); x.quadraticCurveTo(m.x - nx * w * 0.35, m.y - ny * w * 0.35, p.x - nx * w / 2, p.y - ny * w / 2); x.fill(); x.globalAlpha = 1;
}
const along = (pts, t) => { const f = Math.max(0, Math.min(0.9999, t)) * (pts.length - 1), i = Math.floor(f); return lerp(pts[i], pts[i + 1], f - i); };
// upper lashes, fanned: short and inward at the nose, longest just past the middle, outward at the end
function lashes(x, up) {
  const out = up[0], inn = up.at(-1), ew = dist(out, inn), ux = (out.x - inn.x) / ew, n = 30; x.fillStyle = '#fff';
  for (let i = 0; i < n; i++) {
    const t = 0.84 * (i + 0.9 * rnd(i)) / n, p = along(up, t), o = 1 - t, len = ew * (0.012 + 0.105 * Math.min(1, (o - 0.14) / 0.6) ** 1.3) * (0.6 + 0.6 * rnd(i + 50)), lean = (o - 0.3) * 1.35 + (rnd(i + 9) - 0.5) * 0.35;
    hair(x, p, { x: p.x + ux * len * lean, y: p.y - len * (1 - Math.abs(lean) * 0.3) }, ux * len * 0.2, ew * 0.012, 0.35 + 0.35 * rnd(i + 31));
  }
}
function browHairs(x, top, bot) { // both run tail (0) -> start (last)
  const w = dist(top[0], top.at(-1)), n = 46, dirX = Math.sign(top[0].x - top.at(-1).x); x.fillStyle = '#fff';
  for (let i = 0; i < n; i++) {
    const t = 0.05 + 0.9 * (i + rnd(i)) / n, s = 1 - t, v = 0.55 + 0.35 * rnd(i + 20), p = lerp(along(top, t), along(bot, t), v), h = dist(along(top, t), along(bot, t)), len = h * (0.45 + 0.25 * rnd(i + 70)) * (1 + 0.9 * s);
    const out = 0.45 + 1.9 * s;
    const k = Math.hypot(out, 1); hair(x, p, { x: p.x + dirX * len * out / k, y: p.y - len * (s > 0.75 ? 0.1 : 1) / k }, dirX * len * 0.1, w * 0.012, t > 0.8 ? 0.16 : 0.32);
  }
}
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
  // nothing may stop dead where the face mesh ends (cheek and temple), or a line shows there
  const fadeEdge = () => {
    const m = document.createElement('canvas'); m.width = m.height = MS; const y = m.getContext('2d'), c0 = avg(g(P.oval));
    y.fillStyle = '#fff'; poly(y, g(P.oval).map((p) => lerp(c0, p, 0.89))); y.fill(); blurCanvas(m, faceW * 0.05);
    x.globalCompositeOperation = 'destination-in'; x.drawImage(m, 0, 0); x.globalCompositeOperation = 'source-over';
  };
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
    case 'bronzer':
      // where her stripes went, melted: widest at the cheekbone, thin on the nose
      for (const q of stripes(L, s)) {
        const thin = q.w0 < faceW * 0.03;
        x.globalAlpha = thin ? 0.55 : q.short ? 0.7 : 1; x.lineWidth = q.w0 * (thin ? 1.1 : 1.5);
        x.beginPath(); x.moveTo(q.a.x, q.a.y); x.lineTo(q.b.x, q.b.y); x.stroke();
      }
      x.globalAlpha = 1; blur = faceW * 0.045; c.__post = () => { cutEyes(); fadeEdge(); }; break;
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
        x.globalAlpha = 0.7; x.fillStyle = gr; smooth(x, shape); x.fill(); x.globalAlpha = 1;
      }
      x.fillStyle = '#fff'; blur = faceW * 0.02;
      // then real hairs on top, straight up at the start and lying outward toward the tail
      c.__post = () => { for (const e of P.eyes) browHairs(x, g(e.browPoly).slice(0, 5), g(e.brow)); };
      break;
    case 'eyeshadow': {
      for (const e of P.eyes) {
        const up = g(e.up), ew = dist(up[0], up.at(-1));
        if (s.role === 'lid') {
          for (const z of roleShapes(g, e, 'lid', faceW)) { poly(x, z.poly); x.fill(); }
          x.lineWidth = ew * 0.22; curve(x, up); x.stroke(); // densest at the lashes
        } else if (s.role) {
          for (const z of roleShapes(g, e, s.role, faceW)) { if (z.poly) { poly(x, z.poly); x.fill(); } else dab(x, z.circle, z.r * 1.3); }
          if (s.role === 'depth') { x.lineWidth = ew * 0.16; curve(x, up.slice(0, 4)); x.stroke(); }
        } else { poly(x, shadowPts(g, e, s.deep)); x.fill(); }
      }
      blur = faceW * (s.role === 'transition' ? 0.045 : s.role === 'highlight' ? 0.015 : 0.03);
      c.__post = cutEyes; break;
    }
    case 'eyeliner':
      for (const e of P.eyes) {
        const up = g(e.up), outer = up[0], inner = up.at(-1), ew = dist(outer, inner), pts = up.slice().reverse();
        if (s.wing) { const bt = g(e.brow)[0]; pts.push({ x: outer.x + (outer.x - inner.x) * 0.16 + (bt.x - outer.x) * 0.1, y: outer.y + (bt.y - outer.y) * 0.3 }); }
        // tapered: thin at the inner corner, fuller outside
        for (let i = 1; i < pts.length; i++) { x.lineWidth = ew * (s.wing && i === pts.length - 1 ? 0.016 : 0.01 + 0.026 * (i / pts.length)) * (s.wing ? 1.2 : 1); x.beginPath(); x.moveTo(pts[i - 1].x, pts[i - 1].y); x.lineTo(pts[i].x, pts[i].y); x.stroke(); }
      }
      blur = faceW * 0.004; break;
    case 'mascara':
      for (const e of P.eyes) { const up = g(e.up), ew = dist(up[0], up.at(-1)); x.globalAlpha = 0.75; x.lineWidth = ew * 0.03; curve(x, up.map((p) => ({ x: p.x, y: p.y - ew * 0.008 }))); x.stroke(); x.globalAlpha = 1; }
      blur = faceW * 0.005; c.__post = () => { cutEyes(); for (const e of P.eyes) lashes(x, g(e.up)); }; break;
    case 'blush':
      for (const e of P.eyes) {
        // on the apple of the cheek, swept up toward the temple
        const ctr = avg(g(e.cheek)), tp = L[e.temple], ang = Math.atan2(tp.y - ctr.y, tp.x - ctr.x), r = faceW * 0.13;
        x.save(); x.translate(ctr.x, ctr.y); x.rotate(ang); x.scale(1.35, 0.62);
        const gr = x.createRadialGradient(r * 0.5, 0, 0, r * 0.5, 0, r); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.6, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = gr; x.beginPath(); x.arc(r * 0.5, 0, r, 0, 7); x.fill(); x.restore();
      }
      blur = faceW * 0.03; c.__post = fadeEdge; break;
    case 'highlighter':
      for (const { p, r } of hlSpots(L, g, faceW)) dab(x, p, r * 1.3);
      blur = faceW * 0.015; break;
    case 'lipstick':
      // rounded outline: no beak or straight cut at the corners
      smooth(x, g(P.lipOut)); x.fill();
      blur = faceW * 0.007; break; // the open mouth is left out in the shader, on her real points
    case 'lipliner':
      // the lip line, inside the lip only, with a little fill inward
      x.save(); poly(x, g(P.lipOut)); x.clip(); x.lineWidth = faceW * 0.022; poly(x, g(P.lipOut)); x.stroke(); x.restore();
      blur = faceW * 0.011; break; // melts into the lipstick: a hard edge read as a drawn frame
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
const FS_LAYER = `precision highp float; uniform sampler2D uPrev; uniform sampler2D uMask; uniform vec2 uRes; uniform vec3 uCol; uniform float uA; uniform int uMode; uniform float uBlur; uniform vec3 uFace; uniform vec2 uIn[20]; uniform float uOpen; varying vec2 vUv;
// how far (canvas px) a point is from her inner lip line; negative inside the open mouth
float mouth(vec2 p){ float d=1e9, s=1.; vec2 a=uIn[19]; for(int i=0;i<20;i++){ vec2 b=uIn[i], e=a-b, w=p-b, q=w-e*clamp(dot(w,e)/max(dot(e,e),1e-4),0.,1.); d=min(d,dot(q,q));
  bool c1=p.y>=b.y, c2=p.y<a.y, c3=e.x*w.y>e.y*w.x; if((c1&&c2&&c3)||(!c1&&!c2&&!c3)) s=-s; a=b; } return s*sqrt(d); }
float lum(vec3 c){ return dot(c,vec3(.299,.587,.114)); }
// pigment sits in her light and on her skin: a warm room or deep skin warms it too (ref = the usual balance there)
vec3 lit(vec3 c, vec3 b, vec3 ref){ return c*mix(vec3(1.), clamp(b/max(lum(b),.04)/ref,.6,1.5), .55); }
vec3 soft(vec3 b,vec3 s){ return mix(2.*b*s+b*b*(1.-2.*s), sqrt(b)*(2.*s-1.)+2.*b*(1.-s), step(.5,s)); }
vec3 smoothed(vec2 t){ vec3 a=vec3(0.); float w=0.; for(int i=-2;i<=2;i++) for(int j=-2;j<=2;j++){ float k=exp(-float(i*i+j*j)/4.); a+=texture2D(uPrev,t+vec2(float(i),float(j))*uBlur/uRes).rgb*k; w+=k; } return a/w; }
void main(){ vec2 t=gl_FragCoord.xy/uRes; vec3 b=texture2D(uPrev,t).rgb; float m=texture2D(uMask,vUv).a*uA; vec3 o=b;
  if(uMode==2 && uOpen>0. && m>0.){ // a smile: nothing inside the mouth, and no colour on a tooth at the edge of the lip
    float d=mouth(vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y))/uFace.z;
    float red=(b.r-b.g)/max(b.r,.05), tooth=(1.-smoothstep(.13,.24,red))*smoothstep(.2,.4,lum(b))*(1.-smoothstep(.012,.03,d));
    m*=1.-uOpen*max(1.-smoothstep(-.001,.005,d),tooth);
  }
  if(uMode==0){ // base: even out the skin (keep detail), then a light tint toward the foundation
    // (2026-12-26) her light, pores and freckles stay: only the blotches are evened, and the tint moves hue, never brightness
    vec3 s=smoothed(t); vec3 e=s+(b-s)*.8; vec3 tint=uCol*(lum(e)/max(lum(uCol),.05)); o=mix(e,tint,.16);
  } else if(uMode==1){ // pigment: shadow, blush, brows, transition: multiply toward the colour, a little soft-light
    // the colour itself, carrying the light and texture of the skin under it
    vec3 c=lit(uCol,smoothed(t),vec3(1.13,.97,.85)); o=mix(c*(.3+.95*lum(b)), b*c*1.12, .45);
  } else if(uMode==2){ // lips: her lip texture under a new colour, shine kept
    // stained rather than painted: every line of her lip shows, no grey, shine only where she has it
    vec3 s=smoothed(t); float l=lum(b), d=l-lum(s); vec3 m=b*uCol/vec3(.78,.52,.51); vec3 c=mix(lit(uCol,s,vec3(1.32,.88,.86))*(.32+1.22*l), m, .3);
    // (calibrated on real made-up lips) the fine lines and the wet highlights come back over the colour
    o=clamp(c+d*.6*mix(uCol,vec3(1.),.35)+max(0.,d-.03)*.7+smoothstep(.72,1.,l)*.18,0.,1.);
  } else if(uMode==3){ // glow: highlight, shimmer
    // light bouncing off, so never brighter than the light that falls there
    o=1.-(1.-b)*(1.-lit(uCol,b,vec3(1.13,.97,.85))*.85*clamp(lum(b)*1.3-.1,.08,1.));
  } else if(uMode==4){ // liner, mascara: deep colour
    o=mix(b*.25, uCol, .6);
  } else if(uMode==6){ // sculpt: a warm shadow, about 8 L* under her skin at full strength, texture untouched
    vec3 k=uCol/max(max(uCol.r,uCol.g),uCol.b); o=b*mix(vec3(.74),k*.9,.5);
  } else if(uMode==7){ // pale shimmer: the lid takes the colour and lifts toward its brightness, in her light
    vec3 s=smoothed(t); float l=lum(s), up=clamp(mix(l,lum(uCol)*1.08,.75),l*.95,l*1.5+.05); vec3 c=lit(uCol,s,vec3(1.13,.97,.85));
    o=min(c/max(lum(c),.05)*up,vec3(.97))+(b-s)*.9;
    // fine sparks where the shimmer is densest; the grid rides on her face (bridge of the nose, face width),
    // not on the mask, whose lid stretches when she closes her eyes and turned sparks into dashes
    vec2 q=(gl_FragCoord.xy-uFace.xy)/max(1.6,uFace.z*.0055); float r=fract(sin(dot(floor(q),vec2(12.99,78.23)))*43758.5);
    o+=step(.84,r)*(.4+.6*fract(r*57.))*smoothstep(.55,.05,length(fract(q)-.5))*smoothstep(.35,.95,m)*.3*l*c;
  } else if(uMode==5){ // cover: concealer
    // hides the darkness under it: pulls up to the shade, more where the skin is darker, texture kept
    vec3 s=smoothed(t); float need=clamp((lum(uCol)-lum(s))*2.2+.25,.12,.6); o=mix(s,uCol*(.55+.45*lum(s)/max(lum(uCol),.05)),need)+(b-s)*.8;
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
    case 'foundation': return [[0, 0.8 * a]];
    case 'bronzer': return [[6, 0.85 * a]];
    case 'powder': return [[0, 0.15 * a]];
    case 'concealer': return s.spot ? [[5, 0.6 * a]] : [[5, 0.75 * a]];
    case 'brows': return [[1, 0.62 * a]];
    case 'eyeshadow':
      if (s.role === 'highlight') return [[3, 0.45 * a]];
      if (s.role === 'lid') return s.lift ? [[7, a]] : s.shimmer ? [[1, 0.55 * a], [3, 0.12 * a]] : [[1, 0.6 * a]];
      if (s.role === 'depth' || s.deep) return [[1, 0.72 * a]];
      if (s.role === 'transition') return [[1, 0.5 * a]];
      return [[1, 0.7 * a]].concat(s.shimmer ? [[3, 0.15 * a]] : []);
    case 'eyeliner': return [[4, 0.8 * a]];
    case 'mascara': return [[4, 0.8 * Math.min(1, a)]];
    case 'blush': return [[1, 0.36 * a]];
    case 'highlighter': return [[3, 0.24 * a]];
    case 'lipstick': return [[2, 0.74 * Math.min(1.15, a)]];
    case 'lipliner': return [[2, 0.4 * a]];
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
  // a photo is large and does not change, so it goes up once; a video frame every time
  if (src.videoWidth || g0.up !== src) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); g0.up = src; }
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
  // On a slightly turned head the far edge of the mesh folds back over the cheek and left a bright line
  // there. Triangles facing away are skipped; which winding faces us follows from the whole face.
  let turn = 0;
  for (let i = 0; i < mesh.tri.length; i += 3) { const [a, b, c] = [mesh.tri[i] * 2, mesh.tri[i + 1] * 2, mesh.tri[i + 2] * 2]; turn += (pos[b] - pos[a]) * (pos[c + 1] - pos[a + 1]) - (pos[c] - pos[a]) * (pos[b + 1] - pos[a + 1]); }
  gl.frontFace(turn > 0 ? gl.CW : gl.CCW); // canvas y runs down, clip space y up
  const faceW = Math.hypot(pos[234 * 2] - pos[454 * 2], pos[234 * 2 + 1] - pos[454 * 2 + 1]);
  const lipIn = new Float32Array(P.lipIn.flatMap((i) => [pos[i * 2], pos[i * 2 + 1]]));
  const open = mouthOpen(Math.hypot(pos[26] - pos[28], pos[27] - pos[29]) / faceW); // points 13 and 14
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
      gl.uniform3f(uLoc('uFace'), pos[168 * 2], H - pos[168 * 2 + 1], faceW);
      gl.uniform2fv(uLoc('uIn'), lipIn); gl.uniform1f(uLoc('uOpen'), open);
      gl.uniform1f(uLoc('uBlur'), Math.max(1, faceW * 0.006));
      const aP = gl.getAttribLocation(lp, 'aPos'), aU = gl.getAttribLocation(lp, 'aUv');
      gl.bindBuffer(gl.ARRAY_BUFFER, g0.pos); gl.enableVertexAttribArray(aP); gl.vertexAttribPointer(aP, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, g0.uv); gl.enableVertexAttribArray(aU); gl.vertexAttribPointer(aU, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g0.idx); gl.enable(gl.CULL_FACE); gl.drawElements(gl.TRIANGLES, mesh.tri.length, gl.UNSIGNED_SHORT, 0); gl.disable(gl.CULL_FACE);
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
