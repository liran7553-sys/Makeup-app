// The working hand, drawn on her own face: a brush that moves, the stripe of product it leaves
// behind the tip, and then the blending. Learned from how artists film it (Liran 2026-12-26):
// first every stripe, crisp and clearly visible; only then a round brush softens them.
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v) => Math.max(0, Math.min(1, v));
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
      out.push({ a: lerp(L[e.side], L[e.tail], 0.75), b: lerp(L[e.temple], L[e.ear], 0.3), w0: ew * 0.27, w1: ew * 0.18, side: true });
      for (const [i, j] of [[0, 0.45], [1, 0.3]]) { const p = L[e.fore[i]], q = lerp(p, L[e.foreIn[i]], j); out.push({ a: q, b: lerp(p, q, 0.25), w0: ew * 0.22, w1: ew * 0.18, side: true, short: true }); }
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

// ---------- one stripe of product ----------
// Many fine bristle lines with uneven ends, so it reads as cream pulled by a brush and not as a drawn bar.
const noise = (n) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
export function drawStripe(x, st, c, grow, alpha, spread = 0, seed = 0) {
  if (grow <= 0 || alpha <= 0) return;
  const len = dist(st.a, st.b) || 1, ux = (st.b.x - st.a.x) / len, uy = (st.b.y - st.a.y) / len, nx = -uy, ny = ux;
  const n = 13, wide = 1 + spread * 1.1, bow = len * 0.05;
  x.save(); x.lineCap = 'butt';
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1) * 2 - 1, r = noise(seed * 31 + i + 1), r2 = noise(seed * 17 + i + 40);
    const s0 = -0.05 * r * (1 - Math.abs(f) * 0.6), s1 = Math.min(grow, 1) * (1 + 0.07 * r2 - Math.abs(f) * 0.05);
    if (s1 <= s0) continue;
    const at = (t) => { const w = (st.w0 + (st.w1 - st.w0) * t) * wide * 0.5 * f, b = bow * 4 * t * (1 - t); return [st.a.x + ux * len * t + nx * (w + b), st.a.y + uy * len * t + ny * (w + b)]; };
    x.beginPath(); x.moveTo(...at(s0)); for (let j = 1; j <= 8; j++) x.lineTo(...at(s0 + (s1 - s0) * j / 8));
    x.lineWidth = Math.max(st.w0, st.w1) * wide / n * 1.9;
    x.strokeStyle = rgba(tone(c, (r - 0.5) * 0.16), alpha * (0.62 + 0.38 * r2) * (Math.abs(f) > 0.9 ? 0.65 : 1));
    x.stroke();
  }
  x.restore();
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
  x.save(); x.translate(s * 0.1, s * 0.22); x.fillStyle = 'rgba(40,18,14,.16)'; x.beginPath(); x.ellipse(L * 0.6, 0, L * 0.75, s * 0.5, 0, 0, 7); x.fill(); x.restore();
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

// ---------- the whole lesson: stripes one after another, then blending, then a rest ----------
const PULL = 0.95, GAP = 0.2, SHORT = 0.5, BLEND = 1.5, REST = 1.6;
export function drawStripeLesson(x, L, faceW, s, phase, still) {
  const list = stripes(L, s), c = s.cat === 'concealer' ? tone(s.c, 0.1) : s.c;
  const dur = list.map((q) => (q.short ? SHORT : PULL)), startAt = dur.map((_, i) => dur.slice(0, i).reduce((a, b) => a + b + GAP, 0.35));
  const laid = startAt.at(-1) + dur.at(-1) + 0.5, half = Math.ceil(list.length / 2), total = laid + BLEND * 2 + REST;
  const t = still ? laid : phase % total;
  // a faint edge under light concealer, so the stripe is visible on fair skin too
  const paint = (q, i, g, al, sp) => { if (s.cat === 'concealer' && sp < 0.3) drawStripe(x, { ...q, w0: q.w0 * 1.12, w1: q.w1 * 1.16 }, '#7a4a38', g, al * 0.2, 0, i + 90); drawStripe(x, q, c, g, al, sp, i); };
  const sideOf = (q) => (lerp(q.a, q.b, 0.5).x < L[4].x ? 0 : 1);
  const blendT = (q) => clamp((t - laid - BLEND * sideOf(q)) / BLEND);
  list.forEach((q, i) => {
    const g = still ? 1 : smoothstep(clamp((t - startAt[i]) / dur[i])), b = still ? 0 : smoothstep(blendT(q));
    paint(q, i, g, 0.92 * (1 - b) ** 1.5, b);
    // what is left after blending: a wide soft veil of the same colour
    if (b > 0) for (const [w, a] of [[1.5, 0.05], [2.2, 0.045], [3, 0.03]]) {
      x.save(); x.lineCap = 'round'; x.strokeStyle = rgba(c, a * b * (s.cat === 'concealer' ? 1.4 : 1)); x.lineWidth = Math.max(q.w0, q.w1) * w; x.beginPath(); x.moveTo(q.a.x, q.a.y); x.lineTo(q.b.x, q.b.y); x.stroke(); x.restore();
    }
  });
  if (still) return;
  const i = startAt.findIndex((v, j) => t < v + dur[j] + GAP);
  if (t < laid - 0.3 && i >= 0) {
    // between two stripes the brush lifts and travels to the next start
    const q = list[i], g = smoothstep(clamp((t - startAt[i]) / dur[i]));
    const p = lerp(q.a, q.b, g), lift = t < startAt[i] ? 0.55 : 1;
    brushAt(x, p, L, faceW, s, lift);
  } else if (t >= laid && t < laid + BLEND * 2) {
    // round brush, small circles along the stripes of one side, then of the other
    const sd = t < laid + BLEND ? 0 : 1, mine = list.filter((q) => sideOf(q) === sd && !q.short), f = ((t - laid) % BLEND) / BLEND * mine.length * 0.999;
    const q = mine[Math.floor(f)]; if (!q) return;
    const p = lerp(q.a, q.b, f % 1);
    // concealer is tapped in with a damp sponge, never rubbed; cream sculpt is buffed in small circles
    if (s.cat === 'concealer') return drawSponge(x, p, faceW * 0.05, c, Math.abs(Math.sin(t * Math.PI * 3)));
    const r = q.w0 * 0.55, w = t * Math.PI * 4.2;
    drawBrush(x, { x: p.x + Math.cos(w) * r, y: p.y + Math.sin(w) * r * 0.7 }, outward(p, L[4], sd ? 1 : -1), faceW * 0.12, c, 'round');
  }
}
