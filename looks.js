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
const SET = { k: 'setting', cat: 'setting', c: '#eef2f5', min: 1 };
// The eye in professional roles (makeup artist, 2026-12-19): transition -> depth -> lid -> highlight.
// Light to dark, matte before shimmer. Transition is a soft matte one or two shades deeper than skin.
const eye = (skin, o, roles, opt = {}) => roles.map((r) => ({
  transition: { k: 'eyeTransition', cat: 'eyeshadow', role: 'transition', c: opt.trans || mix(skin, '#6b4434', 0.42), a: opt.ta ?? 1, min: 2 },
  depth: { k: 'eyeDepth', cat: 'eyeshadow', role: 'depth', c: opt.deep || o.deep, min: 4 },
  lid: { k: 'eyeLid', cat: 'eyeshadow', role: 'lid', c: opt.lid || o.accent, a: opt.la ?? 1, shimmer: true, min: 2 },
  highlight: { k: 'eyeHighlight', cat: 'eyeshadow', role: 'highlight', c: '#f3dfc4', min: 1 }
})[r]);
// Lip liner before a matte, red, dark or nude-with-smoky lip (makeup artist, 2026-12-19 19:27):
// a touch deeper than the lipstick, never much darker. The app swaps in the liner that pairs with her lipstick.
const liner = (lip) => ({ k: 'lipliner', cat: 'lipliner', c: mix(lip, '#3a1a1a', 0.14), min: 3 });
const RECIPES = {
  natural: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#5a4032', min: 3 }, ...eye(skin, o, ['transition', 'lid'], { ta: 0.7, lid: o.soft, la: 0.6 }), { k: 'mascara', cat: 'mascara', c: '#1a1414', min: 2 }, { k: 'blush', cat: 'blush', c: '#e07b7b', min: 2 }, { k: 'lipstick', cat: 'lipstick', c: o.nudeLip, a: 0.7, min: 2 }],
  soft: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#5a4032', min: 3 }, ...eye(skin, o, ['transition', 'lid', 'highlight']), { k: 'eyeliner', cat: 'eyeliner', c: '#3b2a22', min: 3 }, { k: 'mascara', cat: 'mascara', c: '#1a1414', min: 2 }, { k: 'blush', cat: 'blush', c: '#e88a8a', min: 2 }, { k: 'lipstick', cat: 'lipstick', c: '#c86d80', min: 2 }],
  smoky: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#4a342a', min: 3 }, ...eye(skin, o, ['transition', 'depth', 'lid', 'highlight'], { deep: mix(o.deep, '#3a2620', 0.5) }), { k: 'eyeliner', cat: 'eyeliner', c: '#111111', min: 3 }, { k: 'mascara', cat: 'mascara', c: '#0d0d0d', a: 1.2, min: 2 }, { k: 'blush', cat: 'blush', c: '#c98080', a: 0.6, min: 2 }, liner('#b88078'), { k: 'lipstick', cat: 'lipstick', c: '#b88078', a: 0.6, min: 2 }],
  redlip: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#4a342a', min: 3 }, ...eye(skin, o, ['transition'], { ta: 0.7 }), { k: 'eyelinerWing', cat: 'eyeliner', c: '#111111', wing: true, min: 5 }, { k: 'mascara', cat: 'mascara', c: '#0d0d0d', min: 2 }, { k: 'blush', cat: 'blush', c: '#d98080', a: 0.5, min: 2 }, liner(o.red), { k: 'lipstickBold', cat: 'lipstick', c: o.red, a: 1.15, min: 4 }],
  glam: (o, skin) => [{ k: 'brows', cat: 'brows', c: '#4a342a', min: 3 }, ...eye(skin, o, ['transition', 'depth', 'lid', 'highlight'], { lid: '#c09050' }), { k: 'eyeliner', cat: 'eyeliner', c: '#111111', min: 3 }, { k: 'mascara', cat: 'mascara', c: '#0d0d0d', a: 1.2, min: 2 }, { k: 'blush', cat: 'blush', c: '#d97a7a', min: 2 }, { k: 'highlighter', cat: 'highlighter', c: '#fff1d6', min: 2 }, liner('#a8505a'), { k: 'lipstick', cat: 'lipstick', c: '#a8505a', min: 2 }]
};
// How the hand moves in each step (researcher 2026-12-19 19:13, from how top artists teach):
// shown in the mirror as a small animated icon next to the step. Labels: motion.<id> in i18n.
export const MOTION = {
  foundation: 'tap', concealerEyes: 'tap', concealerSpot: 'dot', powder: 'press', brows: 'browHairs',
  eyeTransition: 'sweep', eyeDepth: 'vShape', eyeLid: 'tap', eyeHighlight: 'dot', eyeliner: 'line',
  eyelinerWing: 'wing', mascara: 'comb', blush: 'up', blushLiquid: 'up', blushCream: 'up', highlighter: 'tap', lipliner: 'inward',
  lipstick: 'outward', lipstickBold: 'outward', setting: 'mist'
};
// For the lookbook: where the look puts its weight (1-5), how hard it is, total minutes incl. drying.
export const META = {
  natural: { skin: 4, eyes: 2, lips: 2, level: 'easy', mins: 21 },
  soft: { skin: 3, eyes: 3, lips: 3, level: 'easy', mins: 26 },
  smoky: { skin: 3, eyes: 5, lips: 1, level: 'pro', mins: 39 },
  redlip: { skin: 3, eyes: 3, lips: 5, level: 'mid', mins: 34 },
  glam: { skin: 4, eyes: 4, lips: 3, level: 'pro', mins: 39 }
};
const OUTFIT = {
  black: { accent: '#9a6a5a', soft: '#c8957a', deep: '#4a2a2a', red: '#b3122a', nudeLip: '#c46a6a' },
  white: { accent: '#b88a70', soft: '#d6a88a', deep: '#5a3a2a', red: '#c0182c', nudeLip: '#d07a78' },
  red: { accent: '#9a6858', soft: '#c8957a', deep: '#4a2626', red: '#a50f24', nudeLip: '#b86a64' },
  blue: { accent: '#a0683a', soft: '#c89068', deep: '#5a3518', red: '#b3122a', nudeLip: '#c47a6a' },
  green: { accent: '#7a4a66', soft: '#b48a90', deep: '#4a2440', red: '#9e1830', nudeLip: '#c06a74' },
  nude: { accent: '#b07a5a', soft: '#cfa080', deep: '#5a3a28', red: '#b02030', nudeLip: '#c4786a' },
  pink: { accent: '#c07a8a', soft: '#d8a0a8', deep: '#6a3448', red: '#c01848', nudeLip: '#d4788c' }
};
const BY_OCC = {
  dinner: ['natural', 'smoky', 'redlip'], date: ['soft', 'smoky', 'redlip'], event: ['soft', 'glam', 'redlip'],
  work: ['natural', 'soft', 'redlip'], day: ['natural', 'soft', 'glam']
};
export const OCCASIONS = Object.keys(BY_OCC);
export const OUTFITS = Object.entries({ black: '#1b1b1b', white: '#ffffff', red: '#c0182c', blue: '#22468a', green: '#2f6b4a', nude: '#d8b89a', pink: '#e58fb0' });

export function buildLooks(occ, outfit, skin) {
  const o = OUTFIT[outfit] || OUTFIT.black;
  return BY_OCC[occ].map((id) => ({ id, steps: [...base(skin), ...RECIPES[id](o, skin), SET] }));
}

// Swap a step's colour for the closest product the person already owns.
export function withShelf(steps, shelf) {
  return steps.map((s) => {
    const mine = shelf.filter((p) => p.cat === s.cat), own = mine.filter((p) => /^#[0-9a-f]{6}$/i.test(p.color || ''));
    // her product with no known colour (QA-70): she uses it, the look keeps its own colour
    if (!own.length) return { ...s, own: mine[0] || null };
    const best = own.sort((a, b) => cdist(a.color, s.c) - cdist(b.color, s.c))[0];
    return { ...s, c: best.color, own: best };
  });
}

function hex(c) { const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
function cdist(a, b) { const x = hex(a), y = hex(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); }
function lighten(c, t) { return '#' + hex(c).map((v) => Math.round(v + (255 - v) * t).toString(16).padStart(2, '0')).join(''); }
function mix(a, b, t) { const x = hex(a), y = hex(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); }
