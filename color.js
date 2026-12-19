// Colour science for skin and shade matching: sRGB <-> CIE Lab (D65) and a weighted ΔE.
export const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
export const rgbHex = (r) => '#' + r.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const gam = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
const fi = (t) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));
const WX = 0.95047, WZ = 1.08883;
export function rgbLab([r, g, b]) {
  const R = lin(r), G = lin(g), B = lin(b);
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / WX, y = 0.2126 * R + 0.7152 * G + 0.0722 * B, z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / WZ;
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
export function labRgb([L, a, b]) {
  const fy = (L + 16) / 116, x = fi(fy + a / 500) * WX, y = fi(fy), z = fi(fy - b / 200) * WZ;
  return [gam(3.2406 * x - 1.5372 * y - 0.4986 * z), gam(-0.9689 * x + 1.8758 * y + 0.0415 * z), gam(0.0557 * x - 0.204 * y + 1.057 * z)];
}
export const hexLab = (h) => rgbLab(hexRgb(h));
export const labHex = (l) => rgbHex(labRgb(l));
// Skin matching: lightness and warmth (b*) matter most, redness (a*) a little less.
export function dE(h1, h2) {
  const p = typeof h1 === 'string' ? hexLab(h1) : h1, q = typeof h2 === 'string' ? hexLab(h2) : h2;
  return Math.hypot((p[0] - q[0]) * 1.2, (p[1] - q[1]) * 0.8, (p[2] - q[2]) * 1.1);
}
// Words for a skin colour, as i18n keys: depth from L*, undertone from the a*/b* balance.
export function describeSkin(lab) {
  const [L, a, b] = lab;
  const depth = L >= 74 ? 'fair' : L >= 66 ? 'light' : L >= 56 ? 'medium' : L >= 45 ? 'tan' : 'deep';
  const hue = Math.atan2(b, a) * 180 / Math.PI; // ~45 neutral; higher = yellower (warm), lower = pinker (cool)
  const undertone = a < 7 && b > 14 ? 'olive' : hue > 58 ? 'warm' : hue < 46 ? 'cool' : 'neutral';
  return { depth, undertone };
}
