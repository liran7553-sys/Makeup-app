import { dE, hexLab, describeSkin } from './color.js';
// Look recipes. Text lives in the i18n dictionaries; here only keys, categories and colours.
// Sample content for the prototype, to be reviewed by a makeup artist.
const base = (skin) => [
  { k: 'foundation', cat: 'foundation', c: skin, min: 6 },
  // brighten under the eyes (a touch lighter than skin), cover spots (exactly skin)
  { k: 'concealerEyes', cat: 'concealer', c: lighten(skin, 0.09), min: 2 },
  { k: 'concealerSpot', cat: 'concealer', c: skin, spot: true, min: 2 },
  { k: 'powder', cat: 'powder', c: '#f3e6dc', min: 2 }
];
// Last step of every look: setting spray, X then T, then 30 seconds hands off (agents 2026-12-20 20:13-20:27).
// Cream sculpt in stripes, before the powder (Liran 2026-12-26; shades: makeup artist
// 2026-12-26 00:27). Clearly deeper and warmer than the skin, so it needs blending. Very deep skin is
// shaped with light only: no real shade is deep enough to show as a shadow.
const sculpt = (skin, a = 1) => (luma(skin) < 62 ? [] : [{ k: 'contour', cat: 'bronzer', c: shadow(skin), skin, a, min: 4 }]);
// Half skin, half warm brown, then darkened if needed: on deep skin that brown alone is lighter than she is.
const shadow = (skin) => { const c = mix(skin, '#8a4a2c', 0.5), k = 0.75 * luma(skin) / luma(c); return k < 1 ? mix(c, '#000000', 1 - k) : c; };
// The real products for that step, best first: a cream (powder would sit on damp base), never a tanning
// bronzer, at least 4 L* under her skin and as near as possible to 12 (artist's range is 10-14).
// Deep skin leans to neutral and warm shades: cool ones turn ashy there.
export function sculptShades(products, skin) {
  const L = hexLab(skin)[0], off = (p) => Math.abs(L - hexLab(p.hex)[0] - 12) + (L < 50 && p.undertone === 'cool' ? 6 : 0);
  return products.filter((p) => p.cat === 'bronzer' && /cream|stick|wand/.test(p.format || '') && p.role !== 'bronze' && L - hexLab(p.hex)[0] >= 4).sort((a, b) => off(a) - off(b));
}
const SCULPT = { glam: 0.8, smoky: 0.75, plum: 0.75, redlip: 0.7, berry: 0.65, graphic: 0.7, rose: 0.75, soft: 0.5 };
const SET = { k: 'setting', cat: 'setting', c: '#eef2f5', min: 1 };
// The eye in professional roles (makeup artist, 2026-12-19): transition -> depth -> lid -> highlight.
// Light to dark, matte before shimmer. Transition is a soft matte one or two shades deeper than skin.
const eye = (skin, o, roles, opt = {}) => roles.map((r) => ({
  transition: { k: 'eyeTransition', cat: 'eyeshadow', role: 'transition', c: opt.trans || mix(skin, '#6b4434', 0.42), a: opt.ta ?? 1, min: 2 },
  depth: { k: 'eyeDepth', cat: 'eyeshadow', role: 'depth', c: opt.deep || o.deep, min: 4 },
  // lift: the shimmer is not darker than her skin, so it has to brighten the lid, not shade it
  lid: { k: opt.matte ? 'eyeLidMatte' : 'eyeLid', cat: 'eyeshadow', role: 'lid', c: opt.lid || o.accent, a: opt.la ?? 1, shimmer: !opt.matte, lift: !opt.matte && (!!opt.lift || luma(opt.lid || o.accent) >= luma(skin) * 0.95), min: 2, ...(opt.lidText ? { bk: opt.lidText } : {}) },
  highlight: { k: 'eyeHighlight', cat: 'eyeshadow', role: 'highlight', c: opt.hi || '#f3dfc4', min: 1 }
})[r]);
// Lip liner before a matte, red, dark or nude-with-smoky lip (makeup artist, 2026-12-19 19:27):
// a touch deeper than the lipstick, never much darker. The app swaps in the liner that pairs with her lipstick.
const liner = (lip) => ({ k: 'lipliner', cat: 'lipliner', c: mix(lip, '#3a1a1a', 0.14), min: 3 });
// New Year's champagne lid by skin depth (makeup artist, 2026-12-25 09:00-c): one champagne for everyone
// sits on deep skin like chalk, so it goes from pale pink to amber. Colours are real eyeshadows.
const CHAMPAGNE = {
  light: { ta: 1.3, trans: '#b89e8a', lid: '#e3bfae', hi: '#efe0c4' }, // Omega, Naked Lunch, Nylon
  medium: { ta: 1.3, trans: '#a78f7e', lid: '#d9b0a2', hi: '#efe0c4' }, // Stone, Dreamer, Nylon
  tan: { ta: 1, trans: '#8e5a3f', lid: '#c39a8c', hi: '#d9b37e' }, // Sienna, Giga-Glitz, Glistening
  deep: { ta: 0.5, la: 0.85, trans: '#b55a2f', lid: '#b9784e', hi: '#d9b37e' } // Burnt Orange, Amber Lights, Glistening
};
const champagneFor = (skin) => { const d = describeSkin(hexLab(skin)).depth; return CHAMPAGNE[d] || CHAMPAGNE.light; };
// Which real eyeshadows can do a step's job: a glow needs shimmer, the crease and a smoky lid need matte.
export function fitsStep(p, s) {
  if (p.cat !== s.cat) return false;
  if (s.cat !== 'eyeshadow' || !s.role) return true;
  return /shimmer|metallic/.test(p.finish || '') === (s.role === 'highlight' || (s.role === 'lid' && !!s.shimmer));
}
const RECIPES = {
  champagne: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#5a4032', min: 3 }, ...eye(skin, o, ['transition', 'lid', 'highlight'], { ...champagneFor(skin), lift: true, lidText: 'step.eyeLid.b.party' }), { k: 'eyeliner', cat: 'eyeliner', c: '#4a342a', a: 0.6, min: 3 }, { k: 'mascara', cat: 'mascara', c: '#0d0d0d', a: 1.2, min: 2 }, { k: 'blush', cat: 'blush', c: '#d98a98', min: 2 }, { k: 'highlighter', cat: 'highlighter', c: '#fbe6d0', min: 2 }, { k: 'lipstick', cat: 'lipstick', c: '#c07a7c', a: 0.85, min: 2 }],
  natural: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#5a4032', min: 3 }, ...eye(skin, o, ['transition', 'lid'], { ta: 0.7, lid: o.soft, la: 0.6 }), { k: 'mascara', cat: 'mascara', c: '#1a1414', min: 2 }, { k: 'blush', cat: 'blush', c: '#e07b7b', min: 2 }, { k: 'lipstick', cat: 'lipstick', c: o.nudeLip, a: 0.7, min: 2 }],
  soft: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#5a4032', min: 3 }, ...eye(skin, o, ['transition', 'lid', 'highlight']), { k: 'eyeliner', cat: 'eyeliner', c: '#3b2a22', min: 3 }, { k: 'mascara', cat: 'mascara', c: '#1a1414', min: 2 }, { k: 'blush', cat: 'blush', c: '#e88a8a', min: 2 }, { k: 'lipstick', cat: 'lipstick', c: '#c86d80', min: 2 }],
  smoky: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#4a342a', min: 3 }, ...eye(skin, o, ['transition', 'depth', 'lid', 'highlight'], { trans: mix(skin, '#4a3028', 0.55), ta: 1.3, deep: mix(o.deep, '#1e1412', 0.55), lid: mix(o.deep, '#5a4a48', 0.4), matte: true }), { k: 'eyeliner', cat: 'eyeliner', c: '#111111', min: 3 }, { k: 'mascara', cat: 'mascara', c: '#0d0d0d', a: 1.2, min: 2 }, { k: 'blush', cat: 'blush', c: '#c98080', a: 0.6, min: 2 }, liner('#b88078'), { k: 'lipstick', cat: 'lipstick', c: '#b88078', a: 0.6, min: 2 }],
  redlip: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#4a342a', min: 3 }, ...eye(skin, o, ['transition'], { ta: 0.7 }), { k: 'eyelinerWing', cat: 'eyeliner', c: '#111111', wing: true, min: 5 }, { k: 'mascara', cat: 'mascara', c: '#0d0d0d', min: 2 }, { k: 'blush', cat: 'blush', c: '#d98080', a: 0.5, min: 2 }, liner(o.red), { k: 'lipstickBold', cat: 'lipstick', c: o.red, a: 1.15, min: 4 }],
  // More looks (2026-12-21, Liran: different samples for every occasion and outfit colour).
  bronze: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#5a4032', min: 3 }, ...eye(skin, o, ['transition', 'depth', 'lid'], { trans: mix(skin, '#8a5a3a', 0.45), deep: '#6a3e26', lid: '#b07a5c' }), { k: 'mascara', cat: 'mascara', c: '#1a1414', min: 2 }, { k: 'blush', cat: 'blush', c: '#d0805a', min: 2 }, { k: 'highlighter', cat: 'highlighter', c: '#f6dcb0', min: 2 }, { k: 'lipstick', cat: 'lipstick', c: '#a8685a', a: 0.8, min: 2 }],
  berry: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#4a342a', min: 3 }, ...eye(skin, o, ['transition', 'lid'], { lid: o.soft, la: 0.6 }), { k: 'mascara', cat: 'mascara', c: '#0d0d0d', min: 2 }, { k: 'blush', cat: 'blush', c: '#c86a7e', a: 0.6, min: 2 }, liner('#8a2a4a'), { k: 'lipstickBold', cat: 'lipstick', c: '#8a2a4a', min: 4 }],
  peach: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#5a4032', min: 3 }, ...eye(skin, o, ['transition', 'lid'], { trans: mix(skin, '#b8643e', 0.5), ta: 1, lid: '#e8865a', la: 1.1 }), { k: 'mascara', cat: 'mascara', c: '#1a1414', min: 2 }, { k: 'blush', cat: 'blush', c: '#f0907a', min: 2 }, { k: 'lipstick', cat: 'lipstick', c: '#e08a78', a: 0.75, min: 2 }],
  graphic: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#4a342a', min: 3 }, ...eye(skin, o, ['transition'], { ta: 0.6 }), { k: 'eyelinerWing', cat: 'eyeliner', c: '#0d0d0d', wing: true, min: 6 }, { k: 'mascara', cat: 'mascara', c: '#0d0d0d', a: 1.2, min: 2 }, { k: 'blush', cat: 'blush', c: '#d08a80', a: 0.4, min: 2 }, liner(o.nudeLip), { k: 'lipstick', cat: 'lipstick', c: o.nudeLip, a: 0.8, min: 2 }],
  rose: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#5a4032', min: 3 }, ...eye(skin, o, ['transition', 'lid', 'highlight'], { lid: '#c88a7a' }), { k: 'eyeliner', cat: 'eyeliner', c: '#3b2a22', min: 3 }, { k: 'mascara', cat: 'mascara', c: '#1a1414', min: 2 }, { k: 'blush', cat: 'blush', c: '#e48a98', min: 2 }, { k: 'highlighter', cat: 'highlighter', c: '#fbe0d4', min: 2 }, { k: 'lipstick', cat: 'lipstick', c: '#c87888', min: 2 }],
  plum: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#4a342a', min: 3 }, ...eye(skin, o, ['transition', 'depth', 'lid', 'highlight'], { trans: mix(skin, '#6a4050', 0.42), deep: '#4a2440', lid: '#7a4a66' }), { k: 'eyeliner', cat: 'eyeliner', c: '#2a1424', min: 3 }, { k: 'mascara', cat: 'mascara', c: '#0d0d0d', a: 1.2, min: 2 }, { k: 'blush', cat: 'blush', c: '#c98088', a: 0.5, min: 2 }, { k: 'lipstick', cat: 'lipstick', c: '#b87a7a', a: 0.6, min: 2 }],
  nudeGlow: (o, skin) => { const tone = mix(skin, '#9a5638', 0.4); return [{ k: 'brows', cat: 'brows', c: '#5a4032', min: 3 }, ...eye(skin, o, ['transition', 'lid'], { trans: tone, lid: mix(tone, '#f0c8a8', 0.35) }), { k: 'mascara', cat: 'mascara', c: '#1a1414', min: 2 }, { k: 'blush', cat: 'blush', c: mix(tone, '#e07b7b', 0.4), min: 2 }, { k: 'highlighter', cat: 'highlighter', c: '#f8e2c8', min: 2 }, liner(mix(tone, '#c07070', 0.3)), { k: 'lipstick', cat: 'lipstick', c: mix(tone, '#c07070', 0.3), min: 2 }]; },
  glam: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#4a342a', min: 3 }, ...eye(skin, o, ['transition', 'depth', 'lid', 'highlight'], { lid: '#b8876a' }), { k: 'eyeliner', cat: 'eyeliner', c: '#111111', min: 3 }, { k: 'mascara', cat: 'mascara', c: '#0d0d0d', a: 1.2, min: 2 }, { k: 'blush', cat: 'blush', c: '#d97a7a', min: 2 }, { k: 'highlighter', cat: 'highlighter', c: '#fff1d6', min: 2 }, liner('#a8505a'), { k: 'lipstick', cat: 'lipstick', c: '#a8505a', min: 2 }]
};
// How the hand moves in each step (researcher 2026-12-19 19:13, from how top artists teach):
// shown in the mirror as a small animated icon next to the step. Labels: motion.<id> in i18n.
export const MOTION = {
  foundation: 'tap', concealerEyes: 'stripeTap', contour: 'stripeBuff', concealerSpot: 'dot', powder: 'press', brows: 'browHairs',
  eyeTransition: 'sweep', eyeDepth: 'vShape', eyeLid: 'tap', eyeLidMatte: 'press', eyeHighlight: 'dot', eyeliner: 'line',
  eyelinerWing: 'wing', mascara: 'comb', blush: 'up', blushLiquid: 'up', blushCream: 'up', highlighter: 'tap', lipliner: 'inward',
  lipstick: 'outward', lipstickBold: 'outward', setting: 'mist'
};
// For the lookbook: where the look puts its weight (1-5), how hard it is, total minutes incl. drying.
export const META = {
  champagne: { skin: 3, eyes: 4, lips: 2, level: 'easy', mins: 32 },
  natural: { skin: 4, eyes: 2, lips: 2, level: 'easy', mins: 21 },
  soft: { skin: 3, eyes: 3, lips: 3, level: 'easy', mins: 30 },
  smoky: { skin: 3, eyes: 5, lips: 1, level: 'pro', mins: 43 },
  redlip: { skin: 3, eyes: 3, lips: 5, level: 'mid', mins: 38 },
  glam: { skin: 4, eyes: 4, lips: 3, level: 'pro', mins: 43 },
  bronze: { skin: 5, eyes: 3, lips: 2, level: 'mid', mins: 30 },
  berry: { skin: 3, eyes: 2, lips: 5, level: 'mid', mins: 34 },
  peach: { skin: 4, eyes: 2, lips: 3, level: 'easy', mins: 22 },
  graphic: { skin: 3, eyes: 5, lips: 2, level: 'pro', mins: 37 },
  rose: { skin: 4, eyes: 3, lips: 3, level: 'mid', mins: 34 },
  plum: { skin: 3, eyes: 5, lips: 1, level: 'pro', mins: 43 },
  nudeGlow: { skin: 4, eyes: 3, lips: 3, level: 'easy', mins: 26 }
};
const OUTFIT = {
  black: { accent: '#9a6a5a', soft: '#c8957a', deep: '#4a2a2a', red: '#b3122a', nudeLip: '#c46a6a' },
  white: { accent: '#b88a70', soft: '#d6a88a', deep: '#5a3a2a', red: '#c0182c', nudeLip: '#d07a78' },
  red: { accent: '#9a6858', soft: '#c8957a', deep: '#4a2626', red: '#a50f24', nudeLip: '#b86a64' },
  blue: { accent: '#a0683a', soft: '#c89068', deep: '#5a3518', red: '#b3122a', nudeLip: '#c47a6a' },
  green: { accent: '#7a4a66', soft: '#b48a90', deep: '#4a2440', red: '#9e1830', nudeLip: '#c06a74' },
  nude: { accent: '#b07a5a', soft: '#cfa080', deep: '#5a3a28', red: '#b02030', nudeLip: '#c4786a' },
  pink: { accent: '#c07a8a', soft: '#d8a0a8', deep: '#6a3448', red: '#c01848', nudeLip: '#d4788c' },
  // researcher 2026-12-21 08:13: four common evening colours that were missing
  purple: { accent: '#a98268', soft: '#c69a80', deep: '#4a3428', red: '#a8203a', nudeLip: '#c47a74' },
  mustard: { accent: '#7a4a66', soft: '#a88070', deep: '#4a2a3a', red: '#b01830', nudeLip: '#c4786a' },
  metallic: { accent: '#a88a78', soft: '#c8a08a', deep: '#4a3430', red: '#b3122a', nudeLip: '#c47a70' },
  burgundy: { accent: '#9a6a4a', soft: '#c8957a', deep: '#4a2e22', red: '#9a1a2a', nudeLip: '#c07a70' }
};
// Which looks suit an occasion, best first, and how each look sits with the outfit colour
// (+2 made for it, +1 good, -2 clashes). The lookbook shows the four best for the pair, so changing
// either the occasion or the colour changes the samples (Liran 2026-12-21).
const BY_OCC = {
  dinner: ['natural', 'smoky', 'redlip', 'berry', 'bronze', 'nudeGlow', 'rose', 'graphic'],
  date: ['soft', 'smoky', 'redlip', 'rose', 'berry', 'plum', 'peach', 'bronze', 'graphic', 'nudeGlow'],
  event: ['glam', 'soft', 'redlip', 'smoky', 'plum', 'rose', 'graphic', 'bronze', 'nudeGlow'],
  party: ['champagne', 'glam', 'smoky', 'redlip', 'graphic', 'plum'],
  work: ['natural', 'soft', 'nudeGlow', 'peach', 'graphic', 'rose', 'berry'],
  day: ['natural', 'peach', 'soft', 'bronze', 'nudeGlow', 'rose', 'graphic', 'berry']
};
const BY_OUT = {
  black: { champagne: 2, redlip: 2, smoky: 2, graphic: 2, glam: 1, berry: 1, plum: 1 },
  white: { champagne: 1, redlip: 2, bronze: 2, peach: 1, glam: 1, nudeGlow: 1, berry: 1 },
  red: { nudeGlow: 2, smoky: 2, bronze: 2, natural: 1, graphic: 1, redlip: -1, berry: -2, rose: -2, peach: -2 },
  blue: { bronze: 2, peach: 2, smoky: 1, redlip: 1, natural: 1, plum: -1 },
  green: { plum: 2, berry: 2, bronze: 2, rose: 1, peach: -1, redlip: -1 },
  nude: { berry: 2, redlip: 2, bronze: 1, glam: 1, graphic: 1, nudeGlow: -2, natural: -1 },
  pink: { champagne: 2, rose: 2, soft: 2, berry: 1, peach: 1, redlip: -2, bronze: -1 },
  purple: { champagne: 1, glam: 2, bronze: 2, rose: 1, natural: 1, plum: -2, berry: -1 },
  mustard: { plum: 2, bronze: 2, graphic: 2, berry: 1, peach: -2, rose: -1, nudeGlow: -1 },
  metallic: { graphic: 2, natural: 2, nudeGlow: 1, redlip: 1, glam: -1, rose: -1 },
  burgundy: { champagne: 1, smoky: 2, bronze: 2, graphic: 2, nudeGlow: 1, berry: -1, plum: -1, redlip: -1 }
};
export function pickLooks(occ, outfit, n = 4) {
  const list = BY_OCC[occ] || BY_OCC.dinner, fit = BY_OUT[outfit] || {};
  return list.map((id, i) => ({ id, sc: 3 - i * 0.35 + (fit[id] || 0) })).sort((a, b) => b.sc - a.sc).slice(0, n).map((x) => x.id);
}
export const OCCASIONS = Object.keys(BY_OCC);
export const OUTFITS = Object.entries({ black: '#1b1b1b', white: '#ffffff', red: '#c0182c', blue: '#22468a', green: '#2f6b4a', nude: '#d8b89a', pink: '#e58fb0', purple: '#7a4a9a', mustard: '#d0a028', metallic: '#c8b48a', burgundy: '#6a1a2a' });

// On deep skin a light, cool pink lip turns chalky. Real made-up lips there are deeper and warmer than
// the skin, so the soft lip shades move that way with her depth. Reds and berries already carry.
const lipFor = (s, skin) => {
  const t = Math.max(0, Math.min(1, (135 - luma(skin)) / 70)) * 0.5;
  return t && (s.k === 'lipstick' || s.k === 'lipliner') && luma(s.c) > 95 ? { ...s, c: mix(s.c, '#7a3a30', t) } : s;
};

export function buildLooks(occ, outfit, skin) {
  const o = OUTFIT[outfit] || OUTFIT.black;
  return pickLooks(occ, outfit).map((id) => {
    const b = base(skin), cream = SCULPT[id] ? sculpt(skin, SCULPT[id]) : [];
    return { id, steps: [...b.slice(0, -1), ...cream, b.at(-1), ...RECIPES[id](o, skin).map((s) => (id === 'nudeGlow' ? s : lipFor(s, skin))), SET] };
  });
}

const SHADE_CATS = new Set(['lipstick', 'lipliner', 'blush', 'eyeshadow', 'highlighter', 'bronzer']);
// Swap a step's colour for the closest product the person already owns.
export function withShelf(steps, shelf) {
  return steps.map((s) => {
    const mine = shelf.filter((p) => p.cat === s.cat), known = mine.filter((p) => /^#[0-9a-f]{6}$/i.test(p.color || ''));
    // a sculpt shade that is not darker than her skin cannot make a shadow
    const own = s.skin && known.length ? known.filter((p) => luma(p.color) < luma(s.skin) * 0.93) : known;
    if (!own.length && known.length) return { ...s, own: null, near: known[0] };
    // her product with no known colour (QA-70): she uses it, the look keeps its own colour
    if (!own.length) return { ...s, own: mine[0] || null };
    const best = own.sort((a, b) => cdist(a.color, s.c) - cdist(b.color, s.c))[0];
    // QA-84: only a shade close to the look's replaces it; a red lipstick must not turn a nude look red.
    // Farther than that, the look keeps its colour and the product sheet says "you have: …".
    if (SHADE_CATS.has(s.cat) && dE(best.color, s.c) > 20) return { ...s, own: null, near: best };
    return { ...s, c: best.color, own: best };
  });
}

const luma = (c) => { const [r, g, b] = hex(c); return 0.3 * r + 0.59 * g + 0.11 * b; };
function hex(c) { const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
function cdist(a, b) { const x = hex(a), y = hex(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); }
function lighten(c, t) { return '#' + hex(c).map((v) => Math.round(v + (255 - v) * t).toString(16).padStart(2, '0')).join(''); }
export function mix(a, b, t) { const x = hex(a), y = hex(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); }
