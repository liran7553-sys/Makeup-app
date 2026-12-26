// The working hand, drawn on her own face: a brush that moves, the stripe of product it leaves
// behind the tip, and then the blending. Learned from how artists film it (Liran 2026-12-26):
// first every stripe, crisp and clearly visible; only then a round brush softens them.
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const rgba = (h, a) => `rgba(${rgb(h).join()},${a})`;
const tone = (h, t) => { const to = t > 0 ? 255 : 0, k = Math.abs(t); return '#' + rgb(h).map((v) => Math.round(v + (to - v) * k).toString(16).padStart(2, '0')).join(''); };
const smoothstep = (t) => t * t * (3 - 2 * t);

// Per eye: ids run right eye, left eye. Under-eye points follow the real hollow below the lashes.
const SIDE = [
  { inner: 133, outer: 33, lash: [33, 7, 163, 144, 145, 153, 154, 155, 133], pouch: [31, 228, 229, 230, 231, 232, 233], hollow: [111, 117, 118, 119, 120, 121, 128], cheek: 117, cheekLow: 123, ear: 127, earLow: 234, temple: 162, tail: 156, side: 35, fore: [54, 103], foreIn: [104, 104], jaw: [172, 149] },
  { inner: 362, outer: 263, lash: [263, 249, 390, 373, 374, 380, 381, 382, 362], pouch: [261, 448, 449, 450, 451, 452, 453], hollow: [340, 346, 347, 348, 349, 350, 357], cheek: 346, cheekLow: 352, ear: 356, earLow: 454, temple: 389, tail: 383, side: 265, fore: [284, 332], foreIn: [333, 333], jaw: [397, 378] }
];
export const hasStripes = (s) => (s?.cat === 'concealer' && !s.spot) || s?.cat === 'bronzer';

// The stripes of a step, in the order the hand works: {a, b, w0, w1} in the units of L.
export function stripes(L, s) {
  const out = [];
  if (s.cat === 'concealer') {
    for (const e of SIDE) {
      // two short stripes per eye: beside the inner corner next to the nose, and a small one under the
      // outer corner. The middle stays empty, where concealer creases (makeup artist 2026-12-26 07:25)
      const I = L[e.inner], O = L[e.outer], ew = dist(I, O), fh = dist(L[10], L[152]) || 1, ux = (O.x - I.x) / ew, uy = (O.y - I.y) / ew;
      const at = (p, out, down) => ({ x: p.x + ux * ew * out + (L[152].x - L[10].x) / fh * ew * down, y: p.y + uy * ew * out + (L[152].y - L[10].y) / fh * ew * down });
      out.push({ a: at(I, -0.02, 0.14), b: at(I, 0.1, 0.52), w0: ew * 0.2, w1: ew * 0.15 });
      out.push({ a: at(O, -0.04, 0.32), b: at(O, 0.09, 0.1), w0: ew * 0.16, w1: ew * 0.12 });
    }
  } else if (s.cat === 'bronzer') {
    for (const e of SIDE) {
      const ew = dist(L[e.inner], L[e.outer]);
      // cheekbone up to the hairline above the ear; a second one from beside the eye to the temple
      out.push({ a: lerp(L[e.cheek], L[e.cheekLow], 0.45), b: lerp(L[e.ear], L[e.earLow], 0.2), w0: ew * 0.33, w1: ew * 0.2, side: true });
      out.push({ a: lerp(L[e.side], L[e.tail], 0.75), b: lerp(L[e.temple], L[e.ear], 0.3), w0: ew * 0.27, w1: ew * 0.18, side: true, temple: true });
      for (const [i, j] of [[0, 0.45], [1, 0.3]]) { const p = L[e.fore[i]], q = lerp(p, L[e.foreIn[i]], j); out.push({ a: q, b: lerp(p, q, 0.25), w0: ew * 0.22, w1: ew * 0.18, side: true, short: true, tilt: p.x < L[4].x ? -0.3 : 0.3 }); }
    }
    const nw = dist(L[SIDE[0].inner], L[SIDE[0].outer]);
    out.push({ a: lerp(L[168], L[6], 0.3), b: L[5], w0: nw * 0.1, w1: nw * 0.09 });
  }
  return out;
}
// The under-eye area itself: from just below the lashes to the bottom of the hollow, inner corner to outer.
export const underEye = (L) => SIDE.map((e) => {
  const top = e.pouch.map((i, j) => lerp(L[i], L[e.lash[j + 1]], 0.35));
  return [lerp(L[e.outer], L[e.tail], 0.45), ...top, lerp(L[e.inner], L[e.hollow[6]], 0.45), ...e.hollow.slice(1, 6).reverse().map((i) => L[i]), lerp(L[e.hollow[0]], L[e.outer], 0.25)];
});

// ---------- where there is skin ----------
// Landmarks know the face but not the hair. A small copy of the picture says which points are skin,
// so no cream is ever drawn on a fringe. Refreshed once a second on the live camera.
const SKIN_W = 120;
let skinPic = null, skinSrc = null, skinT = 0, skinCv = null;
function skinTest(src, sw, sh, L, mirror) {
  const now = performance.now();
  if (skinSrc !== src || (src.videoWidth && now - skinT > 1000)) {
    try {
      skinCv = skinCv || document.createElement('canvas');
      const h = Math.round(SKIN_W * sh / sw);
      if (skinCv.width !== SKIN_W || skinCv.height !== h) { skinCv.width = SKIN_W; skinCv.height = h; }
      const c = skinCv.getContext('2d', { willReadFrequently: true });
      c.drawImage(src, 0, 0, SKIN_W, h);
      skinPic = c.getImageData(0, 0, SKIN_W, h);
    } catch { skinPic = null; }
    skinSrc = src; skinT = now;
  }
  if (!skinPic) return () => true;
  const px = (p) => {
    const x = Math.max(0, Math.min(SKIN_W - 1, Math.round((mirror ? sw - p.x : p.x) * SKIN_W / sw))), y = Math.max(0, Math.min(skinPic.height - 1, Math.round(p.y * SKIN_W / sw)));
    const o = (y * SKIN_W + x) * 4, d = skinPic.data;
    return 0.3 * d[o] + 0.59 * d[o + 1] + 0.11 * d[o + 2];
  };
  // Compared with the middle of the forehead and both cheeks. The darkest of them, so a side in shade still counts as skin.
  const ref = Math.min(px(L[151]), px(L[50]), px(L[280]));
  return (p) => px(p) > ref * 0.66;
}
// Keep the part of a stripe that lies on skin. A short dab slides toward the middle of the forehead instead.
function onSkin(list, L, skin) {
  // head turned: the far cheek is a sliver, and a stripe there would land on the eye or beside the face
  const w = [234, 454].map((i) => Math.abs(L[i].x - L[4].x)), far = Math.min(...w) < Math.max(...w) * 0.4 ? (L[234].x < L[4].x) === (w[0] < w[1]) : null;
  return list.map((q) => {
    if (!q.side) return q;
    if (far !== null && (lerp(q.a, q.b, 0.5).x < L[4].x) === far) return null;
    if (q.short) {
      for (let k = 0; k <= 0.6; k += 0.1) { const a = lerp(q.a, L[151], k), b = lerp(q.b, L[151], k); if (skin(a) && skin(b) && skin(lerp(a, b, -0.8)) && skin(lerp(a, b, 1.8)) && skin({ x: a.x, y: a.y - q.w0 * 0.6 })) return { ...q, a, b }; }
      return null;
    }
    let end = 0;
    for (let k = 0; k <= 1.001; k += 0.1) { if (!skin(lerp(q.a, q.b, k))) break; end = k; }
    return end < 0.3 ? null : { ...q, b: lerp(q.a, q.b, end) };
  }).filter(Boolean);
}

// ---------- one stripe of product ----------
// Cream pulled by a flat brush: a clean slanted start, straight sides, and an end that runs dry in a few
// uneven hairs. Laid as a tint over the skin, so pores and light still show through it.
const noise = (n) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
// The tint that takes her skin down to the product's depth when multiplied. Depth comes from the product;
// the hue stays on the warm side of her own, since a cooler ratio reads as grey or green on real skin.
const lum = ([r, g, b]) => 0.3 * r + 0.59 * g + 0.11 * b;
const WARM = [[1.05, 1.16], [0.88, 0.95], [0.76, 0.92]];
const tint = (c, skin, red = 1) => { // red > 1: once blended, the shadow on fair skin needs more warmth or it looks grey
  const a = rgb(c), b = rgb(skin || '#e2b9a4'), k = Math.min(0.86, lum(a) / Math.max(1, lum(b))) * (lum(b) < 115 ? 0.8 : 1); // the same step reads weaker on deep skin
  return `rgb(${a.map((v, i) => Math.round(255 * Math.min(1, clamp(v / Math.max(1, b[i]) / k, ...WARM[i]) * k * (i ? 1 : red)))).join()})`;
};
export function drawStripe(x, st, c, grow, alpha, spread = 0, seed = 0, skin = null) {
  if (grow <= 0.01 || alpha <= 0) return;
  const len = dist(st.a, st.b) || 1, ux = (st.b.x - st.a.x) / len, uy = (st.b.y - st.a.y) / len, nx = -uy, ny = ux;
  const g = Math.min(grow, 1), wide = 1 + spread * 1.1, bow = st.side ? len * 0.05 : 0, n = 9;
  const at = (t, f) => { const w = (st.w0 + (st.w1 - st.w0) * t) * wide * 0.5 * f, b = bow * 4 * t * (1 - t); return [st.a.x + ux * len * t + nx * (w + b), st.a.y + uy * len * t + ny * (w + b)]; };
  if (st.short) {
    // a dab, not a stroke: one press of the brush leaves a soft oval
    const m = lerp(st.a, st.b, 0.5), r = st.w0 * wide * 0.62 * Math.min(1, 0.5 + g);
    x.save(); x.globalAlpha *= alpha; if (skin) x.globalCompositeOperation = 'multiply'; x.fillStyle = skin ? tint(c, skin) : c;
    for (const [k, a] of [[1, 0.25], [0.9, 0.25], [0.78, 0.45]]) { x.globalAlpha = alpha * a * g; x.beginPath(); x.ellipse(m.x, m.y, r * 1.1 * k, r * 0.5 * k, st.tilt || 0, 0, 7); x.fill(); }
    x.restore(); return;
  }
  const slant = Math.min(0.05, st.w0 * 0.14 / len) * (st.b.x < st.a.x ? 1 : -1);
  x.save(); x.globalAlpha *= alpha;
  if (skin) x.globalCompositeOperation = 'multiply';
  // body
  x.fillStyle = skin ? tint(c, skin) : c;
  x.beginPath(); x.moveTo(...at(-slant, -1));
  for (let k = 1; k <= 6; k++) x.lineTo(...at(-slant + (g + slant) * k / 6, -1));
  // the end: uneven hairs
  for (let k = 0; k <= n; k++) { const f = k / n * 2 - 1; x.lineTo(...at(g * (1 + (0.11 * noise(seed * 17 + k) - 0.02) * (k % 2 ? 1 : 0.2) * Math.min(1, len / st.w0)), f)); }
  for (let k = 6; k >= 0; k--) x.lineTo(...at(slant + (g - slant) * k / 6, 1));
  x.closePath(); x.fill();
  // the marks of the bristles: a few thin lighter and darker lines, along the pull
  x.globalCompositeOperation = 'source-over'; x.lineCap = 'round'; x.clip();
  for (let k = 0; k < 7; k++) {
    const f = -0.8 + k * 0.27 + 0.1 * noise(seed + k), r = noise(seed * 31 + k);
    x.beginPath(); x.moveTo(...at(0.04 + 0.1 * r, f)); for (let m = 1; m <= 4; m++) x.lineTo(...at(g * m / 4, f));
    x.lineWidth = st.w0 * wide * (0.03 + 0.04 * r); x.strokeStyle = k % 2 ? rgba(tone(c, 0.45), 0.2) : rgba(tone(c, -0.35), 0.13); x.stroke();
  }
  x.restore();
}
// What is left after blending: the same colour as a shadow with no edge.
// Built very small and scaled up, which softens it on Safari too (no canvas filter there).
let veilCv = null;
function drawVeil(x, q, c, a, skin) {
  const w = Math.max(q.w0, q.w1), m = w * 1.8, k = 8 / w;
  const x0 = Math.min(q.a.x, q.b.x) - m, y0 = Math.min(q.a.y, q.b.y) - m, W = Math.ceil((Math.abs(q.a.x - q.b.x) + m * 2) * k), H = Math.ceil((Math.abs(q.a.y - q.b.y) + m * 2) * k);
  veilCv = veilCv || document.createElement('canvas'); veilCv.width = W; veilCv.height = H;
  const v = veilCv.getContext('2d'); v.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
  v.lineCap = 'round'; v.strokeStyle = '#000'; v.globalAlpha = 0.075;
  for (let i = 1; i <= 12; i++) { v.lineWidth = w * (0.15 + i * 0.24); v.beginPath(); v.moveTo(q.a.x, q.a.y); v.lineTo(q.b.x, q.b.y); v.stroke(); }
  // colour goes on last: many faint layers of a colour round off to green
  v.globalAlpha = 1; v.globalCompositeOperation = 'source-in'; v.fillStyle = skin ? tint(c, skin, 1.14) : c; v.fillRect(x0, y0, W / k, H / k);
  x.save(); if (skin) x.globalCompositeOperation = 'multiply'; x.globalAlpha *= Math.min(1, a) * (skin ? 0.8 : 0.45); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  x.drawImage(veilCv, x0, y0, W / k, H / k); x.restore();
}

// ---------- brushes ----------
// tip: where it touches the skin. ang: the direction the handle points. size: brush width in source px.
const KIND = { foundation: 'round', powder: 'fluffy', blush: 'fluffy', highlighter: 'fan', concealer: 'doe', bronzer: 'flat', eyeshadow: 'eye', brows: 'pencil', eyeliner: 'pencil', lipliner: 'pencil', mascara: 'wand', lipstick: 'bullet' };
export function drawBrush(x, tip, ang, size, c, kind, alpha = 1) {
  if (alpha <= 0) return;
  x.save(); x.globalAlpha *= alpha; x.translate(tip.x, tip.y); x.rotate(ang); // x axis = along the handle
  const s = size, L = { flat: 1.15, eye: 1.3, round: 0.95, fluffy: 1.25, fan: 1.2, pencil: 1.6, wand: 3.2, bullet: 1.5, doe: 1.5 }[kind] * s;
  const metal = (w) => { const g = x.createLinearGradient(0, -w, 0, w); g.addColorStop(0, '#8d6a4e'); g.addColorStop(0.3, '#f3dcc0'); g.addColorStop(0.55, '#c79b74'); g.addColorStop(1, '#6e4d37'); return g; };
  const dark = (w) => { const g = x.createLinearGradient(0, -w, 0, w); g.addColorStop(0, '#120d10'); g.addColorStop(0.3, '#6b5660'); g.addColorStop(0.5, '#2c2127'); g.addColorStop(1, '#0c080a'); return g; };
  // soft shadow of the brush on the skin
  x.save(); x.translate(s * 0.1, s * 0.22); x.translate(L * 0.6, 0); x.scale(L * 0.85, s * 0.6); const sg = x.createRadialGradient(0, 0, 0, 0, 0, 1); sg.addColorStop(0, 'rgba(60,24,16,.26)'); sg.addColorStop(1, 'rgba(60,24,16,0)'); x.fillStyle = sg; x.beginPath(); x.arc(0, 0, 1, 0, 7); x.fill(); x.restore();
  const hw = { flat: 0.22, eye: 0.3, round: 0.34, fluffy: 0.27, fan: 0.16, pencil: 0.42, wand: 0.28, bullet: 0.62, doe: 0.2 }[kind] * s, ferr = L + s * (kind === 'pencil' ? 0 : kind === 'bullet' ? 0.9 : 0.75), end = ferr + s * 3.6;
  // handle, thinning toward its end
  x.fillStyle = dark(hw); x.beginPath(); x.moveTo(ferr - 1, -hw); x.quadraticCurveTo(ferr + (end - ferr) * 0.3, -hw * 1.35, end, -hw * 0.55); x.arc(end, 0, hw * 0.55, -Math.PI / 2, Math.PI / 2); x.quadraticCurveTo(ferr + (end - ferr) * 0.3, hw * 1.35, ferr - 1, hw); x.closePath(); x.fill();
  if (kind === 'pencil') {
    x.fillStyle = '#d9b48f'; x.beginPath(); x.moveTo(s * 0.5, -hw * 0.4); x.lineTo(L, -hw); x.lineTo(L, hw); x.lineTo(s * 0.5, hw * 0.4); x.closePath(); x.fill();
    x.fillStyle = c; x.beginPath(); x.moveTo(0, 0); x.lineTo(s * 0.55, -hw * 0.45); x.lineTo(s * 0.55, hw * 0.45); x.closePath(); x.fill();
  } else if (kind === 'wand') {
    x.strokeStyle = '#1a1414'; x.lineWidth = s * 0.16; x.beginPath(); x.moveTo(0, 0); x.lineTo(ferr, 0); x.stroke();
    x.lineWidth = s * 0.09; for (let i = 0; i < 22; i++) { const px = L * i / 22, h = s * (0.42 + 0.1 * noise(i)) * Math.min(1, 0.5 + i / 8); x.beginPath(); x.moveTo(px, -h); x.lineTo(px + s * 0.1, h); x.stroke(); }
  } else if (kind === 'doe') { // the soft applicator that comes in the tube
    x.fillStyle = 'rgba(255,255,255,.85)'; x.fillRect(L * 0.8, -s * 0.13, ferr - L * 0.8, s * 0.26);
    x.fillStyle = c; x.beginPath(); x.ellipse(L * 0.45, 0, L * 0.5, s * 0.32, 0, 0, 7); x.fill();
    x.fillStyle = 'rgba(255,255,255,.35)'; x.beginPath(); x.ellipse(L * 0.45, -s * 0.12, L * 0.3, s * 0.07, 0, 0, 7); x.fill();
  } else if (kind === 'bullet') {
    x.fillStyle = c; x.beginPath(); x.moveTo(s * 0.1, -s * 0.12); x.quadraticCurveTo(s * 0.15, -s * 0.46, s * 0.75, -s * 0.46); x.lineTo(L, -s * 0.46); x.lineTo(L, s * 0.46); x.lineTo(s * 0.3, s * 0.46); x.quadraticCurveTo(-s * 0.1, s * 0.2, s * 0.1, -s * 0.12); x.closePath(); x.fill();
    x.fillStyle = 'rgba(255,255,255,.28)'; x.fillRect(s * 0.5, -s * 0.3, L - s * 0.5, s * 0.13);
    x.fillStyle = metal(hw); x.fillRect(L, -hw, ferr - L, hw * 2);
  } else {
    // bristles: fine hairs from the metal to the tip, stained with the product at the end
    const w = { flat: 0.5, eye: 0.42, round: 0.62, fluffy: 0.72, fan: 0.8 }[kind] * s, base = hw * 1.05, blunt = kind === 'flat' ? 0.12 : 0.62;
    const n = 26;
    x.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1) * 2 - 1, r = noise(i + 7), tipX = L * blunt * f * f * 0.7 + s * 0.06 * r, col = noise(i + 60);
      const slant = kind === 'flat' ? f * s * 0.16 : 0;
      const g = x.createLinearGradient(tipX, 0, L, 0); g.addColorStop(0, c); g.addColorStop(0.3, tone(c, -0.12)); g.addColorStop(0.55, col > 0.5 ? '#4a3630' : '#5e463c'); g.addColorStop(1, '#2c1f1c');
      x.strokeStyle = g; x.lineWidth = w * 2.6 / n; x.beginPath(); x.moveTo(L * 1.02, f * base); x.quadraticCurveTo(L * 0.6, f * w, tipX + slant, f * w * (kind === 'fan' ? 1 : 0.86)); x.stroke();
    }
    x.fillStyle = metal(base); x.beginPath(); x.moveTo(L * 0.96, -base); x.lineTo(ferr, -hw); x.lineTo(ferr, hw); x.lineTo(L * 0.96, base); x.closePath(); x.fill();
  }
  x.restore();
}
// A damp egg sponge that taps: it lifts off the skin and lands again.
function drawSponge(x, p, r, c, up) {
  x.save();
  x.fillStyle = `rgba(40,18,14,${0.22 - 0.12 * up})`; x.beginPath(); x.ellipse(p.x, p.y + r * 0.15, r * (0.62 + 0.2 * up), r * 0.42, 0, 0, 7); x.fill();
  x.translate(p.x, p.y - r * 0.5 * up); x.rotate(0.35);
  const g = x.createRadialGradient(-r * 0.3, -r * 1.2, r * 0.1, 0, -r * 0.8, r * 1.5); g.addColorStop(0, '#f7b9c0'); g.addColorStop(0.6, '#e08c99'); g.addColorStop(1, '#b8606f');
  x.fillStyle = g; x.beginPath(); x.moveTo(0, r * 0.2); x.bezierCurveTo(r * 0.95, r * 0.2, r * 0.95, -r * 1.1, 0, -r * 2.1); x.bezierCurveTo(-r * 0.95, -r * 1.1, -r * 0.95, r * 0.2, 0, r * 0.2); x.fill();
  x.fillStyle = rgba(c, 0.75); x.beginPath(); x.ellipse(0, r * 0.02, r * 0.5, r * 0.18, 0, 0, 7); x.fill();
  x.restore();
}
// The handle leans out of the face, away from what she needs to see.
const outward = (p, c, side) => { const sx = side ?? (p.x < c.x ? -1 : 1); return Math.atan2(0.55, sx); };
export function brushAt(x, p, L, faceW, s, alpha = 1, scale = 1) {
  const kind = KIND[s.cat]; if (!kind) return;
  const size = faceW * { round: 0.105, fluffy: 0.11, fan: 0.09, flat: 0.075, eye: 0.05, pencil: 0.028, wand: 0.04, bullet: 0.055, doe: 0.036 }[kind] * scale;
  drawBrush(x, p, outward(p, L[4]), size, s.c, kind, alpha);
}

// ---------- the lesson ----------
// Cream sculpt goes at her pace: one kind of stripe at a time, looping until she says "next". What she
// has already done stays on the face. Concealer is short, so it plays as one piece.
const PULL = 0.95, GAP = 0.2, SHORT = 0.5, BLEND = 1.7, REST = 1.6, HALF = 1.8;
export const lessonParts = (s) => (s?.cat === 'bronzer' ? 5 : 0); // cheek, temple, forehead, nose, blend
const partOf = (q) => (!q.side ? 3 : q.short ? 2 : q.temple ? 1 : 0);
export function drawStripeLesson(x, L, faceW, s, phase, still, opt = {}, src = null, sw = 0, sh = 0, mirror = false) {
  const paced = lessonParts(s) > 0 && opt.part != null, part = opt.part ?? 0, blendPart = paced && part === 4;
  const skin = s.cat === 'bronzer' ? opt.skin || '#e2b9a4' : null, c = s.cat === 'concealer' ? tone(s.c, 0.1) : s.c;
  let all = stripes(L, s); if (s.cat === 'bronzer' && src) all = onSkin(all, L, skinTest(src, sw, sh, L, mirror));
  const paint = (q, i, g, al, sp) => { if (s.cat === 'concealer' && sp < 0.3) drawStripe(x, { ...q, w0: q.w0 * 1.12, w1: q.w1 * 1.16 }, '#7a4a38', g, al * 0.2, 0, i + 90); drawStripe(x, q, c, g, al, sp, i, skin); };
  const sideOf = (q) => (lerp(q.a, q.b, 0.5).x < L[4].x ? 0 : 1);
  const done = paced && !blendPart ? all.filter((q) => partOf(q) < part) : [], list = paced && !blendPart ? all.filter((q) => partOf(q) === part) : all;
  done.forEach((q, i) => paint(q, i + 20, 1, 0.75, 0)); // earlier stripes step back, the new one leads
  if (!list.length) return;
  const dur = list.map((q) => (q.short ? SHORT : PULL)), startAt = dur.map((_, i) => dur.slice(0, i).reduce((a, b) => a + b + GAP, 0.35));
  const laid = blendPart ? 0.7 : startAt.at(-1) + dur.at(-1) + 0.5;
  const second = laid + BLEND + (blendPart ? HALF : 0), end = second + BLEND, total = paced && !blendPart ? laid + REST : end + REST;
  // reduced motion: the finished picture of this part. For blending, one side soft and one side with stripes
  const t = still ? (blendPart ? laid + BLEND + 0.01 : laid) : phase % total;
  const blendT = (q) => (paced && !blendPart ? 0 : clamp((t - (sideOf(q) ? second : laid)) / BLEND));
  list.forEach((q, i) => {
    const g = still || blendPart ? 1 : smoothstep(clamp((t - startAt[i]) / dur[i])), b = smoothstep(blendT(q));
    if (b > 0) drawVeil(x, q, c, b * (s.cat === 'concealer' ? 1.3 : q.short ? 0.6 : q.side ? 1 : 0.65), skin);
    paint(q, i, g, 0.92 * (1 - b) ** 1.5, b);
  });
  // halfway: the side she blended next to the side she has not
  if (blendPart && opt.halfLabels && [0, 1].every((k) => list.some((q) => q.side && !q.short && sideOf(q) === k)) && t > laid + BLEND * 0.9 && t < second + 0.2) halfLabels(x, L, faceW, opt.halfLabels);
  if (still) return;
  const i = blendPart ? -1 : startAt.findIndex((v, j) => t < v + dur[j] + GAP);
  if (t < laid - 0.3 && i >= 0) {
    // between two stripes the brush lifts and travels to the next start
    const q = list[i], g = smoothstep(clamp((t - startAt[i]) / dur[i]));
    brushAt(x, lerp(q.a, q.b, g), L, faceW, s, t < startAt[i] ? 0.55 : 1);
  } else if ((!paced || blendPart) && ((t >= laid && t < laid + BLEND) || (t >= second && t < end))) {
    // round brush, small circles along the stripes of one side, then of the other
    const sd = t < laid + BLEND ? 0 : 1, mine = list.filter((q) => sideOf(q) === sd && !q.short), f = clamp((t - (sd ? second : laid)) / BLEND) * mine.length * 0.999;
    const q = mine[Math.floor(f)]; if (!q) return;
    const p = lerp(q.a, q.b, f % 1);
    // concealer is tapped in with a damp sponge, never rubbed; cream sculpt is buffed in small circles
    if (s.cat === 'concealer') return drawSponge(x, p, faceW * 0.05, c, Math.abs(Math.sin(t * Math.PI * 3)));
    const r = q.w0 * 0.55, w = t * Math.PI * 4.2;
    drawBrush(x, { x: p.x + Math.cos(w) * r, y: p.y + Math.sin(w) * r * 0.7 }, outward(p, L[4], sd ? 1 : -1), faceW * 0.12, c, 'round');
  }
}
function halfLabels(x, L, faceW, [soft, line]) {
  const fs = faceW * 0.052, y = L[2].y;
  x.save(); x.font = `600 ${fs}px Assistant, Arial, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  for (const [txt, k] of [[soft, -1], [line, 1]]) {
    const w = x.measureText(txt).width + fs * 1.5, h = fs * 1.9, cx = L[4].x + k * faceW * 0.33;
    x.fillStyle = 'rgba(15,11,13,.78)'; x.beginPath();
    x.moveTo(cx - w / 2 + h / 2, y - h / 2); x.arc(cx + w / 2 - h / 2, y, h / 2, -Math.PI / 2, Math.PI / 2); x.arc(cx - w / 2 + h / 2, y, h / 2, Math.PI / 2, Math.PI * 1.5); x.fill();
    x.fillStyle = '#fff'; x.fillText(txt, cx, y + fs * 0.05);
  }
  x.restore();
}
