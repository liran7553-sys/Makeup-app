import { rgbLab, labHex } from './color.js';
import { renderGL, loadMesh } from './makeup-gl.js';
import { hasStripes, stripes, underEye, drawStripeLesson, brushAt } from './brush.js';
export const meshReady = loadMesh();
// Draws makeup layers on a face, from MediaPipe Face Landmarker points.
// Same code serves the still avatar and the live mirror.
export const P = {
  oval: [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109],
  lipOut: [61,146,91,181,84,17,314,405,321,375,291,409,270,269,267,0,37,39,40,185],
  lipIn: [78,95,88,178,87,14,317,402,318,324,308,415,310,311,312,13,82,81,80,191],
  eyes: [
    { up: [33,246,161,160,159,158,157,173,133], low: [33,7,163,144,145,153,154,155,133], brow: [46,53,52,65,55], browPoly: [70,63,105,66,107,55,65,52,53,46], cheek: [50,123], bone: [117,118], temple: 127 },
    { up: [263,466,388,387,386,385,384,398,362], low: [263,249,390,373,374,380,381,382,362], brow: [276,283,282,295,285], browPoly: [300,293,334,296,336,285,295,282,283,276], cheek: [280,352], bone: [346,347], temple: 356 }
  ]
};

// Safari (every iPhone browser) ignores ctx.filter, so blur would silently do nothing and the
// makeup would show hard edges. There we blur by halving the layer a few times and scaling it back.
const CAN_FILTER = (() => { try { const x = document.createElement('canvas').getContext('2d'); if (!('filter' in x)) return false; x.filter = 'blur(2px)'; return x.filter === 'blur(2px)'; } catch { return false; } })();
const _bl = [];
function softBlur(src, px) {
  const W = src.width, H = src.height;
  if (px < 3) { // small blur: a few offset copies
    const o = _bl[8] || (_bl[8] = document.createElement('canvas'));
    if (o.width !== W || o.height !== H) { o.width = W; o.height = H; }
    const x = o.getContext('2d'), d = Math.max(0.5, px * 0.6); x.clearRect(0, 0, W, H);
    for (const [dx, dy, al] of [[0, 0, 0.4], [d, 0, 0.3], [-d, 0, 0.3], [0, d, 0.3], [0, -d, 0.3]]) { x.globalAlpha = al; x.drawImage(src, dx, dy); }
    x.globalAlpha = 1; return o;
  }
  let f = 1, cur = src, i = 0;
  while (f * 2 <= Math.max(1, px * 0.9) && i < 6) {
    f *= 2;
    const c = _bl[i] || (_bl[i] = document.createElement('canvas')), w = Math.max(1, Math.round(W / f)), h = Math.max(1, Math.round(H / f));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.clearRect(0, 0, w, h); x.drawImage(cur, 0, 0, w, h); cur = c; i++;
  }
  if (cur === src) return src;
  const o = _bl[9] || (_bl[9] = document.createElement('canvas'));
  if (o.width !== W || o.height !== H) { o.width = W; o.height = H; }
  const x = o.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.clearRect(0, 0, W, H); x.drawImage(cur, 0, 0, W, H);
  return o;
}
// Blur a canvas in place (any browser).
export function blurCanvas(c, px) {
  const x = c.getContext('2d');
  if (CAN_FILTER) { const t = document.createElement('canvas'); t.width = c.width; t.height = c.height; const y = t.getContext('2d'); y.filter = `blur(${px}px)`; y.drawImage(c, 0, 0); x.clearRect(0, 0, c.width, c.height); x.drawImage(t, 0, 0); return; }
  const b = softBlur(c, px * 1.6); if (b === c) return;
  const t = document.createElement('canvas'); t.width = c.width; t.height = c.height; t.getContext('2d').drawImage(b, 0, 0);
  x.clearRect(0, 0, c.width, c.height); x.drawImage(t, 0, 0);
}
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const avg = (pts) => ({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

function poly(x, pts, close = true) {
  x.beginPath();
  pts.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)));
  if (close) x.closePath();
}
function smoothLine(x, pts) {
  x.beginPath();
  x.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const m = lerp(pts[i], pts[i + 1], 0.5);
    x.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y);
  }
  const l = pts[pts.length - 1];
  x.lineTo(l.x, l.y);
}

// ctx: target 2D context, already sized. view: {k, ox, oy} maps source px -> canvas px.
export let useGL = !/[?&]gl=0/.test(location.search);
// 0 = lips closed, 1 = the teeth or the inside of the mouth can be seen. gap: between the inner lips, in face widths.
export const mouthOpen = (gap) => { const t = Math.max(0, Math.min(1, (gap - 0.006) / 0.014)); return t * t * (3 - 2 * t); };
// Layers are painted with blush over powder, also when a liquid or cream blush is applied before the
// powder: the picture stays the same, only the order she works in changes.
export function paintOrder(list) {
  const pi = list.findIndex((s) => s.cat === 'powder');
  if (pi < 0 || !list.slice(0, pi).some((s) => s.cat === 'blush')) return list;
  const early = list.slice(0, pi).filter((s) => s.cat === 'blush'), rest = list.filter((s) => !early.includes(s));
  rest.splice(rest.findIndex((s) => s.cat === 'powder') + 1, 0, ...early);
  return rest;
}
export function render(ctx, src, lmNorm, steps, upto, view, mirror = false) {
  if (useGL && lmNorm && renderGL(ctx, src, lmNorm, steps, upto, view, mirror)) return;
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const sw = src.videoWidth || src.naturalWidth || src.width, sh = src.videoHeight || src.naturalHeight || src.height;
  const { k, ox, oy } = view;
  const T = (x) => x.setTransform(k, 0, 0, k, ox, oy);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  T(ctx);
  if (mirror) { ctx.translate(sw, 0); ctx.scale(-1, 1); }
  ctx.drawImage(src, 0, 0, sw, sh);
  ctx.restore();
  if (!lmNorm) return;
  const L = lmNorm.map((p) => ({ x: (mirror ? 1 - p.x : p.x) * sw, y: p.y * sh }));
  const g = (ids) => ids.map((i) => L[i]);
  const faceW = dist(L[234], L[454]);
  const layer = getLayer(W, H);
  const lx = layer.getContext('2d');

  const put = (mode, alpha, blurSrc) => {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = mode;
    ctx.globalAlpha = Math.min(1, alpha);
    const px = blurSrc ? Math.max(0.5, blurSrc * k) : 0;
    if (px && CAN_FILTER) ctx.filter = `blur(${px}px)`;
    ctx.drawImage(px && !CAN_FILTER ? softBlur(layer, px * 1.6) : layer, 0, 0);
    ctx.restore();
  };
  const begin = () => { lx.setTransform(1, 0, 0, 1, 0, 0); lx.globalCompositeOperation = 'source-over'; lx.clearRect(0, 0, W, H); T(lx); };
  const cutFeatures = () => {
    lx.globalCompositeOperation = 'destination-out';
    lx.fillStyle = '#000';
    for (const e of P.eyes) { poly(lx, [...g(e.up), ...g(e.low).reverse()]); lx.fill(); poly(lx, g(e.browPoly)); lx.fill(); }
    poly(lx, g(P.lipOut)); lx.fill();
    lx.globalCompositeOperation = 'source-over';
  };

  // no lip colour inside an open mouth: her inner lip line, a little wider so the soft edge stays off the teeth
  const cutMouth = () => {
    const o = mouthOpen(dist(L[13], L[14]) / faceW); if (!o) return;
    lx.save(); lx.globalCompositeOperation = 'destination-out'; lx.globalAlpha = o; lx.lineJoin = 'round'; lx.lineWidth = faceW * 0.014;
    poly(lx, g(P.lipIn)); lx.fill(); lx.stroke(); lx.restore();
  };

  for (const s of paintOrder(steps.slice(0, upto))) {
    const c = s.c, a = s.a ?? 1;
    begin();
    switch (s.cat) {
      case 'foundation': {
        // smoothing: a blurred copy of the face, then an even tint
        lx.save(); poly(lx, ovalFull(L, g)); lx.clip();
        if (CAN_FILTER) lx.filter = `blur(${faceW * 0.012 * k}px)`;
        if (mirror) { lx.translate(sw, 0); lx.scale(-1, 1); }
        lx.drawImage(src, 0, 0, sw, sh);
        lx.restore();
        lx.filter = 'none';
        if (!CAN_FILTER) { const b = softBlur(layer, faceW * 0.02 * k); lx.setTransform(1, 0, 0, 1, 0, 0); lx.clearRect(0, 0, W, H); lx.drawImage(b, 0, 0); T(lx); }
        cutFeatures();
        put('source-over', 0.5 * a, faceW * 0.03);
        begin(); poly(lx, ovalFull(L, g)); lx.fillStyle = c; lx.fill(); cutFeatures();
        put('soft-light', 0.35 * a, faceW * 0.03);
        break;
      }
      case 'concealer': {
        // two jobs: a light half-moon under the eyes, or skin-exact dots on spots
        for (const z of concealerShapes(L, g, faceW, s)) {
          if (z.poly) { poly(lx, z.poly); lx.fillStyle = c; lx.fill(); } else dot(lx, z.circle, z.r, c);
        }
        if (s.spot) { put('source-over', 0.32 * a, faceW * 0.012); put('soft-light', 0.3 * a, faceW * 0.012); }
        else { put('soft-light', 0.6 * a, faceW * 0.02); put('source-over', 0.12 * a, faceW * 0.02); }
        break;
      }
      case 'bronzer': {
        lx.lineCap = 'round'; lx.strokeStyle = c;
        for (const q of stripes(L, s)) { lx.lineWidth = q.w0 * (q.w0 < faceW * 0.03 ? 1 : 1.6); lx.beginPath(); lx.moveTo(q.a.x, q.a.y); lx.lineTo(q.b.x, q.b.y); lx.stroke(); }
        cutFeatures();
        put('multiply', 0.3 * a, faceW * 0.045);
        break;
      }
      case 'powder': {
        poly(lx, ovalFull(L, g)); lx.fillStyle = c; lx.fill(); cutFeatures();
        put('screen', 0.06 * a, faceW * 0.03);
        break;
      }
      case 'brows': {
        for (const e of P.eyes) { poly(lx, g(e.browPoly)); lx.fillStyle = c; lx.fill(); }
        put('multiply', 0.38 * a, faceW * 0.012); put('multiply', 0.18 * a, faceW * 0.004);
        break;
      }
      case 'eyeshadow': {
        if (s.role) { eyeRole(lx, g, e => e, s, c, put, faceW, a); break; }
        const deep = s.deep;
        for (const e of P.eyes) {
          const up = g(e.up);
          poly(lx, shadowPts(g, e, deep)); lx.fillStyle = c; lx.fill();
          lx.globalCompositeOperation = 'destination-out';
          poly(lx, [...up, ...g(e.low).reverse()]); lx.fill();
          lx.globalCompositeOperation = 'source-over';
        }
        put('multiply', (deep ? 1 : 0.75) * a, faceW * 0.016);
        put('color', 0.35 * a, faceW * 0.016);
        if (deep) put('multiply', 0.5 * a, faceW * 0.022);
        if (s.shimmer) put('screen', 0.15 * a, faceW * 0.03);
        break;
      }
      case 'eyeliner': {
        for (const e of P.eyes) {
          const up = g(e.up), outer = up[0], inner = up[up.length - 1], ew = dist(outer, inner);
          const pts = up.slice().reverse();
          if (s.wing) {
            const bt = g(e.brow)[0];
            pts.push({ x: outer.x + (outer.x - inner.x) * 0.22 + (bt.x - outer.x) * 0.1, y: outer.y + (bt.y - outer.y) * 0.32 });
          }
          lx.lineCap = 'round'; lx.lineJoin = 'round';
          lx.strokeStyle = c; lx.lineWidth = ew * (s.wing ? 0.036 : 0.024);
          smoothLine(lx, pts); lx.stroke();
          // a little thicker toward the outer corner, like a real liner
          lx.lineWidth = ew * (s.wing ? 0.05 : 0.034); smoothLine(lx, pts.slice(-Math.ceil(pts.length * 0.45))); lx.stroke();
        }
        put('source-over', 0.72 * a, faceW * 0.0022);
        break;
      }
      case 'mascara': {
        // real lashes read as a darker, denser lash line, not drawn sticks
        for (const e of P.eyes) {
          const up = g(e.up), ew = dist(up[0], up[up.length - 1]);
          lx.strokeStyle = c; lx.lineCap = 'round'; lx.lineJoin = 'round';
          lx.lineWidth = ew * 0.05; smoothLine(lx, up.map((p) => ({ x: p.x, y: p.y - ew * 0.012 }))); lx.stroke();
          lx.lineWidth = ew * 0.03; smoothLine(lx, up.slice(0, 4).map((p) => ({ x: p.x, y: p.y - ew * 0.03 }))); lx.stroke(); // fuller at the outer corner
        }
        put('multiply', 0.55 * a, faceW * 0.006);
        break;
      }
      case 'blush': {
        for (const e of P.eyes) {
          const ctr = avg(g(e.cheek)), r = faceW * 0.13;
          const gr = lx.createRadialGradient(ctr.x, ctr.y, 0, ctr.x, ctr.y, r);
          gr.addColorStop(0, rgba(c, 1)); gr.addColorStop(1, rgba(c, 0));
          lx.fillStyle = gr; lx.beginPath(); lx.arc(ctr.x, ctr.y, r, 0, 7); lx.fill();
        }
        put('multiply', 0.32 * a); put('soft-light', 0.4 * a);
        break;
      }
      case 'highlighter': {
        for (const { p, r } of hlSpots(L, g, faceW)) {
          const gr = lx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
          gr.addColorStop(0, rgba(c, 1)); gr.addColorStop(1, rgba(c, 0));
          lx.fillStyle = gr; lx.beginPath(); lx.arc(p.x, p.y, r, 0, 7); lx.fill();
        }
        put('screen', 0.28 * a);
        break;
      }
      case 'lipstick': {
        poly(lx, g(P.lipOut)); lx.fillStyle = c; lx.fill();
        cutMouth();
        put('color', 0.55 * a, faceW * 0.004);
        put('multiply', 0.55 * a, faceW * 0.004);
        put('soft-light', 0.3 * a, faceW * 0.004);
        break;
      }
      case 'lipliner': {
        // a defined edge on the lip line, filled a little inward so no "frame" shows when the lipstick wears
        lx.save(); poly(lx, g(P.lipOut)); lx.clip();
        lx.strokeStyle = c; lx.lineJoin = 'round'; lx.lineWidth = faceW * 0.022; poly(lx, g(P.lipOut)); lx.stroke();
        lx.restore();
        cutMouth();
        put('color', 0.5 * a, faceW * 0.003);
        put('multiply', 0.6 * a, faceW * 0.003);
        break;
      }
    }
  }
}

// A professional eye is built in four roles, light to dark, matte before shimmer:
// transition (soft matte in the crease), depth (outer V), lid (shimmer on the moving lid),
// highlight (inner corner + a touch under the brow arch).
const browAtFn = (br) => (t) => { const f = t * (br.length - 1), i = Math.min(br.length - 2, Math.floor(f)); return lerp(br[i], br[i + 1], f - i); };
export function roleShapes(g, e, role, faceW) {
  const up = g(e.up), low = g(e.low), n = up.length, browAt = browAtFn(g(e.brow)), ew = dist(up[0], up[n - 1]);
  const at = (j) => browAt(j / (n - 1)); // brow point above lid point j (j=0 is the outer corner, and so is the brow's first point)
  switch (role) {
    case 'transition': {
      const part = up.slice(0, Math.ceil(n * 0.8));
      const lo = part.map((p, j) => lerp(p, at(j), 0.3)), hi = part.map((p, j) => lerp(p, at(j), 0.72));
      const tip = { x: up[0].x + (up[0].x - up[n - 1].x) * 0.16, y: up[0].y - ew * 0.22 };
      return [{ poly: [tip, ...lo, ...hi.reverse()] }];
    }
    case 'depth': return [{ poly: shadowPts(g, e, true) }];
    case 'lid': return [{ poly: [...up, ...up.slice().reverse().map((p, j) => lerp(p, at(n - 1 - j), 0.36))], cut: [...up, ...low.slice().reverse()] }];
    case 'highlight': {
      const inner = up[n - 1];
      return [{ circle: { x: inner.x + (inner.x - up[0].x) * 0.02, y: inner.y - ew * 0.04 }, r: ew * 0.13 },
        { circle: lerp(browAt(0.4), up[3], 0.38), r: ew * 0.12 }];
    }
  }
  return [];
}
function eyeRole(lx, g, _, s, c, put, faceW, a) {
  for (const e of P.eyes) for (const z of roleShapes(g, e, s.role, faceW)) {
    lx.fillStyle = c;
    if (z.poly) { poly(lx, z.poly); lx.fill(); } else dot(lx, z.circle, z.r, c);
    // never paint on the eye itself
    const up = g(e.up), low = g(e.low);
    lx.globalCompositeOperation = 'destination-out'; poly(lx, [...up, ...low.reverse()]); lx.fill(); lx.globalCompositeOperation = 'source-over';
  }
  switch (s.role) {
    case 'transition': put('multiply', 0.55 * a, faceW * 0.03); put('color', 0.22 * a, faceW * 0.03); break;
    case 'depth': put('multiply', 0.45 * a, faceW * 0.038); put('color', 0.2 * a, faceW * 0.038); put('multiply', 0.25 * a, faceW * 0.055); break; // the whole outer third now, so softer and lighter
    case 'lid':
      if (s.lift) { put('source-over', 0.3 * a, faceW * 0.012); put('screen', 0.2 * a, faceW * 0.016); break; }
      if (!s.shimmer) { put('multiply', 0.5 * a, faceW * 0.012); put('color', 0.35 * a, faceW * 0.012); break; }
      put('multiply', 0.45 * a, faceW * 0.01); put('color', 0.35 * a, faceW * 0.01); put('screen', 0.28 * a, faceW * 0.016); break;
    case 'highlight': put('screen', 0.38 * a, faceW * 0.016); break;
  }
}

// A soft round dab: full colour in the middle, nothing at the edge.
function dot(x, p, r, c) {
  const gr = x.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
  gr.addColorStop(0, rgba(c, 1)); gr.addColorStop(0.55, rgba(c, 0.7)); gr.addColorStop(1, rgba(c, 0));
  x.fillStyle = gr; x.beginPath(); x.arc(p.x, p.y, r, 0, 7); x.fill();
}
// The face outline ends at the top of the forehead mesh, below the hairline. Lift the forehead
// part toward the hairline so foundation covers the whole forehead.
function ovalFull(L, g) {
  const c = L[168], top = L[10], lift = dist(c, top) * 0.16;
  return g(P.oval).map((p) => { if (p.y >= c.y) return p; const t = (c.y - p.y) / Math.max(1, c.y - top.y); const d = dist(p, c) || 1; return { x: p.x + (p.x - c.x) / d * lift * t * 0.4, y: p.y - lift * t }; });
}

const DEEP_W = 0.33;
// how far along the eye's width lid point i is, 0 at the outer corner, 1 at the inner
const widthAt = (up, i) => { const a = up[0], b = up.at(-1), dx = b.x - a.x, dy = b.y - a.y; return ((up[i].x - a.x) * dx + (up[i].y - a.y) * dy) / (dx * dx + dy * dy); };
export function shadowPts(g, e, deep) {
  const up = g(e.up), br = g(e.brow), n = up.length;
  const browAt = (t) => { const f = t * (br.length - 1), i = Math.min(br.length - 2, Math.floor(f)); return lerp(br[i], br[i + 1], f - i); };
  if (deep) {
    // the outer third of the lid, as the step text says (it used to reach 46%)
    const cutAt = up.findIndex((_, i) => i && widthAt(up, i) > DEEP_W), k = cutAt < 1 ? n - 1 : cutAt, w0 = widthAt(up, k - 1), w1 = widthAt(up, k);
    const f = k - 1 + (DEEP_W - w0) / (w1 - w0 || 1), part = [...up.slice(0, k), lerp(up[k - 1], up[k], f - (k - 1))];
    const pos = part.map((_, i) => (i < k ? i : f)); // where each point sits along the lid
    const outer = part[0], inner = up[n - 1];
    const tip = { x: outer.x + (outer.x - inner.x) * 0.12, y: outer.y - dist(outer, inner) * 0.08 };
    return [tip, ...part, ...part.slice().reverse().map((p, j) => lerp(p, browAt(pos[part.length - 1 - j] / (n - 1)), 0.62))];
  }
  return [...up, ...up.slice().reverse().map((p, j) => lerp(p, browAt((n - 1 - j) / (n - 1)), 0.55))];
}
export const hlSpots = (L, g, faceW) => [...P.eyes.map((e) => ({ p: avg(g(e.bone)), r: faceW * 0.06 })), { p: lerp(L[6], L[197], 0.5), r: faceW * 0.035 }, { p: { x: L[0].x, y: L[0].y - faceW * 0.025 }, r: faceW * 0.02 }];

// Concealer: the under-eye hollow,
// or small dots where redness usually sits (sides of the nose, chin).
export function concealerShapes(L, g, faceW, s) {
  if (s.spot) return [{ circle: lerp(L[129], L[205], 0.25), r: faceW * 0.035 }, { circle: lerp(L[358], L[425], 0.25), r: faceW * 0.035 }, { circle: lerp(L[152], L[17], 0.45), r: faceW * 0.04 }];
  // the whole hollow, from the inner corner to a small lift at the outer one, on her own mesh points
  return underEye(L).map((poly) => ({ poly }));
}

// Where on the face a step goes, as shapes in source pixels.
function zones(L, g, faceW, s) {
  const out = [];
  switch (s.cat) {
    case 'foundation': case 'powder': out.push({ poly: g(P.oval), whole: true }); break;
    case 'concealer': out.push(...concealerShapes(L, g, faceW, s)); break;
    case 'brows': for (const e of P.eyes) out.push({ poly: g(e.browPoly), eye: e }); break;
    case 'eyeshadow': for (const e of P.eyes) out.push(...(s.role ? roleShapes(g, e, s.role, faceW) : [{ poly: shadowPts(g, e, s.deep) }]).map((z) => ({ ...z, eye: e }))); break;
    case 'eyeliner': case 'mascara': for (const e of P.eyes) out.push({ line: g(e.up), w: dist(g(e.up)[0], g(e.up).at(-1)) * 0.12, eye: e }); break;
    case 'bronzer': for (const q of stripes(L, s)) out.push({ line: [q.a, lerp(q.a, q.b, 0.5), q.b], w: q.w0 }); break;
    case 'blush': for (const e of P.eyes) {
      // high and outside: a slanted ellipse toward the temple, starting two fingers away from the nose
      const c = avg(g(e.cheek)), tp = L[e.temple], an = Math.atan2(tp.y - c.y, tp.x - c.x), r = faceW * 0.115, o = { x: c.x + Math.cos(an) * r * 0.55, y: c.y + Math.sin(an) * r * 0.55 };
      out.push({ poly: Array.from({ length: 28 }, (_, i) => { const t = i / 28 * Math.PI * 2, u = Math.cos(t) * r * 1.25, v = Math.sin(t) * r * 0.62; return { x: o.x + u * Math.cos(an) - v * Math.sin(an), y: o.y + u * Math.sin(an) + v * Math.cos(an) }; }) });
    } break;
    case 'highlighter': for (const { p, r } of hlSpots(L, g, faceW)) out.push({ circle: p, r }); break;
    case 'lipstick': out.push({ poly: g(P.lipOut), hole: mouthOpen(dist(L[13], L[14]) / faceW) > 0.5 ? g(P.lipIn) : null }); break;
    case 'lipliner': {
      const o = g(P.lipOut);
      out.push({ line: [...o, o[0], o[1]], w: faceW * 0.018 });
      out.push({ circle: L[17], r: faceW * 0.014 }); // the dot in the middle of the lower lip
      break;
    }
  }
  return out;
}

// Which way the hand moves in a step: arrows [from, to] in source pixels.
function strokes(L, g, faceW, s) {
  const out = [];
  const up = (p, d) => ({ x: p.x, y: p.y - d });
  switch (s.cat) {
    case 'foundation': case 'powder': {
      const c = L[195];
      for (const to of [L[234], L[454]]) out.push([lerp(c, to, 0.25), lerp(c, to, 0.78)]);
      out.push([lerp(c, L[10], 0.35), lerp(c, L[10], 0.85)]);
      break;
    }
    case 'concealer':
      if (s.spot) for (const z of concealerShapes(L, g, faceW, s)) out.push([z.circle, { x: z.circle.x, y: z.circle.y + z.r * 2.2 }]);
      else for (const e of P.eyes) { const low = g(e.low), ew = dist(low[0], low.at(-1)); out.push([{ x: low.at(-1).x, y: low.at(-1).y + ew * 0.18 }, { x: low[4].x, y: low[4].y + ew * 0.24 }]); }
      break;
    case 'brows':
      // in the order the step text teaches: a fine line under the tail out to its point, short hairs
      // from the middle up and outward, and the start last with small strokes straight up
      for (const e of P.eyes) {
        const b = g(e.brow), top = g(e.browPoly).slice(0, 5); // both run from the tail (0) to the start (4)
        out.push([b[1], b[0]], [b[2], lerp(top[2], top[1], 0.6)], [lerp(top[4], b[4], 0.95), lerp(b[4], top[4], 0.95)]);
      }
      break;
    case 'eyeshadow':
      for (const e of P.eyes) {
        const u = g(e.up), b = g(e.brow), ew = dist(u[0], u.at(-1)), n = u.length, at = browAtFn(b);
        if (s.role === 'transition') { const m = Math.floor(n * 0.6), ab = (j) => at(j / (n - 1)); out.push([lerp(u[m], ab(m), 0.5), lerp(u[1], ab(1), 0.55)], [lerp(u[2], ab(2), 0.5), lerp(u[m], ab(m), 0.55)]); continue; }
        if (s.role === 'lid') { out.push([up(u.at(-2), ew * 0.2), up(u[1], ew * 0.2)]); continue; }
        if (s.role === 'highlight') { out.push([up(u.at(-1), ew * 0.02), lerp(u.at(-1), u.at(-2), -0.6)]); continue; }
        if (s.deep || s.role === 'depth') out.push([u[1], lerp(u[0], b[0], 0.55)]);
        else out.push([up(u.at(-2), ew * 0.22), up(u[1], ew * 0.26)]);
      }
      break;
    case 'eyeliner':
      for (const e of P.eyes) {
        const u = g(e.up), ew = dist(u[0], u.at(-1));
        out.push([up(u.at(-2), ew * 0.06), up(u[0], ew * 0.06)]);
        if (s.wing) { const bt = g(e.brow)[0]; out.push([u[0], { x: u[0].x + (u[0].x - u.at(-1).x) * 0.22, y: u[0].y + (bt.y - u[0].y) * 0.32 }]); }
      }
      break;
    case 'mascara':
      // a fan, as the step text teaches (QA-54): inner corner up and a little in, middle straight up,
      // outer corner up and out. u runs from the outer corner (0) to the inner one.
      for (const e of P.eyes) {
        const u = g(e.up), n = u.length, ew = dist(u[0], u.at(-1)), ix = (u.at(-1).x - u[0].x) / ew, iy = (u.at(-1).y - u[0].y) / ew;
        const fan = (p, h, sx) => ({ x: p.x + ix * ew * sx, y: p.y - h + iy * ew * sx });
        const pi = u[n - 2], pm = u[Math.floor(n / 2)], po = u[1];
        out.push([pi, fan(pi, ew * 0.3, 0.1)], [pm, up(pm, ew * 0.38)], [po, fan(po, ew * 0.3, -0.18)]);
      }
      break;
    case 'blush':
      for (const e of P.eyes) { const c = avg(g(e.cheek)); out.push([c, lerp(c, L[e.temple], 0.62)]); }
      break;
    case 'highlighter':
      for (const e of P.eyes) { const c = avg(g(e.bone)); out.push([lerp(c, L[e.temple], -0.15), lerp(c, L[e.temple], 0.5)]); }
      break;
    case 'lipliner': {
      // X on the cupid's bow, a dot in the middle of the lower lip, then from each corner inward in short strokes
      // two short strokes crossing on the dip of the bow, each from above one peak down past the centre
      const d = faceW * 0.045, c0 = L[0];
      out.push([{ x: c0.x - d, y: c0.y - d * 0.55 }, { x: c0.x + d * 0.6, y: c0.y + d * 0.35 }], [{ x: c0.x + d, y: c0.y - d * 0.55 }, { x: c0.x - d * 0.6, y: c0.y + d * 0.35 }]);
      out.push([L[61], lerp(L[61], L[0], 0.45)], [L[291], lerp(L[291], L[0], 0.45)]);
      break;
    }
    case 'setting': {
      // setting spray: an X, then a T (makeup artist + researcher 2026-12-20 20:13/20:27)
      const tl = L[103], tr = L[332], bl = L[172], br = L[397];
      out.push([lerp(tl, br, 0.08), lerp(tl, br, 0.92)], [lerp(tr, bl, 0.08), lerp(tr, bl, 0.92)]);
      out.push([lerp(L[103], L[105], 0.45), lerp(L[332], L[334], 0.45)], [L[9], lerp(L[9], L[152], 0.92)]);
      break;
    }
    case 'lipstick': {
      const c = lerp(L[0], L[13], 0.5);
      // smiling: a straight line to the corner would run over her teeth, so it stops on the lip itself
      if (mouthOpen(dist(L[13], L[14]) / faceW) > 0.5) { out.push([c, lerp(L[40], L[80], 0.5)], [c, lerp(L[270], L[310], 0.5)]); break; }
      out.push([c, lerp(c, L[61], 0.85)], [c, lerp(c, L[291], 0.85)]);
      break;
    }
  }
  return out;
}

// Live guide: marks the area for the current step on the real face, and animates
// arrows that show where to start and which way to spread. phase: seconds since the
// step began (0 and still = no motion).
// Brow map (designer 2026-12-20 16:19): three lines from the wing of the nose to where her brow
// should start (straight up), peak (through the pupil) and end (through the outer eye corner).
// Per eye: [nose wing, pupil, outer corner]. Computed on the original points, mirrored like the rest.
const BROW_MAP = [[129, 468, 33], [358, 473, 263]];
function hitBrow(A, d, mid) {
  // where the ray A + t·d first crosses her brow's middle line (extended a little past both ends)
  const ext = [lerp(mid[0], mid[1], -0.6), ...mid, lerp(mid.at(-1), mid.at(-2), -0.9)];
  let best = null;
  for (let j = 0; j < ext.length - 1; j++) {
    const p = ext[j], q = ext[j + 1], ex = q.x - p.x, ey = q.y - p.y, den = d.x * ey - d.y * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((p.x - A.x) * ey - (p.y - A.y) * ex) / den, u = ((p.x - A.x) * d.y - (p.y - A.y) * d.x) / den;
    if (t > 0 && u >= 0 && u <= 1 && (!best || t < best.t)) best = { t, x: A.x + d.x * t, y: A.y + d.y * t };
  }
  return best;
}
export function browMap(L, g) {
  const up0 = { x: L[10].x - L[152].x, y: L[10].y - L[152].y }, n = Math.hypot(up0.x, up0.y), up = { x: up0.x / n, y: up0.y / n };
  return P.eyes.map((e, i) => {
    const [a, iris, outer] = BROW_MAP[i].map((j) => L[j]);
    if (!a || !iris || !outer) return null;
    const top = g(e.browPoly).slice(0, 5), bot = g(e.brow), mid = top.map((p, j) => lerp(p, bot[j], 0.5)); // tail (0) -> start (4)
    const dir = (b) => ({ x: b.x - a.x, y: b.y - a.y });
    const pts = [up, dir(iris), dir(outer)].map((d) => hitBrow(a, d, mid));
    return pts.every(Boolean) ? { eye: e, a, pts } : null;
  }).filter(Boolean);
}
function drawBrowMap(ctx, L, g, eye, lw, phase, still, labels, k) {
  const dur = 0.7, fadeAt = 5;
  const lineA = still ? 0.55 : phase < fadeAt ? 1 : Math.max(0, 1 - (phase - fadeAt) / 0.6);
  const fs = Math.max(13, lw * k * 8.5) / k;
  ctx.font = `700 ${fs}px Assistant, Arial, sans-serif`; ctx.textAlign = 'center';
  for (const m of browMap(L, g).filter((m) => eye == null || m.eye === P.eyes[eye])) {
    m.pts.forEach((p, i) => {
      const grow = still ? 1 : Math.max(0, Math.min(1, (phase - i * dur) / dur)), e = 1 - (1 - grow) ** 3;
      if (lineA > 0 && e > 0) {
        const tip = lerp(m.a, p, e);
        ctx.globalAlpha = lineA;
        for (const [col, w] of [['rgba(15,11,13,.5)', lw * 2.6], ['#FFF4EA', lw * 1.3]]) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(m.a.x, m.a.y); ctx.lineTo(tip.x, tip.y); ctx.stroke(); }
        ctx.fillStyle = '#FFF4EA'; ctx.beginPath(); ctx.arc(m.a.x, m.a.y, lw * 1.8, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
      // the point pops in when its line arrives, and stays for the whole brow step
      const pop = still ? 1 : Math.max(0, Math.min(1, (phase - (i + 1) * dur) / 0.35));
      if (pop <= 0) return;
      const sc = 0.4 + 0.6 * (1 - (1 - pop) ** 3);
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x, p.y, lw * 4.2 * sc, 0, 7); ctx.fill();
      ctx.fillStyle = '#7A1F35'; ctx.beginPath(); ctx.arc(p.x, p.y, lw * 2.6 * sc, 0, 7); ctx.fill();
      const lab = labels?.[i]; if (!lab) return;
      const ty = i === 0 ? p.y + lw * 4.2 + fs : p.y - lw * 5.2;
      ctx.globalAlpha = pop; ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(15,11,13,.75)'; ctx.lineWidth = fs * 0.22; ctx.strokeText(lab, p.x, ty);
      ctx.fillStyle = '#fff'; ctx.fillText(lab, p.x, ty);
      ctx.globalAlpha = 1;
    });
  }
}

// Whole-face steps: her face stays lit and what is around it goes a little darker, with no line drawn.
// A drawn outline has to meet her hairline exactly, and the points stop below it: it cut the forehead of
// every other face. This follows the tilt and size of her head, reaches past the hairline, and has no edge.
function spotlight(ctx, L, faceW) {
  const chin = L[152], top = L[10], h = dist(chin, top) || 1, ux = (top.x - chin.x) / h, uy = (top.y - chin.y) / h;
  const mid = lerp(L[234], L[454], 0.5), off = (mid.x - chin.x) * -uy + (mid.y - chin.y) * ux; // a turned head sits beside the chin line
  const c = { x: chin.x + ux * h * 0.62 - uy * off * 0.6, y: chin.y + uy * h * 0.62 + ux * off * 0.6 };
  ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(Math.atan2(ux, -uy)); ctx.scale(Math.max(faceW, h * 0.74) * 0.6, h * 0.76);
  const gr = ctx.createRadialGradient(0, 0, 0.9, 0, 0, 1.45);
  gr.addColorStop(0, 'rgba(15,11,13,0)'); gr.addColorStop(0.45, 'rgba(15,11,13,.26)'); gr.addColorStop(1, 'rgba(15,11,13,.5)');
  ctx.fillStyle = gr; ctx.fillRect(-60, -60, 120, 120); ctx.restore();
}

export function drawGuide(ctx, src, lmNorm, step, view, mirror, phase = 0, still = false, eye = null, opt = {}) {
  if (!lmNorm || !step) return;
  const sw = src.videoWidth || src.naturalWidth || src.width, sh = src.videoHeight || src.naturalHeight || src.height;
  const L = lmNorm.map((p) => ({ x: (mirror ? 1 - p.x : p.x) * sw, y: p.y * sh }));
  const g = (ids) => ids.map((i) => L[i]);
  const faceW = dist(L[234], L[454]);
  const { k, ox, oy } = view;
  ctx.save();
  ctx.setTransform(k, 0, 0, k, ox, oy);
  const lw = Math.max(1.6, ctx.canvas.width / 260) / k;
  const breathe = still ? 0.5 : 0.5 + 0.5 * Math.sin(phase * Math.PI * 2 / 2.4);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  // cream steps show the product itself: stripes laid by a brush, then blended (no dashed frame on top)
  if (hasStripes(step)) { drawStripeLesson(ctx, L, faceW, step, phase, still, opt, src, sw, sh, mirror); ctx.restore(); return; }
  for (const z of zones(L, g, faceW, step).filter((z) => !z.eye || eye == null || z.eye === P.eyes[eye])) {
    if (z.whole) { spotlight(ctx, L, faceW); continue; }
    ctx.beginPath();
    if (z.poly) poly(ctx, z.poly);
    if (z.hole) { z.hole.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); }
    if (z.circle) ctx.arc(z.circle.x, z.circle.y, z.r, 0, 7);
    else if (z.line) smoothLine(ctx, z.line);
    ctx.setLineDash([]);
    if (z.line) { ctx.strokeStyle = rgba(step.c, 0.3 + 0.15 * breathe); ctx.lineWidth = z.w; ctx.stroke(); }
    else { ctx.fillStyle = `rgba(244,217,198,${0.08 + 0.1 * breathe})`; ctx.fill('evenodd'); ctx.fillStyle = rgba(step.c, 0.14); ctx.fill('evenodd'); }
    ctx.setLineDash([lw * 3, lw * 3.5]); ctx.lineDashOffset = still ? 0 : -phase * lw * 8;
    ctx.strokeStyle = 'rgba(15,11,13,.35)'; ctx.lineWidth = lw * 2.4; ctx.stroke();
    ctx.strokeStyle = '#F4D9C6'; ctx.lineWidth = lw * 1.4; ctx.stroke();
  }
  ctx.setLineDash([]);
  if (step.cat === 'setting') {
    // a soft mist in front of the face
    const c = L[195], r = faceW * 0.85, gr = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
    gr.addColorStop(0, `rgba(255,255,255,${0.1 + 0.12 * breathe})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, 7); ctx.fill();
  }
  if (step.cat === 'brows') drawBrowMap(ctx, L, g, eye, lw, phase, still, opt.browLabels, k);
  // the brow map plays first; the hand strokes follow it after 5 seconds
  const ph = step.cat === 'brows' && !still ? phase - 5.6 : phase;
  const st = strokes(L, g, faceW, step), per = st.length / (EYE_CATS.has(step.cat) ? 2 : 1);
  const shown = st.filter((_, i) => eye == null || !EYE_CATS.has(step.cat) || Math.floor(i / per) === eye), spray = step.cat === 'setting';
  // one hand, one stroke at a time: 0.9s each, a short lift between them, then the lesson starts over
  const ONE = 0.9, SLOT = 1.1, loop = shown.length * SLOT + 0.9, now = ph % loop;
  shown.forEach(([a, b], i) => {
    if (ph < 0) return;
    // numbered order for the spray (X, then T)
    // draw from a toward b over the first 40% of a 2.4s cycle, hold, then fade out
    const cyc = still ? 1 : (((ph - i * 0.3) % 2.4) + 2.4) % 2.4 / 2.4;
    const grow = spray || still ? Math.min(1, cyc / 0.4) : Math.max(0, Math.min(1, (now - i * SLOT) / ONE)), e = spray ? 1 - (1 - grow) ** 3 : grow * grow * (3 - 2 * grow);
    const alpha = still ? 1 : spray ? (cyc > 0.85 ? (1 - cyc) / 0.15 : 1) : Math.min(1, (loop - now) / 0.4);
    if (e <= 0.02) return;
    const tip = lerp(a, b, e), ang = Math.atan2(tip.y - a.y, tip.x - a.x), hl = lw * 5;
    for (const [col, w] of [['rgba(15,11,13,.45)', lw * 3.6], ['#fff', lw * 2]]) {
      ctx.globalAlpha = alpha; ctx.strokeStyle = col; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(tip.x, tip.y);
      ctx.moveTo(tip.x - hl * Math.cos(ang - 0.5), tip.y - hl * Math.sin(ang - 0.5)); ctx.lineTo(tip.x, tip.y);
      ctx.lineTo(tip.x - hl * Math.cos(ang + 0.5), tip.y - hl * Math.sin(ang + 0.5));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });
  if (!spray && !still && ph >= 0 && shown.length) {
    const i = Math.min(shown.length - 1, Math.floor(now / SLOT)), f = Math.max(0, Math.min(1, (now - i * SLOT) / ONE)), [a, b] = shown[i];
    const p = lerp(a, b, f * f * (3 - 2 * f)), idle = now > shown.length * SLOT;
    // soft tools wiggle a little as they buff
    const wob = ['foundation', 'powder', 'blush', 'eyeshadow'].includes(step.cat) ? faceW * (step.cat === 'eyeshadow' ? 0.006 : 0.014) : 0;
    brushAt(ctx, { x: p.x + Math.cos(now * 14) * wob, y: p.y + Math.sin(now * 14) * wob }, L, faceW, step, idle ? Math.max(0, 1 - (now - shown.length * SLOT) / 0.3) : 1);
  }
  if (step.cat === 'setting') {
    // the order of the spray, numbered on top of the arrows: a little way along each stroke so they never overlap
    st.forEach(([a, b], i) => {
      const q = lerp(a, b, [0.16, 0.16, 0.12, 0.42][i] ?? 0.2), r = lw * 8, fs = r * 1.15;
      ctx.fillStyle = '#7A1F35'; ctx.strokeStyle = '#fff'; ctx.lineWidth = lw * 1.4;
      ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = `700 ${fs}px Assistant, Arial, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), q.x, q.y + fs * 0.06); ctx.textBaseline = 'alphabetic';
    });
  }
  ctx.restore();
}

let _layer;
function getLayer(w, h) {
  if (!_layer) _layer = document.createElement('canvas');
  if (_layer.width !== w || _layer.height !== h) { _layer.width = w; _layer.height = h; }
  return _layer;
}

// Is there enough light? The cheeks answer for light skin, but deep skin is dark in full daylight too (QA-260),
// so there the whites of the eyes answer. 0..255; the brightest fifth is skipped (the catchlight is not the white).
const LIGHT_CHEEK = 90, LIGHT_EYE = 125;
const eyeC = document.createElement('canvas'), eyeX = eyeC.getContext('2d', { willReadFrequently: true });
function eyeWhite(src, lm, w, h) {
  let best = 0;
  for (const e of P.eyes) {
    const pts = [...e.up, ...[...e.low].reverse()].map((i) => ({ x: lm[i].x * w, y: lm[i].y * h }));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), x0 = Math.min(...xs), y0 = Math.min(...ys), bw = Math.max(...xs) - x0, bh = Math.max(...ys) - y0;
    if (bw < 6 || bh < 2) continue;
    const k = Math.min(1, 64 / bw), cw = Math.ceil(bw * k), ch = Math.ceil(bh * k);
    eyeC.width = cw; eyeC.height = ch;
    // cut to the eye outline, so no lid skin or lashes around it are counted
    eyeX.beginPath(); pts.forEach((p, i) => eyeX[i ? 'lineTo' : 'moveTo']((p.x - x0) * k, (p.y - y0) * k)); eyeX.clip();
    eyeX.drawImage(src, x0, y0, bw, bh, 0, 0, bw * k, bh * k);
    const d = eyeX.getImageData(0, 0, cw, ch).data, v = [];
    for (let i = 0; i < d.length; i += 4) {
      const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
      if (d[i + 3] > 250 && mx && (mx - mn) / mx < 0.35) v.push(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]);
    }
    if (v.length < 8) continue;
    v.sort((a, b) => b - a); best = Math.max(best, v[Math.floor(v.length * 0.2)]);
  }
  return best;
}
// la, lb: brightness of the two cheeks. The same rule for the live selfie checks and for the photo itself.
export function lightOf(src, lm, w, h, la, lb) {
  return { bright: (la + lb) / 2 > LIGHT_CHEEK || eyeWhite(src, lm, w, h) > LIGHT_EYE, even: Math.abs(la - lb) / Math.max(la, lb, 60) < 0.18, side: la > lb ? 'a' : 'b' };
}

// Skin colour, corrected for the room's light.
// 1) White balance from the whites of the eyes (always in the photo), else gray-world.
// 2) Sample both cheeks and the forehead, drop the brightest/darkest 20% (shine, shadow), take the Lab median.
// 3) Light checks from the same pixels: bright enough, and even from left to right.
export function measureSkin(img, lmNorm) {
  const w = img.naturalWidth || img.videoWidth || img.width, h = img.naturalHeight || img.videoHeight || img.height;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, w, h);
  const L = lmNorm.map((p) => ({ x: p.x * w, y: p.y * h }));
  const faceW = dist(L[234], L[454]);
  const box = (pts, pad = 0) => { const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y); const x0 = Math.floor(Math.min(...xs) - pad), y0 = Math.floor(Math.min(...ys) - pad); return { x0, y0, w: Math.ceil(Math.max(...xs) + pad) - x0, h: Math.ceil(Math.max(...ys) + pad) - y0 }; };
  const inPoly = (pts, px, py) => { let o = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a.y > py) !== (b.y > py) && px < (b.x - a.x) * (py - a.y) / (b.y - a.y) + a.x) o = !o; } return o; };
  // whites of the eyes: inside the eye outline, bright and low-saturation pixels (not iris, not lashes)
  const white = [];
  for (const e of P.eyes) {
    const pts = [...e.up.map((i) => L[i]), ...e.low.map((i) => L[i]).reverse()], b = box(pts);
    if (b.w < 4 || b.h < 2) continue;
    const d = x.getImageData(b.x0, b.y0, b.w, b.h).data, cand = [];
    for (let yy = 0; yy < b.h; yy++) for (let xx = 0; xx < b.w; xx++) {
      if (!inPoly(pts, b.x0 + xx + 0.5, b.y0 + yy + 0.5)) continue;
      const k = (yy * b.w + xx) * 4, r = d[k], g = d[k + 1], bl = d[k + 2], mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
      if (mx > 60 && (mx - mn) / mx < 0.35) cand.push([r, g, bl, r + g + bl]);
    }
    cand.sort((p, q) => q[3] - p[3]);
    white.push(...cand.slice(0, Math.max(3, Math.floor(cand.length * 0.3))));
  }
  // skin patches
  const patch = (p, r) => { const d = x.getImageData(Math.round(p.x - r), Math.round(p.y - r), Math.round(r * 2), Math.round(r * 2)).data, o = []; for (let k = 0; k < d.length; k += 4) o.push([d[k], d[k + 1], d[k + 2]]); return o; };
  const r = Math.max(3, faceW * 0.045);
  const cheekA = patch(lerp(L[50], L[205], 0.3), r), cheekB = patch(lerp(L[280], L[425], 0.3), r), brow = patch(lerp(L[151], L[9], 0.35), r * 0.9);
  const skin = [...cheekA, ...cheekB, ...brow];
  let gain = [1, 1, 1], wb = 'gray';
  if (white.length >= 12) {
    const m = [0, 1, 2].map((i) => white.reduce((s, p) => s + p[i], 0) / white.length), avgM = (m[0] + m[1] + m[2]) / 3;
    // sclera is a little warm even in white light, so correct only part of the way
    gain = m.map((v) => (avgM / v) ** 0.6); wb = 'eyes';
  } else {
    const m = [0, 1, 2].map((i) => skin.reduce((s, p) => s + p[i], 0) / skin.length), avgM = (m[0] + m[1] + m[2]) / 3;
    gain = m.map((v) => (avgM / v) ** 0.25); // skin is not gray: only a gentle nudge
  }
  gain = gain.map((g) => Math.max(0.82, Math.min(1.22, g)));
  const labs = skin.map((p) => rgbLab(p.map((v, i) => Math.min(255, v * gain[i])))).sort((p, q) => p[0] - q[0]);
  const keep = labs.slice(Math.floor(labs.length * 0.2), Math.ceil(labs.length * 0.8));
  const med = (i) => { const v = keep.map((p) => p[i]).sort((a, b) => a - b); return v[v.length >> 1]; };
  const lab = [med(0), med(1), med(2)];
  const luma = (ps) => ps.reduce((s, p) => s + 0.3 * p[0] + 0.59 * p[1] + 0.11 * p[2], 0) / ps.length;
  const la = luma(cheekA), lb = luma(cheekB);
  const light = lightOf(img, lmNorm, w, h, la, lb);
  return { lab, hex: labHex(lab), wb, light };
}
// Kept for callers that only need a hex.
export const skinTone = (img, lmNorm) => measureSkin(img, lmNorm).hex;

// Crop around the face, in source pixels, for the avatar view.
export function faceCrop(lmNorm, sw, sh, aspect = 0.8) {
  const xs = lmNorm.map((p) => p.x * sw), ys = lmNorm.map((p) => p.y * sh);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  let h = (Math.max(...ys) - Math.min(...ys)) * 1.45, w = h * aspect;
  w = Math.min(w, sw); h = Math.min(h, sh);
  return { x: Math.max(0, Math.min(sw - w, cx - w / 2)), y: Math.max(0, Math.min(sh - h, cy - h / 2 - h * 0.03)), w, h };
}

// ---------- focus: zoom the mirror to where the current step goes ----------
export const EYE_CATS = new Set(['brows', 'eyeshadow', 'eyeliner', 'mascara']);
// How close the mirror may come, relative to framing the whole face.
const MAXZ = { brows: 2.3, eyeshadow: 2.3, eyeliner: 2.4, mascara: 2.3, lipstick: 2, lipliner: 2.2, blush: 1.15, highlighter: 1.15, concealer: 1.4, bronzer: 1, foundation: 1, powder: 1, setting: 1 };
export const maxZoom = (step) => (step ? MAXZ[step.cat] ?? 1 : 1);
// Bounding box (source px) of the step's area; eye steps only the active eye. Padded 35%.
export function focusBox(lmNorm, step, sw, sh, mirror, eye = 0) {
  const L = lmNorm.map((p) => ({ x: (mirror ? 1 - p.x : p.x) * sw, y: p.y * sh }));
  const g = (ids) => ids.map((i) => L[i]), faceW = dist(L[234], L[454]);
  let zs = zones(L, g, faceW, step);
  if (EYE_CATS.has(step.cat)) zs = zs.filter((z) => z.eye === P.eyes[eye]);
  const pts = zs.flatMap((z) => z.poly || z.line || [{ x: z.circle.x - z.r, y: z.circle.y - z.r }, { x: z.circle.x + z.r, y: z.circle.y + z.r }]);
  if (!pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const px = (x1 - x0) * 0.35, py = (y1 - y0) * 0.35, m = faceW * 0.06;
  return { x0: x0 - px - m, x1: x1 + px + m, y0: y0 - py - m, y1: y1 + py + m, faceW };
}
