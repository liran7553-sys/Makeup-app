import { render, meshReady, drawGuide, lightOf, measureSkin, faceCrop, focusBox, maxZoom, EYE_CATS } from './makeup.js';
import { hexLab, labHex, dE, describeSkin } from './color.js';
import { buildLooks, withShelf, sculptShades, fitsStep, mix, OCCASIONS, OUTFITS, META, MOTION } from './looks.js';
import { lessonParts } from './brush.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const CATS = ['foundation', 'concealer', 'powder', 'brows', 'eyeshadow', 'eyeliner', 'mascara', 'blush', 'bronzer', 'highlighter', 'lipliner', 'lipstick', 'setting', 'other'];

// ---------- storage (this device only) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('mk.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('mk.' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('mk.' + k); } catch {} }
};
const prefs = Object.assign({ lang: 'he', text: 1, contrast: false, calm: false, speak: false }, store.get('prefs', {}));
// QA-82: "reduce motion" on the phone turns on calm mode everywhere (mirror arrows, zoom glide, selfie
// flash), until she sets the switch in the app herself (calmSet).
const sysCalm = matchMedia('(prefers-reduced-motion: reduce)');
if (!prefs.calmSet) prefs.calm = sysCalm.matches;
// QA-70: before the fix every product without a chosen colour was saved as #c46a6a. Only lipstick-like
// products could plausibly be that colour; elsewhere it is the old default, so drop it.
let shelf = store.get('shelf', []).map((p) => (p.color === '#c46a6a' && !['lipstick', 'lipliner', 'blush'].includes(p.cat) ? { ...p, color: '' } : p));
const S = { occ: 'dinner', outfit: 'black', looks: [], look: null, sel: 0, step: 0, part: 0, mode: 'guide', light: 'day', cut: 50, eye: 0, focus: true };

// ---------- i18n ----------
const langs = window.I18N;
let L = langs[prefs.lang] || langs.he;
const t = (k, p = {}) => (L.s[k] ?? langs.he.s[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => p[n] ?? '');
function applyLang() {
  document.documentElement.lang = L.code;
  document.documentElement.dir = L.dir;
  document.querySelectorAll('[data-i]').forEach((e) => (e.textContent = t(e.dataset.i)));
  document.querySelectorAll('[data-i-label]').forEach((e) => e.setAttribute('aria-label', t(e.dataset.iLabel)));
  document.title = t('app.name') + ': ' + t('app.tag');
}

// ---------- accessibility prefs ----------
function applyPrefs() {
  const r = document.documentElement.classList;
  r.toggle('t2', prefs.text === 2); r.toggle('t3', prefs.text === 3);
  r.toggle('contrast', prefs.contrast); r.toggle('calm', prefs.calm);
  store.set('prefs', prefs);
}
const announce = (m) => { $('live').textContent = ''; setTimeout(() => ($('live').textContent = m), 30); };
const canSpeak = 'speechSynthesis' in window;
const hush = () => { if (canSpeak) speechSynthesis.cancel(); };
function speak(text) {
  if (!canSpeak) return;
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = L.speech; speechSynthesis.speak(u); } catch {}
}

// ---------- tabs / routing ----------
const ICON = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  looks: '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>',
  together: '<rect x="3" y="4" width="8" height="16" rx="2"/><rect x="13" y="4" width="8" height="16" rx="2"/>',
  shelf: '<path d="M3 7h18M3 17h18M6 7V4h3v3M12 7V3h2v4M17 17v-5h3v5M6 17v-6h4v6"/>',
  prefs: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'
};
const VIEWS = { home: 'nav.home', looks: 'nav.looks', together: 'nav.together', shelf: 'nav.shelf', prefs: 'nav.settings' };
function drawTabs() {
  $('tabs').innerHTML = Object.entries(VIEWS).map(([v, k]) =>
    `<a href="#${v}" data-v="${v}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[v]}</svg><span>${esc(t(k))}</span></a>`).join('');
}
let waking = false; // a saved selfie is being opened
function route() { showView(); window.scrollTo(0, 0); }
function showView() {
  const v = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'home';
  document.querySelectorAll('section[data-view]').forEach((s) => s.classList.toggle('on', s.dataset.view === v));
  document.querySelectorAll('#tabs a').forEach((a) => (a.dataset.v === v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  if (v !== 'together') { stopCam(); stopAnim(); hush(); }
  ({ home: drawHome, looks: drawLooks, together: drawTogether, shelf: drawShelf, prefs: drawPrefs })[v]();
}
addEventListener('hashchange', route);

// ---------- face engine ----------
let enginePromise = null, videoEngine = null;
const getVision = () => import('./lib/vision_bundle.js');
const WASM = new URL('wasm', location.href).href.replace(/\/$/, '');
const MODEL = new URL('models/face_landmarker.task', location.href).href;
// QA-170: the engine is two files, and the big one (wasm) used to download after the bar had reached 99%.
// Both are fetched here, so the bar covers the whole wait. Sizes are unpacked bytes: a gzipped answer
// reports a smaller content-length than what the reader hands over.
const SIZE = { model: 3758596, wasm: 9574032 };
const got = { model: 0, wasm: 0 }, watchers = new Set();
async function download(url, k) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(k + ' ' + res.status);
  const r = res.body.getReader(), parts = []; got[k] = 0;
  for (;;) {
    const { done, value } = await r.read(); if (done) break;
    parts.push(value); got[k] += value.length;
    const pct = Math.min(99, Math.round((got.model + got.wasm) / (SIZE.model + SIZE.wasm) * 100));
    watchers.forEach((f) => f(pct));
  }
  return new Blob(parts, { type: k === 'wasm' ? 'application/wasm' : 'application/octet-stream' });
}
let filesP = null, modelBuf = null, fileset = null, plainFiles = null;
function engineFiles() {
  return filesP || (filesP = (async () => {
    const { FilesetResolver } = await getVision();
    const fs = await FilesetResolver.forVisionTasks(WASM);
    const [wasm, model] = await Promise.all([download(fs.wasmBinaryPath, 'wasm'), download(MODEL, 'model')]);
    modelBuf = new Uint8Array(await model.arrayBuffer());
    plainFiles = fs; fileset = { ...fs, wasmBinaryPath: URL.createObjectURL(wasm) };
  })().catch((e) => { filesP = null; throw e; }));
}
async function makeEngine(mode, onP) {
  const { FaceLandmarker } = await getVision();
  if (onP) watchers.add(onP);
  try { await engineFiles(); } finally { watchers.delete(onP); }
  const opts = (delegate) => ({ baseOptions: { modelAssetBuffer: modelBuf, delegate }, runningMode: mode, numFaces: 1 });
  if (mode === 'VIDEO') { try { return await FaceLandmarker.createFromOptions(fileset, opts('GPU')); } catch (e) { console.warn('GPU off', e); } }
  try { return await FaceLandmarker.createFromOptions(fileset, opts('CPU')); } catch (e) {
    // a browser that will not run the engine from memory gets it from its normal address
    if (fileset === plainFiles) throw e;
    console.warn('engine from memory', e); fileset = plainFiles;
    return FaceLandmarker.createFromOptions(fileset, opts('CPU'));
  }
}
function getEngine(onP) {
  if (!enginePromise) enginePromise = makeEngine('IMAGE', onP).catch((e) => { enginePromise = null; throw e; });
  return enginePromise;
}

// ---------- the person's face ----------
// Her own correction of the measured shade ("looks lighter/darker to me"), in L* units, kept on this device.
let skinAdj = store.get('skinAdj', 0);
const adjSkin = (tone) => labHex([tone.lab[0] + skinAdj, tone.lab[1], tone.lab[2]]);
let face = null; // {img, lm, skin, crop}
async function loadFace(dataUrl, onP) {
  const img = new Image(); img.src = dataUrl; await img.decode();
  const eng = await getEngine(onP);
  const r = eng.detect(img);
  const lm = r.faceLandmarks?.[0];
  return lm ? makeFace(img, lm) : null;
}
function makeFace(img, lm) {
  const tone = measureSkin(img, lm);
  return { img, lm, tone, skin: adjSkin(tone), crop: faceCrop(lm, img.naturalWidth, img.naturalHeight) };
}
// The points found in her selfie are kept next to it on this phone, so coming back needs no engine at all.
const packLm = (lm) => lm.flatMap((p) => [p.x, p.y, p.z].map((v) => +v.toFixed(5)));
function keepFace(url, f) { store.set('photo', url); store.set('photoLm', { n: url.length, p: packLm(f.lm) }); return store.get('photo', null) === url; }
async function wakeFace(url) {
  const k = store.get('photoLm', null);
  if (k?.n !== url.length || k.p?.length !== 478 * 3) return null; // saved before this version
  // without the engine download to wait for, the face mesh may still be on its way; painting before it
  // arrives would fall back to the simple painter and the looks would stay that way
  await Promise.race([meshReady, new Promise((r) => setTimeout(r, 4000))]);
  const img = new Image(); img.src = url; await img.decode();
  return makeFace(img, Array.from({ length: 478 }, (_, i) => ({ x: k.p[i * 3], y: k.p[i * 3 + 1], z: k.p[i * 3 + 2] })));
}
// Canvas height in real screen pixels, so a picture is as sharp as the phone can show it.
const sharp = (el, d = 720) => Math.round(el.clientHeight ? Math.max(560, Math.min(1440, el.clientHeight * (window.devicePixelRatio || 1))) : d);
function paint(canvas, steps, upto, f = face, size = sharp(canvas)) {
  if (!f) return;
  const { crop } = f;
  canvas.width = Math.round(size * 0.8); canvas.height = size;
  const k = canvas.width / crop.w;
  render(canvas.getContext('2d'), f.img, f.lm, steps, upto, { k, ox: -crop.x * k, oy: -crop.y * k });
}
const wide = (p) => p.naturalWidth || p.width, tall = (p) => p.naturalHeight || p.height;
// A part of a picture as a JPEG, its long side at most max px.
function cutPhoto(src, b, max, q = 0.9) {
  const s = Math.min(1, max / Math.max(b.w, b.h)), c = document.createElement('canvas'); c.width = Math.round(b.w * s); c.height = Math.round(b.h * s);
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(src, b.x, b.y, b.w, b.h, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
const wholePhoto = (src) => cutPhoto(src, { x: 0, y: 0, w: wide(src), h: tall(src) }, 1280);
async function openPhoto(file) {
  try { return await createImageBitmap(file); } catch { // some phones refuse a very large photo here
    const img = new Image(), u = URL.createObjectURL(file); img.src = u; try { await img.decode(); } finally { setTimeout(() => URL.revokeObjectURL(u), 60000); } return img;
  }
}
// The face is found on a small copy. The picture she sees is then cut again from the photo itself, around
// her face, so the pixels go to her face and not to the background: a face far from the camera used to
// be left with a few hundred of them. Returns null when the photo has nothing more to give.
async function sharpFace(f, src, max = 2000) {
  const W = wide(src), H = tall(src), xs = f.lm.map((p) => p.x * W), ys = f.lm.map((p) => p.y * H);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), side = Math.max(y1 - y0, x1 - x0) * 2.6;
  const w = Math.min(W, side), h = Math.min(H, side), b = { w, h, x: Math.max(0, Math.min(W - w, (x0 + x1 - w) / 2)), y: Math.max(0, Math.min(H - h, (y0 + y1 - h) / 2 - h * 0.03)) };
  const gain = Math.min(1, max / Math.max(w, h)) * W / f.img.naturalWidth; // new px per px she has now
  if (gain < 1.1) return null;
  const url = cutPhoto(src, b, max), img = new Image(); img.src = url; await img.decode();
  return { url, f: makeFace(img, f.lm.map((p) => ({ x: (p.x * W - b.x) / w, y: (p.y * H - b.y) / h, z: p.z * W / w }))) };
}

// While the engine loads she sees her own photo with a progress line; if no face is found, the same
// photo stays with one thing to fix. A failed retake never touches the face she already has.
let lastTry = 0;
function showWait(html, bad) {
  const w = $('wait'); w.classList.remove('hidden'); w.classList.toggle('bad', !!bad); $('faceBox').classList.add('busy');
  w.innerHTML = html;
}
function endWait() { $('wait').classList.add('hidden'); $('wait').innerHTML = ''; $('faceBox').classList.remove('busy'); }
function drawRaw(img) {
  const c = $('avatar'), x = c.getContext('2d'); c.width = 576; c.height = 720;
  const k = Math.max(576 / img.naturalWidth, 720 / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
  x.drawImage(img, (576 - w) / 2, (720 - h) / 2, w, h);
}
function failWait(title, body) {
  showWait(`<p class="w-t" role="alert">${esc(t(title))}</p><p class="w-b">${esc(t(body))}</p>
    <div class="w-row"><button id="wAgain">${esc(t('wait.again'))}</button>${face ? `<button id="wKeep" class="ghost">${esc(t('wait.keep'))}</button>` : `<label class="btn ghost" for="selfie">${esc(t('wait.other'))}</label>`}</div>`, true);
}
$('wait').addEventListener('click', (e) => {
  if (e.target.id === 'wAgain') { endWait(); drawHome(); if (e.target.dataset.url) useSelfie(retryUrl, retrySrc); else $('takeBtn').click(); }
  if (e.target.id === 'wKeep') { endWait(); drawHome(); $('takeBtn').focus(); }
});
let retryUrl = '', retrySrc = null;
// url: the small copy the face is found on; src: the full photo, when there is one
async function useSelfie(url, src = null) {
  const mine = ++lastTry; retryUrl = url; retrySrc = src;
  $('homeStatus').textContent = '';
  const img = new Image(); img.src = url;
  try {
    await img.decode(); drawRaw(img);
    showWait(`<p class="w-t" role="status">${esc(t('wait.title'))}</p><p class="w-b" id="wB">${esc(t('wait.load'))}</p>
      <div class="w-bar" id="wBar" role="progressbar" aria-label="${esc(t('wait.title'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>`);
    $('faceBox').scrollIntoView?.({ behavior: prefs.calm ? 'auto' : 'smooth', block: 'center' });
    const f = await loadFace(url, (p) => { const b = $('wBar'); if (!b || mine !== lastTry) return; b.setAttribute('aria-valuenow', p); b.firstChild.style.transform = `scaleX(${p / 100})`; if (p >= 99) $('wB').textContent = t('wait.find'); });
    if (mine !== lastTry) return false;
    if (!f) { failWait('wait.noFace', 'wait.noFaceB'); return false; }
    skinAdj = 0; store.set('skinAdj', 0); f.skin = adjSkin(f.tone);
    const best = src ? await sharpFace(f, src).catch((e) => (console.warn('sharp', e), null)) : null;
    if (mine !== lastTry) return false;
    retrySrc = null;
    face = best ? best.f : f;
    if (!best || !keepFace(best.url, best.f)) keepFace(url, f); // no room for the large one: the small one still opens next time
 S.looks = []; S.look = null;
    endWait(); announce(t('home.title'));
    drawHome(); return true;
  } catch (err) {
    console.error(err); if (mine !== lastTry) return false;
    failWait('wait.net', 'wait.netB'); $('wAgain').dataset.url = '1'; return false;
  }
}
$('selfie').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  let src; try { src = await openPhoto(file); } catch (err) { console.warn('photo', err); failWait('wait.noFace', 'wait.noFaceB'); return; }
  await useSelfie(wholePhoto(src), src);
});

// ---------- home ----------
function drawHome() {
  const has = !!face;
  $('homeTitle').textContent = t(has ? 'home.title' : 'home.newTitle');
  $('homeBody').classList.toggle('hidden', has);
  $('takeBtn').textContent = t(has ? 'home.retake' : 'home.take');
  $('goLooks').classList.toggle('hidden', !has);
  $('avatar').setAttribute('aria-label', t('home.sample'));
  if (has) paint($('avatar'), [], 0); else drawSilhouette($('avatar'));
  drawTone();
  $('homeShelf').textContent = shelf.length ? t('home.shelfCount', { n: shelf.length }) : t('home.shelfEmpty');
}
// "Your shade": what the selfie taught us, placed among real foundations, with 3 matches.
function drawTone() {
  const box = $('toneCard');
  box.classList.toggle('hidden', !face?.tone);
  if (!face?.tone) return;
  if (!face.tone.light.bright) {
    // too dark to trust: say so plainly, no "best match" that could cost her a wrong foundation
    box.innerHTML = `<p class="eyebrow">${esc(t('tone.eyebrow'))}</p><h2 id="toneT">${esc(t('tone.dimTitle'))}</h2>
      <p>${esc(t('tone.dimBody'))}</p><button class="btn" data-retake>${esc(t('tone.dimRetake'))}</button>`;
    return;
  }
  const lab = hexLab(face.skin), d = describeSkin(lab), good = face.tone.light.bright && face.tone.light.even;
  const found = products.filter((p) => p.cat === 'foundation').map((p) => ({ p, lab: hexLab(p.hex) })).sort((a, b) => b.lab[0] - a.lab[0]);
  const conc = products.filter((p) => p.cat === 'concealer').sort((a, b) => dE(a.hex, face.skin) - dE(b.hex, face.skin))[0];
  const blush = blushFor('soft')[0];
  const best = found.slice().sort((a, b) => dE(a.lab, lab) - dE(b.lab, lab)).slice(0, 3);
  const pct = (x) => Math.max(60, Math.round(100 - dE(x, lab) * 1.2));
  let pos = 50;
  if (found.length > 1) { const hi = found[0].lab[0], lo = found.at(-1).lab[0]; pos = Math.max(2, Math.min(98, (hi - lab[0]) / (hi - lo) * 100)); }
  const item = (p, extra, cls = '') => `<li class="${cls}"><span class="sw" style="background:${esc(p.hex)}"></span><span><span class="br">${esc(p.brand)}</span><bdi class="sh">${esc(p.shade)}</bdi><small>${esc(p.line)}${p.undertone ? ' · ' + esc(t('ut.' + p.undertone)) : ''}</small></span>${extra}</li>`;
  box.innerHTML = `<p class="eyebrow">${esc(t('tone.eyebrow'))}</p>
    <div class="trow"><div class="mag"><canvas id="toneMag" aria-hidden="true"></canvas><i style="background:${face.skin}"></i></div>
      <div><h2 id="toneT">${esc(t('tone.title', { depth: t('depth.' + d.depth), ut: t('ut.' + d.undertone) }))}</h2>
      <dl><dt>${esc(t('tone.depth'))}</dt><dd>${esc(t('depth.' + d.depth))}</dd><dt>${esc(t('tone.ut'))}</dt><dd>${esc(t('ut.' + d.undertone))}</dd><dt>HEX</dt><dd><bdi>${esc(face.skin.toUpperCase())}</bdi></dd></dl>
      <span class="conf${good ? '' : ' est'}">${esc(t(good ? 'tone.good' : 'tone.est'))}</span></div></div>
    ${found.length ? `<h3>${esc(t('tone.fan', { n: found.length }))}</h3>
    <div class="tfan" style="background:linear-gradient(to left,${found.map((f) => f.p.hex).join(',')})" role="img" aria-label="${esc(t('tone.fan', { n: found.length }))}"><span class="mk" style="inset-inline-start:${pos.toFixed(1)}%"><span>${esc(t('tone.you'))}</span></span></div>` : ''}
    <div class="tadj"><button class="ghost" data-adj="2">${esc(t('tone.lighter'))}</button><button class="ghost" data-adj="-2">${esc(t('tone.darker'))}</button></div>
    ${best.length ? `<h3>${esc(t('tone.matches'))}</h3><ul class="tmatch">${best.map((b, i) => item(b.p, `<span class="pc">${pct(b.lab)}%<small>${esc(t(i ? 'tone.match' : 'tone.best'))}</small></span>`, i ? '' : 'best')).join('')}</ul>` : ''}
    ${conc ? `<h3>${esc(t('tone.conc'))}</h3><ul class="tmatch">${item(conc, '')}</ul>` : ''}
    ${blush ? `<h3>${esc(t('tone.blush'))}</h3><ul class="tmatch">${item(blush, '')}</ul>` : ''}`;
  // magnifier: her cheek, enlarged
  const c = $('toneMag'), L = face.lm, w = face.img.naturalWidth, h = face.img.naturalHeight;
  const ch = { x: (L[50].x * 0.7 + L[205].x * 0.3) * w, y: (L[50].y * 0.7 + L[205].y * 0.3) * h }, r = Math.abs(L[454].x - L[234].x) * w * 0.16;
  c.width = 208; c.height = 208;
  c.getContext('2d').drawImage(face.img, ch.x - r, ch.y - r, r * 2, r * 2, 0, 0, 208, 208);
}
$('toneCard').addEventListener('click', (e) => {
  if (e.target.closest('[data-retake]')) { $('takeBtn').click(); return; }
  const b = e.target.closest('[data-adj]'); if (!b || !face) return;
  skinAdj = Math.max(-12, Math.min(12, skinAdj + +b.dataset.adj)); store.set('skinAdj', skinAdj);
  face.skin = adjSkin(face.tone); S.looks = []; S.look = null;
  drawTone(); $('toneCard').querySelector(`[data-adj="${b.dataset.adj}"]`)?.focus(); announce(t('tone.adjusted'));
});
function drawSilhouette(c) {
  c.width = 400; c.height = 500; const x = c.getContext('2d');
  x.clearRect(0, 0, 400, 500); x.fillStyle = '#5b123822';
  x.beginPath(); x.ellipse(200, 210, 110, 140, 0, 0, 7); x.fill();
  x.beginPath(); x.ellipse(200, 500, 170, 110, 0, 0, 7); x.fill();
}
$('goLooks').onclick = () => (location.hash = 'looks');

// ---------- looks: the lookbook ----------
// One sentence instead of a form, a rail of portraits (recommended first), and the chosen look's details.
function sentence() {
  const sel = (id, label, opts) => `<span class="lb-pick">${id === 'lbOut' ? `<span class="lb-odot" id="lbDot" style="background:${OUTFITS.find(([o]) => o === S.outfit)[1]}"></span>` : ''}<label class="sr" for="${id}">${esc(t(label))}</label><select id="${id}">${opts}</select></span>`;
  const occ = sel('lbOcc', 'looks.occasion', OCCASIONS.map((o) => `<option value="${o}"${o === S.occ ? ' selected' : ''}>${esc(t('occTo.' + o))}</option>`).join(''));
  const out = sel('lbOut', 'looks.outfit', OUTFITS.map(([o]) => `<option value="${o}"${o === S.outfit ? ' selected' : ''}>${esc(t('col.' + o))}</option>`).join(''));
  // a picker and the punctuation right after it stay on one line ("לבן ▾." never leaves the dot alone)
  return t(has('looks.sentence.' + S.occ) ? 'looks.sentence.' + S.occ : 'looks.sentence', { occ: '{occ}', outfit: '{outfit}' }).split(/(\{occ\}|\{outfit\})/).map((part, i, all) => {
    if (part === '{occ}' || part === '{outfit}') { const p = (all[i + 1] || '').match(/^[.,!?]*/)[0]; return `<span class="lb-nw">${part === '{occ}' ? occ : out}${esc(p)}</span>`; }
    return esc(i && /^\{/.test(all[i - 1]) ? part.replace(/^[.,!?]*/, '') : part);
  }).join('');
}
function drawLooks(shuffle) {
  const need = !face;
  $('lbSentence').innerHTML = sentence();
  $('looksNeed').classList.toggle('hidden', !need);
  $('lbDock').classList.toggle('hidden', need);
  $('lbDetail').classList.toggle('hidden', need);
  $('looksNeed').textContent = t(waking ? 'wait.waking' : 'looks.needPhoto');
  if (need && waking) { $('lbBook').textContent = ''; $('lookList').innerHTML = ''; $('lbPager').innerHTML = ''; return; }
  if (need) { $('lbBook').textContent = ''; $('lookList').innerHTML = `<a class="btn" href="#home">${esc(t('home.take'))}</a>`; $('lbPager').innerHTML = ''; return; }
  S.looks = buildLooks(S.occ, S.outfit, face.skin).map((l) => ({ ...l, steps: blushByFormat(linerFollowsLip(withShelf(withBlush(l.id, l.steps), shelf))) }));
  S.sel = Math.min(S.sel, S.looks.length - 1);
  $('lbBook').textContent = t('looks.book', { n: S.looks.length });
  const n = String(S.looks.length).padStart(2, '0');
  $('lookList').innerHTML = S.looks.map((l, i) => `<div role="listitem" style="display:contents"><button class="lb-card" data-l="${i}" aria-current="${i === S.sel}" aria-describedby="lbHold">
      <canvas id="lk${i}" aria-hidden="true"></canvas><canvas id="lkb${i}" class="before" aria-hidden="true"></canvas>
      ${i === 0 ? `<span class="lb-badge rec glass">${esc(t('looks.rec'))}</span>` : ''}<span class="lb-hint glass" aria-hidden="true"></span><span class="lb-prodtag glass" aria-hidden="true">${esc(t('looks.tapProds'))}</span>
      <span class="lb-holdtag glass" aria-hidden="true">${esc(t('looks.holdOn'))}</span>
      <span class="lb-cap"><span class="lb-num">${String(i + 1).padStart(2, '0')} / ${n}</span><h2>${esc(t('look.' + l.id))}</h2><p>${esc(t('look.' + l.id + '.d'))}</p></span></button></div>`).join('')
    + `<span class="sr" id="lbHold">${esc(t('looks.hold'))}</span>`;
  $('lookList').classList.remove('shuffle');
  if (shuffle) { void $('lookList').offsetWidth; $('lookList').classList.add('shuffle'); }
  const size = sharp($('lk0'), 1120);
  S.looks.forEach((l, i) => { paint($('lk' + i), l.steps, l.steps.length, face, size); paint($('lkb' + i), [], 0, face, size); });
  $('lbPager').innerHTML = S.looks.map((_, i) => `<i class="${i === S.sel ? 'on' : ''}"></i>`).join('');
  drawLookDetail();
}
// The real product closest in colour among those whose finish does the step's job (no matte for a glow).
const nearest = (s) => products.filter((x) => fitsStep(x, s)).sort((a, b) => dE(a.hex, s.c) - dE(b.hex, s.c))[0];
// The products a look uses: hers first, otherwise the closest real shade in the product list.
function lookProducts(l) {
  const seen = new Set(), out = [];
  for (const s of l.steps) {
    if (s.cat === 'powder' || seen.has(s.k)) continue;
    seen.add(s.k);
    if (s.own) { out.push({ own: s.own, s }); continue; }
    const p = s.rec || (s.cat === 'bronzer' ? sculptShades(products, s.skin)[0] : nearest(s));
    if (p) out.push({ p, s }); // no real product yet (e.g. mascara): leave it out rather than show an empty "coming soon" card
  }
  // keep one card per category for the same product (both concealer jobs can share a shade)
  return out.filter((x, i) => !x.p || out.findIndex((y) => y.p?.id === x.p.id) === i);
}
function drawLookDetail() {
  const l = S.looks[S.sel]; if (!l) return;
  const m = META[l.id], own = l.steps.filter((s) => s.own).length;
  const bar = (k) => { const v = m[k], peak = v === Math.max(m.skin, m.eyes, m.lips);
    return `<dt>${esc(t('emph.' + k))}</dt><dd><span class="lb-bar${peak ? ' peak' : ''}" role="img" aria-label="${esc(t('looks.emphOf', { a: t('emph.' + k), n: v }))}">${[1, 2, 3, 4, 5].map((j) => `<span class="${j <= v ? 'f' : ''}"></span>`).join('')}</span></dd>`; };
  const card = ({ p, own: o, s }) => {
    if (o) return `<li class="lb-pc"><span class="lb-sw" style="background:${/^#[0-9a-f]{6}$/i.test(o.color) ? o.color : esc(s.c)}"></span><span class="lb-br">${esc(o.brand || t('cat.' + s.cat))}</span><bdi class="lb-sh">${esc(o.shade || o.name || '')}</bdi><span class="lb-ln">${esc(t('step.' + s.k))}</span><span class="lb-own">${esc(t('looks.inShelf'))}</span></li>`;
    if (p) return `<li class="lb-pc"><span class="lb-sw" style="background:${esc(p.hex)}"></span><span class="lb-br">${esc(p.brand)}</span><bdi class="lb-sh">${esc(pname(p))}</bdi><span class="lb-ln">${esc(t('step.' + s.k))}</span>${owned(p) ? `<span class="lb-own">${esc(t('looks.inShelf'))}</span>` : ''}</li>`;
    return `<li class="lb-pc soon"><span class="lb-sw"></span><span class="lb-br">${esc(t('cat.' + s.cat))}</span><span class="lb-ln">${esc(t('looks.soon'))}</span></li>`;
  };
  $('lbDetail').innerHTML = `<div class="lb-fade">
    <dl class="lb-stats"><div><dd>${l.steps.length}</dd><dt>${esc(t('looks.stepsL'))}</dt></div><div><dd>${m.mins}</dd><dt>${esc(t('looks.mins'))}</dt></div>
      <div><dd>${esc(t('level.' + m.level))}</dd><dt>${esc(t('looks.levelL'))}</dt></div><div><dd>${own}/${l.steps.length}</dd><dt>${esc(t('looks.shelfL'))}</dt></div></dl>
    <p class="lb-why">${esc(t('look.' + l.id + '.why'))} ${esc(t('outfit.' + S.outfit + '.why'))}</p>
    <h3>${esc(t('looks.emph'))}</h3><dl class="lb-prof">${['skin', 'eyes', 'lips'].map(bar).join('')}</dl>
    <div class="lb-ph"><h3>${esc(t('looks.prods'))}</h3><button class="lb-allp" id="lbAllP">${esc(t('looks.allProds'))}</button></div><ul class="lb-prods">${lookProducts(l).map(card).join('')}</ul></div>`;
  $('lbStart').textContent = t('looks.startMins', { n: m.mins });
  $('lbAllP').onclick = () => openSheet(S.sel);
}
// Tap the chosen look: every product that exact look uses, step by step (Liran 2026-12-21).
// Hers first; otherwise the real product the look was built from, or the closest real shade.
function sheetItems(l) {
  const out = [];
  l.steps.forEach((s, i) => {
    const it = s.own ? { s, i, own: s.own } : { s, i, p: s.pick || s.rec || (s.cat === 'setting' ? shadesFor(s)[0] : s.cat === 'bronzer' ? sculptShades(products, s.skin)[0] : nearest(s)) };
    // the same product in two steps in a row (both concealer jobs) is one row: "steps 2 and 3"
    const prev = out.at(-1), key = (x) => x.own || x.p?.id;
    if (prev && key(it) && key(prev) === key(it) && prev.s.cat === s.cat) { prev.also = i; return; }
    out.push(it);
  });
  return out;
}
function openSheet(idx) {
  const l = S.looks[idx]; if (!l || !face) return;
  const items = sheetItems(l), mine = items.filter((x) => x.own || (x.p && owned(x.p))).length;
  $('lsTitle').textContent = t('look.' + l.id);
  $('lsMeta').textContent = t(mine ? 'ls.meta' : 'ls.meta0', { n: l.steps.length, k: mine, m: META[l.id].mins });
  paint($('lsFace'), l.steps, l.steps.length, face, 180);
  $('lsList').innerHTML = items.map(({ s, i, own: o, p, also }) => {
    const col = o ? (/^#[0-9a-f]{6}$/i.test(o.color) ? o.color : s.c) : p ? p.hex : s.c;
    const name = o ? [o.brand, o.name, o.shade].filter(Boolean).join(' ') : p ? p.brand + ' · ' + pname(p) : t('ls.any', { c: t('cat.' + s.cat) });
    // QA-83: no product in the database for this step yet (e.g. mascara): words that fit the category
    const anyB = has('ls.anyB.' + s.cat) ? t('ls.anyB.' + s.cat) : t('ls.anyB');
    const near = s.near ? `<span class="ls-near">${esc(t('ls.near', { p: [s.near.brand, s.near.name, s.near.shade].filter(Boolean).join(' ') }))}</span>` : '';
    const line = (o ? esc(t('fan.fromShelf')) : p ? `<bdi>${esc(p.line || '')}</bdi>${p.finish ? ' · ' + esc(t('finish.' + p.finish)) : ''}` : esc(anyB)) + near;
    const have = o || (p && owned(p));
    const link = !o && p && /^https:\/\//.test(p.source_url || '') ? `<a href="${esc(p.source_url)}" target="_blank" rel="noopener">${esc(t('shelf.src'))}</a>` : '';
    return `<li><span class="ls-sw" style="background:${esc(col)}"></span><span class="ls-step">${esc(also != null ? t('ls.steps2', { a: i + 1, b: also + 1 }) + ' · ' + t('cat.' + s.cat) : t('ls.step', { n: i + 1 }) + ' · ' + t('step.' + s.k))}</span>
      <span class="ls-name"><bdi>${esc(name)}</bdi></span><span class="ls-line">${line}${link}</span>
      <span class="ls-tag${have ? ' own' : ''}">${esc(t(have ? 'looks.inShelf' : p ? 'ls.get' : 'ls.any.tag'))}</span></li>`;
  }).join('');
  $('lsStart').textContent = t('ls.start');
  $('lsStart').onclick = () => { $('lookSheet').close(); selectLook(idx); $('lbStart').click(); };
  $('lookSheet').showModal();
  $('lsList').scrollTop = 0;
}
$('lsClose').onclick = () => $('lookSheet').close();
$('lookSheet').addEventListener('click', (e) => { if (e.target === $('lookSheet')) $('lookSheet').close(); });
function selectLook(i, scroll) {
  if (i === S.sel && !scroll) return;
  S.sel = i;
  document.querySelectorAll('.lb-card').forEach((c) => c.setAttribute('aria-current', +c.dataset.l === i));
  $('lbPager').querySelectorAll('i').forEach((p, j) => p.classList.toggle('on', j === i));
  if (scroll) document.querySelector(`.lb-card[data-l="${i}"]`)?.scrollIntoView({ behavior: prefs.calm ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
  drawLookDetail();
}
$('lbSentence').addEventListener('change', (e) => {
  if (e.target.id === 'lbOcc') S.occ = e.target.value; else if (e.target.id === 'lbOut') S.outfit = e.target.value; else return;
  const id = e.target.id; S.sel = 0; drawLooks(true); $(id).focus();
  $('lookList').scrollTo({ left: 0 });
});
// Press and hold a portrait to see her without makeup; a tap chooses it.
let holdT = 0, held = false;
const holdOff = () => { clearTimeout(holdT); document.querySelectorAll('.lb-card.hold').forEach((c) => c.classList.remove('hold')); };
$('lookList').addEventListener('pointerdown', (e) => {
  const c = e.target.closest('.lb-card'); if (!c) return;
  held = false; clearTimeout(holdT);
  holdT = setTimeout(() => { held = true; c.classList.add('hold'); }, 180);
});
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('lookList').addEventListener(ev, holdOff);
$('lookList').addEventListener('contextmenu', (e) => { if (e.target.closest('.lb-card')) e.preventDefault(); });
$('lookList').addEventListener('keydown', (e) => {
  const c = e.target.closest('.lb-card'); if (!c || e.key !== ' ') return;
  e.preventDefault(); if (!e.repeat) { held = false; holdT = setTimeout(() => { held = true; c.classList.add('hold'); }, 180); }
});
$('lookList').addEventListener('keyup', (e) => {
  const c = e.target.closest('.lb-card'); if (!c || e.key !== ' ') return;
  e.preventDefault(); holdOff(); if (!held) { clearTimeout(railT); tapLock = performance.now() + 700; selectLook(+c.dataset.l, true); }
});
$('lookList').addEventListener('click', (e) => {
  const c = e.target.closest('.lb-card'); if (!c) return;
  if (held) { held = false; return; }
  clearTimeout(railT); tapLock = performance.now() + 700;
  // a tap on the chosen look opens its products; a tap on another look chooses it
  if (+c.dataset.l === S.sel) { openSheet(S.sel); return; }
  selectLook(+c.dataset.l, true);
});
// On phones, the card that settles in the middle of the rail is the chosen one.
// A tap wins: while the rail glides to the tapped card (or cannot centre it, as on a tablet where
// the rail is short), the scroll must not pick its neighbour instead.
let railT = 0, tapLock = 0;
$('lookList').addEventListener('scroll', () => {
  clearTimeout(railT);
  if (performance.now() < tapLock) { tapLock = performance.now() + 250; return; }
  railT = setTimeout(() => {
    const r = $('lookList'), mid = r.getBoundingClientRect().left + r.clientWidth / 2;
    let best = S.sel, bd = Infinity;
    r.querySelectorAll('.lb-card').forEach((c) => { const b = c.getBoundingClientRect(), d = Math.abs(b.left + b.width / 2 - mid); if (d < bd) { bd = d; best = +c.dataset.l; } });
    if (r.scrollWidth > r.clientWidth + 4) selectLook(best);
  }, 90);
}, { passive: true });
$('lbStart').onclick = () => { const l = S.looks[S.sel]; if (!l) return; S.look = l; S.look.picks = {}; S.step = 0; S.part = 0; dryEnd = 0; document.querySelector('#togMain .panel').scrollTop = 0; location.hash = 'together'; };

// ---------- camera ----------
async function openCam(w = 960, h = 1280) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { key: 'cam.insecure' });
  try {
    return await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: w }, height: { ideal: h } }, audio: false });
  } catch (e) {
    throw Object.assign(e, { key: e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'cam.denied' : /NotFound|Overconstrained/.test(e?.name) ? 'cam.none' : 'cam.fail' });
  }
}
const stopStream = (st) => st?.getTracks().forEach((tr) => tr.stop());

// ---------- selfie ritual: live checks around the face, then an automatic shot ----------
// Four checks from the face points: centred and sized, enough light, even light, looking straight.
// All green for 600ms -> 3-2-1 -> shot. The white button always works.
let shotCam = null, shotRaf = 0, shotState = null;
const CHECKS = ['center', 'bright', 'even', 'straight'];
$('takeBtn').onclick = async () => {
  const st = $('homeStatus'); st.textContent = '';
  try { shotCam = await openCam(1440, 1920); } catch (e) { st.textContent = t(e.key || 'cam.fail'); return; }
  const v = $('shotVid'); v.srcObject = shotCam; $('shotDlg').showModal(); await v.play().catch(() => {});
  shotState = { ok: {}, since: 0, count: 0, msg: '', said: '' };
  drawChecks({}); setShotMsg(t('shot.loading'));
  try { if (!videoEngine) videoEngine = await makeEngine('VIDEO'); } catch (e) { console.error(e); setShotMsg(t('shot.m.manual')); return; }
  if (shotCam) shotLoop();
};
function setShotMsg(m) {
  if (!shotState || shotState.msg === m) return;
  shotState.msg = m; $('shotMsg').textContent = m;
  if (prefs.speak && m !== shotState.said) { shotState.said = m; speak(m); }
}
function drawChecks(ok) {
  $('shotChecks').innerHTML = CHECKS.map((k) => `<li class="${ok[k] ? 'ok' : ok[k] === false ? 'bad' : ''}"><b aria-hidden="true">${ok[k] ? '✓' : ok[k] === false ? '!' : '·'}</b>${esc(t('shot.ck.' + k))}<span class="sr">: ${esc(t(ok[k] ? 'shot.ok' : 'shot.bad'))}</span></li>`).join('');
  const n = CHECKS.filter((k) => ok[k]).length, arc = $('ringArc');
  arc.style.strokeDashoffset = 100 - n * 25; arc.style.opacity = n ? 1 : 0; arc.classList.toggle('ok', n === 4);
}
const tiny = document.createElement('canvas'), tx = tiny.getContext('2d', { willReadFrequently: true });
function shotChecks(v, lm) {
  if (!lm) return { msg: 'shot.m.noFace', ok: { center: false } };
  let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
  for (const p of lm) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
  // the oval shows the middle of the frame at 4:5; measure against that
  const vw = v.videoWidth, vh = v.videoHeight, ow = Math.min(vw, vh * 0.8), oh = ow / 0.8;
  const fh = (y1 - y0) * vh / oh, dx = ((x0 + x1) / 2 - 0.5) * vw / ow, dy = ((y0 + y1) / 2 - 0.5) * vh / oh;
  const ok = {}; let msg = null;
  // the face mesh runs brow to chin, so it sits a little high and fills ~half of the oval
  ok.center = fh > 0.36 && fh < 0.78 && Math.abs(dx) < 0.13 && dy > -0.18 && dy < 0.12;
  if (!ok.center) msg = fh <= 0.36 ? 'shot.m.closer' : fh >= 0.78 ? 'shot.m.further' : 'shot.m.center';
  // light, from a small copy of the frame
  tiny.width = 90; tiny.height = Math.round(90 * vh / vw); tx.drawImage(v, 0, 0, tiny.width, tiny.height);
  const lum = (p) => { const d = tx.getImageData(Math.max(0, Math.round(p.x * tiny.width) - 2), Math.max(0, Math.round(p.y * tiny.height) - 2), 5, 5).data; let s = 0; for (let k = 0; k < d.length; k += 4) s += 0.3 * d[k] + 0.59 * d[k + 1] + 0.11 * d[k + 2]; return s / (d.length / 4); };
  const mid = (a, b) => ({ x: (lm[a].x * 0.7 + lm[b].x * 0.3), y: (lm[a].y * 0.7 + lm[b].y * 0.3) });
  const la = lum(mid(50, 205)), lb = lum(mid(280, 425));
  const light = lightOf(v, lm, vw, vh, la, lb);
  ok.bright = light.bright; ok.even = light.even;
  const span = lm[454].x - lm[234].x, nose = (lm[1].x - lm[234].x) / span, tilt = Math.abs(lm[33].y - lm[263].y) / Math.abs(span);
  ok.straight = nose > 0.36 && nose < 0.64 && tilt < 0.07;
  if (!msg) msg = !ok.bright ? 'shot.m.bright' : !ok.even ? 'shot.m.even' : !ok.straight ? 'shot.m.straight' : null;
  return { ok, msg };
}
function shotLoop() {
  const v = $('shotVid'); let lastTs = -1, n = 0, res = { ok: {} };
  const step = () => {
    if (!shotCam || !shotState) return;
    shotRaf = requestAnimationFrame(step);
    if (v.readyState < 2 || shotState.count) return;
    if (n++ % 3) return; // ~20 checks a second is plenty
    const now = performance.now(), ts = Math.max(lastTs + 1, Math.round(now)); lastTs = ts;
    res = shotChecks(v, videoEngine.detectForVideo(v, ts).faceLandmarks?.[0]);
    drawChecks(res.ok);
    if (res.msg) { shotState.since = 0; setShotMsg(t(res.msg)); return; }
    setShotMsg(t('shot.m.ready'));
    if (!shotState.since) shotState.since = now;
    else if (now - shotState.since > 600) countdown();
  };
  step();
}
async function countdown() {
  const box = $('shotCount'), v = $('shotVid');
  shotState.count = 1;
  for (const k of [3, 2, 1]) {
    box.textContent = k;
    await new Promise((r) => setTimeout(r, 800));
    if (!shotState) { box.textContent = ''; return; }
    const res = shotChecks(v, videoEngine.detectForVideo(v, Math.round(performance.now()) + 1).faceLandmarks?.[0]);
    if (res.msg) { box.textContent = ''; shotState.count = 0; shotState.since = 0; setShotMsg(t(res.msg)); return; }
  }
  box.textContent = '';
  takeShot();
}
const closeShot = () => { cancelAnimationFrame(shotRaf); shotState = null; $('shotCount').textContent = ''; stopStream(shotCam); shotCam = null; if ($('shotDlg').open) $('shotDlg').close(); };
$('shotCancel').onclick = closeShot;
$('shotDlg').addEventListener('close', closeShot);
async function takeShot() {
  const v = $('shotVid'); if (!v.videoWidth) return;
  if (!prefs.calm) { const f = $('shotFlash'); f.classList.add('on'); requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on'))); }
  try { navigator.vibrate?.(20); } catch {}
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  if (!prefs.calm) await new Promise((r) => setTimeout(r, 220)); // let the flash show
  closeShot();
  if (await useSelfie(wholePhoto(c), c)) $('toneCard').scrollIntoView?.({ behavior: prefs.calm ? 'auto' : 'smooth', block: 'start' });
}
$('shotTake').onclick = takeShot;

// ---------- real products (data/products.json, kept by the makeup artist) ----------
let products = [];
const PCAT = { brow: 'brows', setting: 'powder', 'lip-liner': 'lipliner', 'lip-gloss': 'lipstick' };
fetch('data/products.json').then((r) => r.json()).then((list) => {
  // setting sprays are their own step; setting powders belong to the powder step
  // a product leaving the market is never recommended to buy (makeup artist, 2026-12-21 08:27);
  // if she owns it, her shelf item still wins through withShelf.
  products = list.filter((p) => /^#[0-9a-f]{6}$/i.test(p.hex) && !p.discontinued).map((p) => ({ ...p, cat: p.category === 'setting' && p.format === 'spray' ? 'setting' : PCAT[p.category] || p.category }));
  if (S.look && $('togMain').offsetParent) drawStep();
  if (face && $('lbDetail').offsetParent) drawLooks();
  if (face && $('toneCard').offsetParent) drawTone();
}).catch((e) => console.warn('products', e));
const UT = { cool: 0, neutral: 1, olive: 2, warm: 3 };
const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const luma = (h) => { const [r, g, b] = rgb(h); return 0.3 * r + 0.59 * g + 0.11 * b; };
const cd = (a, b) => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
// a product's short name: its shade, or for a spray (no shade) its line without the generic words
const isCode = (p) => /^[a-z]\d$/i.test(p.shade || ''); // a pan known only by its place: "B3" says nothing without its palette
const palette = (p) => String(p.line || '').replace(/ (Eyeshadow|Pressed Powder) Palette/, '');
const pname = (p) => (isCode(p) ? palette(p) + ' ' + p.shade : p.shade && p.shade !== '—' ? p.shade : String(p.line || '').replace(/Makeup |Prep \+ Prime |Setting (Spray|Mist)|Multitasking Spray|Alcohol[- ]Free|24HR|Micro-Fine/g, '').replace(/\s+/g, ' ').trim());
// setting sprays: natural finish first, the glossy "glass" one last
const FIN = { natural: 0, matte: 1, dewy: 2, shimmer: 3, glossy: 4 };
const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9\u0590-\u05ff]+/g, ' ').trim();
// Is this product on her shelf? Same brand, and the shade name appears in what she saved.
function owned(p) {
  const shade = norm(p.shade).split(' ')[0];
  return shelf.some((o) => (!isCode(p) || norm([o.name, o.shade].join(' ')).includes(norm(palette(p)))) && (!o.cat || !p.cat || o.cat === p.cat) && norm(o.brand) && norm(p.brand).startsWith(norm(o.brand).split(' ')[0]) && shade && norm([o.name, o.shade].join(' ')).includes(shade));
}
// Shades of real products for a step: lipsticks cool -> warm, foundations closest to her skin.
function shadesFor(step) {
  let list = products.filter((p) => fitsStep(p, step));
  if (!list.length) return [];
  if (step.cat === 'setting') return list.sort((a, b) => (FIN[a.finish] ?? 5) - (FIN[b.finish] ?? 5));
  if (step.cat === 'lipliner') {
    const pair = (p) => (step.lip && (p.pairs_with || []).includes(step.lip.id) ? 0 : 1);
    return list.sort((a, b) => pair(a) - pair(b) || dE(a.hex, step.c) - dE(b.hex, step.c)).slice(0, 12);
  }
  if (step.cat === 'bronzer') {
    // sculpting is done with a cream, in a shade clearly deeper than her skin
    return sculptShades(list, step.skin || face?.skin || step.c).slice(0, 10).sort((a, b) => luma(b.hex) - luma(a.hex));
  }
  if (step.cat === 'eyeshadow' || step.cat === 'brows') list = list.sort((a, b) => dE(a.hex, step.c) - dE(b.hex, step.c)).slice(0, 12);
  else if ((step.cat === 'foundation' || step.cat === 'concealer') && face) list = list.sort((a, b) => dE(a.hex, step.c) - dE(b.hex, step.c)).slice(0, 10).sort((a, b) => luma(b.hex) - luma(a.hex));
  else if (step.cat === 'blush' || step.cat === 'powder') list = list.sort((a, b) => dE(a.hex, step.c) - dE(b.hex, step.c));
  else list = list.sort((a, b) => (UT[a.undertone] ?? 1) - (UT[b.undertone] ?? 1) || luma(b.hex) - luma(a.hex));
  return list;
}

// ---------- blush by skin (makeup artist, 2026-12-19 17:27) ----------
// Deeper skin takes richer, more saturated blush, never paler. Warm -> peach/coral, cool -> pink/berry.
const NB = 'nars-powder-blush-', RB = 'rare-beauty-soft-pinch-liquid-blush-';
const BLUSH = {
  light: { warm: [RB + 'virtue', NB + 'orgasm-edge'], neutral: [NB + 'deep-throat', RB + 'encourage'], cool: [NB + 'thrill', RB + 'happy'] },
  medium: { warm: [RB + 'joy', NB + 'torrid'], neutral: [NB + 'orgasm', NB + 'mad-love'], cool: [NB + 'dolce-vita', NB + 'dominant'] },
  tan: { warm: [NB + 'gina', NB + 'orgasm-x'], neutral: [RB + 'intrigue', NB + 'orgasm-rush'], cool: [RB + 'enamored', NB + 'teased'] },
  deep: { warm: [NB + 'exhibit-a', RB + 'charisma'], neutral: [RB + 'grateful'], cool: [RB + 'faith', NB + 'hot-one', RB + 'truth'] }
};
const DEPTHS = ['light', 'medium', 'tan', 'deep'];
function blushFor(look) {
  if (!toneKnown()) return [];
  const d = describeSkin(hexLab(face.skin));
  let depth = d.depth === 'fair' ? 'light' : d.depth;
  // glam goes one step deeper; smoky and red lip keep the cheeks quiet (neutral)
  if (look === 'glam' || look === 'bronze') depth = DEPTHS[Math.min(3, DEPTHS.indexOf(depth) + 1)];
  const ut = ['smoky', 'redlip', 'plum', 'berry', 'graphic'].includes(look) ? 'neutral' : d.undertone === 'olive' ? 'neutral' : d.undertone;
  return BLUSH[depth][ut].map((id) => products.find((p) => p.id === id)).filter(Boolean);
}
// Highlighter: two or three steps lighter than her skin, in the same warm/cool family, never "white
// with shimmer" (makeup artist, 2026-12-19 22:27). Pearl stays off tan and deep skin, where it turns grey.
const CTG = 'charlotte-tilbury-hollywood-glow-glide-face-architect-highlighter-', RBL = 'rare-beauty-positive-light-liquid-luminizer-';
const MMS = 'mac-mineralize-skinfinish-', FKW = 'fenty-beauty-killawatt-freestyle-highlighter-';
const GLOW = {
  fair: { cool: [CTG + 'moonlit-glow', RBL + 'enlighten'], neutral: [MMS + 'lightscapade'], warm: [CTG + 'champagne-glow'] },
  light: { cool: [CTG + 'pillow-talk-glow', RBL + 'enchant'], neutral: [RBL + 'exhilarate', CTG + 'champagne-glow'], warm: [CTG + 'gilded-glow'] },
  medium: { cool: [RBL + 'mesmerize'], neutral: [CTG + 'rose-gold-glow', RBL + 'transcend'], warm: [RBL + 'outshine', MMS + 'soft-and-gentle', CTG + 'gilded-glow'] },
  tan: { cool: [RBL + 'mesmerize'], neutral: [MMS + 'global-glow'], warm: [FKW + 'trophy-wife', RBL + 'flaunt', CTG + 'sunset-glow'] },
  deep: { cool: [RBL + 'reflect'], neutral: [RBL + 'captivate'], warm: [RBL + 'reveal', CTG + 'bronze-glow', CTG + 'sunset-glow'] }
};
function highlighterFor() {
  if (!toneKnown()) return [];
  const d = describeSkin(hexLab(face.skin)), ut = d.undertone === 'olive' ? 'warm' : d.undertone;
  return GLOW[d.depth][ut].map((id) => products.find((p) => p.id === id)).filter(Boolean);
}
// A shade measured in the dark is not a shade: no skin-based picks until she retakes in good light.
const toneKnown = () => !!face?.tone && face.tone.light.bright;
// Liquid and cream blush melt into damp foundation but catch in patches on powder, so they go on
// before the powder, with their own how-to; powder blush stays after it (makeup artist, 2026-12-21 00:27).
const blushFormat = (p) => {
  if (!p) return '';
  if (p.format) return /liquid/.test(p.format) ? 'liquid' : /cream|stick/.test(p.format) ? 'cream' : 'powder';
  const n = [p.line, p.name].filter(Boolean).join(' ');
  return /liquid|fluid|tint/i.test(n) ? 'liquid' : /cream|stick|balm/i.test(n) ? 'cream' : 'powder';
};
function blushByFormat(steps) {
  const bi = steps.findIndex((s) => s.cat === 'blush'), pi = steps.findIndex((s) => s.cat === 'powder');
  if (bi < 0) return steps;
  const f = blushFormat(steps[bi].own || steps[bi].rec);
  if (f !== 'liquid' && f !== 'cream') return steps;
  const out = steps.filter((_, i) => i !== bi), b = { ...steps[bi], k: f === 'liquid' ? 'blushLiquid' : 'blushCream' };
  out.splice(pi < 0 || pi > bi ? bi : pi, 0, b);
  return out;
}
function withBlush(look, steps) {
  const p = blushFor(look)[0], h = highlighterFor()[0], pw = powderFor(), sc = toneKnown() ? sculptShades(products, face.skin)[0] : null;
  return steps.map((s) => (s.cat === 'bronzer' && sc ? { ...s, c: sc.hex, rec: sc } : s.cat === 'blush' && p ? { ...s, c: p.hex, rec: p } : s.cat === 'highlighter' && h ? { ...s, c: h.hex, rec: h } : s.cat === 'powder' ? { ...s, ...pw } : s));
}
// Powder by skin depth (makeup artist, 2026-12-21 08:27 #3): white translucent powder turns grey on
// tan and deep skin and flashes back white in photos, so deeper skin gets a warm tinted powder.
function powderFor() {
  if (!face?.skin) return {};
  const depth = describeSkin(hexLab(face.skin)).depth, deep = depth === 'tan' || depth === 'deep';
  const c = deep ? mix(face.skin, '#c08a5a', 0.3) : depth === 'medium' ? mix(face.skin, '#f3e6dc', 0.5) : '#f3e6dc';
  const rec = products.filter((p) => p.cat === 'powder' && (p.skin_depth || []).includes(depth)).sort((a, b) => dE(a.hex, c) - dE(b.hex, c))[0];
  return { c, ...(rec ? { rec } : {}), ...(deep ? { bk: 'step.powder.b.deep' } : {}) };
}

// ---------- together (live mirror + avatar step by step) ----------
let cam = null, raf = 0, lastLm = null, seen = 0, frames = [], liveSize = 1, stepT0 = performance.now(), base = null, baseKey = '';
const MODES = ['guide', 'preview', 'full'];
const LIGHTS = ['day', 'eve', 'flash'];
function lookSteps() {
  const picks = S.look.picks || {};
  return linerFollowsLip(withShelf(S.look.base || (S.look.base = S.look.steps), shelf).map((s, i) => picks[i] ? { ...s, c: picks[i].hex, own: null, pick: picks[i] } : s));
}
// The lip liner follows the lipstick she uses: the pencil made for that lipstick (pairs_with),
// otherwise a real pencil close to it and never lighter. Her own pencil or her pick always wins.
function linerFollowsLip(steps) {
  const li = steps.findIndex((s) => s.cat === 'lipstick'), lip = steps[li];
  if (!lip) return steps;
  const lipP = lip.pick || lip.rec || products.filter((p) => p.cat === 'lipstick').sort((a, b) => dE(a.hex, lip.c) - dE(b.hex, lip.c))[0];
  return steps.map((s) => {
    // the lipstick step suggests the same real lipstick the liner was matched to
    if (s.cat === 'lipstick') return s.pick || s.own || !lipP ? s : { ...s, rec: lipP };
    if (s.cat !== 'lipliner' || s.pick || s.own) return s.cat === 'lipliner' ? { ...s, lip: lipP } : s;
    const pens = products.filter((p) => p.cat === 'lipliner');
    const paired = lipP && pens.find((p) => (p.pairs_with || []).includes(lipP.id));
    const lipL = hexLab(lip.c)[0];
    const near = pens.filter((p) => hexLab(p.hex)[0] <= lipL + 2 && hexLab(p.hex)[0] >= lipL - 10).sort((a, b) => dE(a.hex, lip.c) - dE(b.hex, lip.c))[0];
    const p = paired || near;
    return p ? { ...s, c: p.hex, rec: p, lip: lipP } : { ...s, lip: lipP };
  });
}
function drawTogether() {
  const on = !!(S.look && face);
  $('togEmpty').classList.toggle('hidden', on);
  $('togMain').classList.toggle('hidden', !on);
  if (!on) { stopAnim(); return; }
  S.look.steps = lookSteps();
  $('modes').innerHTML = MODES.map((m) => `<button class="chip" role="radio" aria-checked="${m === S.mode}" data-m="${m}">${esc(t('mode.' + m))}</button>`).join('');
  $('modeHint').textContent = t('mode.' + S.mode + '.h');
  $('light').innerHTML = LIGHTS.map((l) => `<button aria-pressed="${l === S.light}" data-lt="${l}">${esc(t('light.' + l))}</button>`).join('');
  $('stage').className = 'stage light-' + S.light + (S.mode === 'guide' ? '' : ' compare');
  $('stage').style.setProperty('--cut', S.cut + '%');
  $('cut').value = S.cut;
  $('readBtn').classList.toggle('hidden', !canSpeak);
  drawStep();
}
$('modes').addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) { S.mode = b.dataset.m; drawTogether(); } });
$('light').addEventListener('click', (e) => { const b = e.target.closest('[data-lt]'); if (b) { S.light = b.dataset.lt; drawTogether(); announce(t('light.' + S.light)); } });
$('cut').addEventListener('input', (e) => { S.cut = +e.target.value; $('stage').style.setProperty('--cut', S.cut + '%'); });

// What the mirror shows: makeup steps drawn, and which step's area to mark.
function mirrorPlan() {
  const steps = S.look.steps, n = steps.length, i = S.step;
  // QA-65: at the end the photo mirror shows the whole look (the live camera shows her real face)
  if (S.mode === 'full' || (i >= n && !cam)) return { upto: n, guide: null };
  if (S.mode === 'preview') return { upto: Math.min(n, i + 1), guide: i < n ? steps[i] : null };
  return { upto: 0, guide: i < n ? steps[i] : null };
}
// Photo mirror (no camera): makeup is redrawn only when the step or the zoom changes, the guide animates on top.
// The canvas has the shape of the mirror she sees, so nothing of her face is cropped off it.
function mirrorSize(area) {
  const r = seenMirror(), a = r ? Math.max(0.5, Math.min(1.6, r.w / r.h)) : 0.75;
  return [Math.round(Math.sqrt(area * a) / 2) * 2, Math.round(Math.sqrt(area / a) / 2) * 2];
}
function seenMirror() { const r = $('stage').getBoundingClientRect(); return r.width && r.height ? { w: r.width, h: r.height } : null; }
function paintMirror() {
  if (cam) return; // the live loop draws it
  const c = $('mirror'), cb = $('mirrorBefore'), { upto, guide } = mirrorPlan();
  const st = seenMirror(), dpr = Math.min(3, window.devicePixelRatio || 1);
  const [PW, PH] = mirrorSize(Math.max(576 * 720, Math.min(1.7e6, st ? st.w * st.h * dpr * dpr : 0))); // as sharp as the screen
  if (c.width !== PW || c.height !== PH) { c.width = PW; c.height = PH; cb.width = PW; cb.height = PH; base = null; }
  const img = face.img, view = mirrorView(PW, PH, img.naturalWidth, img.naturalHeight, face.lm, false);
  const key = S.step + '|' + S.mode + '|' + S.look.steps.map((s) => s.c).join() + '|' + [view.k, view.ox, view.oy].map((v) => v.toFixed(3)).join();
  if (key !== baseKey || !base) {
    render(c.getContext('2d'), img, face.lm, S.look.steps, upto, view);
    base = base || document.createElement('canvas');
    base.width = PW; base.height = PH; base.getContext('2d').drawImage(c, 0, 0);
    if (upto) render(cb.getContext('2d'), img, face.lm, [], 0, view);
    mirrorBack(img, view, PW, PH, false);
    drawMap(img, face.lm, false, view, PW, PH);
    baseKey = key;
  }
  const x = c.getContext('2d');
  x.drawImage(base, 0, 0);
  if (guide) drawGuide(x, img, face.lm, guide, view, false, (performance.now() - stepT0) / 1000, prefs.calm, guideEye(guide), guideOpt());
}
const guideOpt = () => ({ browLabels: [t('brow.start'), t('brow.arch'), t('brow.end')], halfLabels: [t('part.soft'), t('part.line')], skin: face?.skin, part: parts() ? S.part : null });
// a step taught in parts (cream sculpt): one kind of stripe at a time, at her pace
const parts = () => lessonParts(S.look?.steps[S.step]);
let anim = 0;
function animate() {
  cancelAnimationFrame(anim);
  if (cam || !S.look || !face || !$('togMain').offsetParent) return;
  paintMirror();
  if ((!prefs.calm && mirrorPlan().guide) || tween.moving) anim = requestAnimationFrame(animate);
}
const stopAnim = () => cancelAnimationFrame(anim);
// no lookbehind here: Safari before 16.4 refuses the whole file over it (QA-262)
const splitHow = (txt) => txt.replace(/([.!?])\s+/g, '$1\n').split('\n').filter(Boolean);
function drawStep(sayIt) {
  const steps = S.look.steps, n = steps.length, i = S.step, done = i >= n;
  stepT0 = performance.now();
  for (const id of ['avatar2', 'avatar3']) paint($(id), steps, done ? n : i + 1);
  $('mirrorLab').textContent = t(cam ? 'tog.mirror' : 'tog.mirrorPhoto');
  const cur = steps[i], eyeStep = !!cur && S.focus && EYE_CATS.has(cur.cat);
  $('eyeBox').innerHTML = eyeStep ? `<div class="chips" role="radiogroup" aria-label="${esc(t('tog.eyeWhich'))}">${[0, 1].map((e) => `<button class="chip" role="radio" aria-checked="${S.eye === e}" data-eye="${e}">${esc(t(e ? 'tog.eyeL' : 'tog.eyeR'))}</button>`).join('')}</div>` : '';
  $('focusBtn').textContent = t(S.focus ? 'tog.focusOff' : 'tog.focusOn');
  $('prog').innerHTML = steps.map((_, j) => `<i class="${j < i ? 'd' : j === i ? 'c' : ''}"></i>`).join('');
  $('prevBtn').disabled = i === 0;
  // QA-37: at the end the two buttons become "start again" and "another look", never greyed out
  $('nextBtn').disabled = false;
  $('againBtn').disabled = false;
  const np = parts(), more = np && S.part < np - 1;
  $('nextBtn').textContent = t(done ? 'tog.otherLook' : more ? (S.part === np - 2 ? 'part.toBlend' : 'part.next') : i === n - 1 ? 'tog.finish' : 'tog.next');
  $('againBtn').textContent = t(done ? 'tog.restart' : 'tog.again');
  $('stage').classList.toggle('paced', !!np);
  $('stage').classList.toggle('compare', S.mode !== 'guide' || (done && !cam));
  if (done) {
    $('step').innerHTML = `<p class="eyebrow">${esc(t('look.' + S.look.id))}</p><h2>${esc(t('tog.done'))}</h2><p>${esc(t(cam ? 'tog.doneCam' : 'tog.doneB'))}</p>`;
    $('fanBox').innerHTML = '';
    if (sayIt) speak(t('tog.done'));
    animate();
    return;
  }
  const s = steps[i], how = splitHow(t(s.bk || 'step.' + s.k + '.b'));
  $('step').classList.toggle('paced', !!np);
  $('step').innerHTML = `<p class="eyebrow">${esc(t('tog.step', { a: i + 1, b: n }))} · ${esc(np ? t(`step.${s.k}.t`) + ' · ' + t('part.of', { a: S.part + 1, b: np }) : t('cat.' + s.cat) + ' · ' + t('common.minutes', { n: s.min }))}</p>
    <h2>${esc(t(np ? `step.${s.k}.h${S.part + 1}` : 'step.' + s.k))}</h2>
    ${np ? '' : motionChip(s)}
    ${np ? partList(s, np) : `<ol class="how${how.length < 2 ? ' one' : ''}">${how.map((h) => `<li>${esc(h)}</li>`).join('')}</ol>`}
    ${has('step.' + s.k + '.why') ? `<p class="why"><b>${esc(t('tog.why'))}</b>${esc(t('step.' + s.k + '.why'))}</p>` : ''}
    ${s.cat === 'setting' ? `<div class="dry"><button class="ghost" id="dryBtn">${esc(t('dry.start'))}</button><span class="dry-ring hidden" id="dryRing" role="timer" aria-live="off"><b id="dryN">30</b></span><span id="dryMsg"></span></div>` : ''}`;
  stopDry();
  if (s.cat === 'setting') { $('dryBtn').onclick = () => { dryEnd = 0; startDry(); }; if (dryEnd > Date.now()) startDry(); }
  drawFan(s, i);
  animate();
  if (sayIt) { announce(t('tog.step', { a: i + 1, b: n }) + ': ' + t('step.' + s.k)); if (prefs.speak) speak(stepSpeech(s)); }
}
// The part she is on, large; all the parts under it, so she can jump back to one.
function partList(s, n) {
  return `<p class="part">${esc(t(`step.${s.k}.p${S.part + 1}`))}</p>
    <ol class="parts">${Array.from({ length: n }, (_, j) => `<li><button data-part="${j}" class="${j < S.part ? 'd' : ''}"${j === S.part ? ' aria-current="step"' : ''}>${esc(t(`step.${s.k}.n${j + 1}`))}</button></li>`).join('')}</ol>`;
}
function setPart(j) {
  hush(); // the voice of the part she left must not talk over this one
  const back = document.activeElement?.dataset?.part != null;
  S.part = j; drawStep(); stepTop();
  if (back) $('step').querySelector('[aria-current]')?.focus({ preventScroll: true });
  const s = S.look.steps[S.step], txt = t('part.of', { a: j + 1, b: parts() }) + '. ' + t(`step.${s.k}.p${j + 1}`);
  announce(txt); if (prefs.speak) speak(txt);
}
$('step').addEventListener('click', (e) => { const b = e.target.closest('[data-part]'); if (b) setPart(+b.dataset.part); });
// Setting spray: 30 seconds hands off, counted down in a ring.
// The end time is kept, so choosing another spray does not start the count again (QA-224).
let dryT = 0, dryEnd = 0;
const stopDry = () => clearInterval(dryT);
function startDry() {
  stopDry();
  const ring = $('dryRing'), n = $('dryN'), msg = $('dryMsg'), resumed = dryEnd > 0, end = dryEnd = dryEnd || Date.now() + 30000;
  ring.classList.remove('hidden'); $('dryBtn').classList.add('hidden');
  msg.textContent = t('dry.wait'); if (!resumed) announce(t('dry.wait'));
  const tick = () => {
    if (!ring.isConnected) return stopDry();
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    n.textContent = left; ring.style.setProperty('--p', (1 - left / 30) * 100 + '%');
    if (!left) { stopDry(); ring.classList.add('ok'); msg.textContent = t('dry.done'); announce(t('dry.done')); if (prefs.speak) speak(t('dry.done')); }
  };
  tick(); dryT = setInterval(tick, 250);
}
const has = (key) => !!(L.s[key] ?? langs.he.s[key]);
const stepSpeech = (s) => lessonParts(s) ? [t('step.' + s.k), t(`step.${s.k}.p${S.part + 1}`)].join('. ') : [t('step.' + s.k), t(s.bk || 'step.' + s.k + '.b'), has('step.' + s.k + '.why') ? t('step.' + s.k + '.why') : ''].filter(Boolean).join('. ');
// A small animated icon of the hand movement: a dot travelling along the stroke, or taps.
const MOTION_SVG = {
  tap: { taps: [[13, 18], [24, 12], [35, 18]] }, dot: { taps: [[24, 16]] }, press: { taps: [[17, 16], [31, 16]], press: true },
  strokes: { d: 'M10 23 L16 14 M21 23 L27 13 M32 22 L38 12' },
  // a brow from its start (left) to the tail: line under the tail, hairs outward from the middle, the start straight up last
  browHairs: { d: 'M34 20 L44 18 M22 21 L28 13 M28 20 L34 13 M10 24 L10 16 M15 23 L15 15' }, sweep: { d: 'M10 19 Q24 7 38 19', alt: true },
  stripeTap: { d: 'M8 10 L22 24 M30 24 L42 9' }, stripeBuff: { d: 'M8 25 L24 14 M22 24 L42 8' },
  vShape: { d: 'M40 7 L15 16 L40 25' }, line: { d: 'M7 20 Q24 11 41 18' }, wing: { d: 'M6 21 Q22 12 36 18 L44 9' },
  comb: { d: 'M14 27 L17 7 M24 27 L24 6 M34 27 L31 7' }, up: { d: 'M12 25 Q24 20 40 7' },
  inward: { d: 'M5 18 L19 16 M43 18 L29 16' }, mist: { d: 'M12 5 L36 27 M36 5 L12 27 M8 6 L40 6 M24 6 L24 28' }, outward: { d: 'M24 16 L7 19 M24 16 L41 19' }
};
function motionChip(s) {
  const id = MOTION[s.k], m = MOTION_SVG[id];
  if (!m) return '';
  const calm = prefs.calm || matchMedia('(prefers-reduced-motion: reduce)').matches;
  let body;
  if (m.taps) {
    body = m.taps.map(([x, y], j) => `<circle cx="${x}" cy="${y}" r="${m.press ? 5 : 4}" fill="currentColor" opacity="${calm ? 0.9 : 0.25}">${calm ? '' : `<animate attributeName="opacity" values=".25;1;.25" dur="1.5s" begin="${(j * 0.5).toFixed(1)}s" repeatCount="indefinite"/><animate attributeName="r" values="${m.press ? '5;3.5;5' : '3;5;3'}" dur="1.5s" begin="${(j * 0.5).toFixed(1)}s" repeatCount="indefinite"/>`}</circle>`).join('');
  } else {
    const end = m.d.match(/-?[\d.]+/g).slice(-2);
    body = `<path d="${m.d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="2 4" opacity=".55"/>`
      + (calm ? `<circle r="4" fill="currentColor" cx="${end[0]}" cy="${end[1]}"/>` : `<circle r="4" fill="currentColor"><animateMotion dur="1.8s" repeatCount="indefinite" path="${m.d}"${m.alt ? ' keyPoints="0;1;0" keyTimes="0;.5;1" calcMode="linear"' : ''}/></circle>`);
  }
  return `<p class="motion"><svg viewBox="0 0 48 32" aria-hidden="true">${body}</svg><span>${esc(t('tog.motion'))} <b>${esc(t('motion.' + id))}</b></span></p>`;
}
function prodCard(s) {
  const dot = (c) => `<span class="dot" style="background:${esc(c)}"></span>`;
  if (s.pick) {
    const p = s.pick;
    return `<div class="prod">${dot(p.hex)}<div><b>${esc(p.brand)} · ${esc(pname(p))}</b><small>${esc(p.line)} · ${esc(t('finish.' + p.finish))}${p.wear_hours ? ' · ' + esc(t('tog.hours', { n: p.wear_hours })) : ''}${owned(p) ? ' · ' + esc(t('fan.ownYes')) : ''}</small>
      ${/^https:\/\//.test(p.source_url || '') ? `<a href="${esc(p.source_url)}" target="_blank" rel="noopener">${esc(t('shelf.src'))}</a>` : ''}</div></div>`;
  }
  if (s.rec && (s.cat === 'lipliner' || s.cat === 'lipstick')) {
    const p = s.rec, paired = s.lip && (p.pairs_with || []).includes(s.lip.id);
    // "made for" only within the same brand; across brands the database says "goes with"
    const why = s.cat === 'lipstick' ? esc(t('fan.suggestT')) : paired ? esc(t(p.brand === s.lip.brand ? 'tog.madeFor' : 'tog.pairs', { p: '\u0000' })).replace('\u0000', `<bdi>${esc(s.lip.brand + ' ' + s.lip.shade)}</bdi>`) : esc(t('tog.near'));
    return `<div class="prod">${dot(p.hex)}<div><b><bdi>${esc(p.brand)} · ${esc(p.shade)}</bdi></b><small>${why}</small></div></div>`;
  }
  if (s.cat === 'setting' && !s.own) {
    // no spray of hers: suggest the classic all-skin event spray from the database
    const p = shadesFor(s)[0];
    if (p) return `<div class="prod">${dot(p.hex)}<div><b><bdi>${esc(p.brand)} · ${esc(pname(p))}</bdi></b><small>${esc(t('fan.suggestSpray'))}${p.wear_hours ? ' · ' + esc(t('tog.hours', { n: p.wear_hours })) : ''}</small></div></div>`;
  }
  if (s.own) return `<div class="prod">${dot(/^#[0-9a-f]{6}$/i.test(s.own.color) ? s.own.color : s.c)}<div><b>${esc([s.own.brand, s.own.name, s.own.shade].filter(Boolean).join(' '))}</b><small>${esc(t('fan.fromShelf'))}</small></div></div>`;
  return `<div class="prod">${dot(s.c)}<div><b>${esc(t('fan.suggestT'))}</b><small>${esc(t('tog.suggest', { c: t('cat.' + s.cat) }))}</small></div></div>`;
}
function drawFan(s, i) {
  const list = shadesFor(s), sel = s.pick?.id;
  const spray = s.cat === 'setting', title = t(spray ? 'fan.titleSpray' : 'fan.title');
  $('fanBox').innerHTML = (list.length ? `<div class="fanhead"><h3>${esc(title)}</h3><small>${esc(t(s.cat === 'foundation' || s.cat === 'concealer' ? 'fan.nearSkin' : spray ? 'fan.countSpray' : 'fan.count', { n: list.length }))}</small></div>
    <div class="fan" role="group" aria-label="${esc(title)}">${list.map((p) => `<button aria-pressed="${p.id === sel}" data-pid="${esc(p.id)}" aria-label="${esc(p.brand + ' ' + pname(p))}">
      <span class="dot" style="background:${esc(p.hex)}">${owned(p) ? `<span class="own">${esc(t('fan.own'))}</span>` : ''}</span><span class="n" aria-hidden="true"><bdi>${esc(pname(p))}</bdi></span></button>`).join('')}</div>` : '') + prodCard(s);
}
$('fanBox').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pid]'); if (!b) return;
  const p = products.find((x) => x.id === b.dataset.pid); if (!p) return;
  const picks = S.look.picks || (S.look.picks = {});
  if (picks[S.step]?.id === p.id) delete picks[S.step]; else picks[S.step] = p;
  S.look.steps = lookSteps();
  const left = $('fanBox').querySelector('.fan')?.scrollLeft;
  drawStep();
  const f = $('fanBox').querySelector('.fan'); if (f) f.scrollLeft = left;
  $('fanBox').querySelector(`[data-pid="${CSS.escape(p.id)}"]`)?.focus();
  announce(picks[S.step] ? p.brand + ' ' + pname(p) : t('fan.cleared'));
});
// A new step starts from its top: the mirror and the title, not wherever she had scrolled to (QA-220).
// The previous step's voice stops with it (QA-223).
function goTo(i, fromEnd) {
  S.step = Math.max(0, Math.min(S.look.steps.length, i)); S.part = fromEnd ? Math.max(0, parts() - 1) : 0;
  hush(); dryEnd = 0;
  drawStep(true);
  stepTop();
}
function stepTop() {
  document.querySelector('#togMain .panel').scrollTop = 0;
  if (scrollY) window.scrollTo({ top: 0, behavior: prefs.calm ? 'auto' : 'smooth' });
}
// in a step with parts, next and back move one part before they move one step
function go(d) { const n = parts(), j = S.part + d; if (n && j >= 0 && j < n) setPart(j); else goTo(S.step + d, d < 0); }
$('nextBtn').onclick = () => { if (S.step >= S.look.steps.length) { location.hash = 'looks'; return; } go(1); };
$('prevBtn').onclick = () => go(-1);
$('againBtn').onclick = () => { if (S.step >= S.look.steps.length) { goTo(0); return; } stepT0 = performance.now(); animate(); announce(t('tog.again')); };
$('readBtn').onclick = () => { const s = S.look.steps[S.step]; speak(s ? stepSpeech(s) : t('tog.done')); };
addEventListener('keydown', (e) => {
  if (!$('togMain').offsetParent || /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName)) return;
  const fwd = L.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight', back = L.dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
  if (e.key === fwd) go(1); else if (e.key === back) go(-1);
});

function camError(key) { const n = $('camNote'); n.textContent = t(key); n.classList.remove('hidden'); }
let camTry = 0; // each press of the button, and each stop, makes the attempts before it stale
function resetCamBtn() { const b = $('camStart'); b.disabled = false; b.textContent = t('tog.camera'); b.classList.remove('hidden'); }
async function startCam() {
  $('camNote').classList.add('hidden');
  const mine = ++camTry, btn = $('camStart'); btn.disabled = true; btn.innerHTML = `<span class="spin" aria-hidden="true"></span> ${esc(t('cam.loading'))}`;
  let st = null, engineStep = false;
  try {
    st = await openCam();
    if (mine === camTry) {
      cam = st;
      const v = $('cam'); v.srcObject = st; await v.play();
      engineStep = true;
      if (!videoEngine) videoEngine = await makeEngine('VIDEO');
    }
  } catch (e) {
    stopStream(st);
    if (mine !== camTry) return; // she already left or tried again (QA-110)
    console.error(e); cam = null; resetCamBtn(); base = null;
    // QA-271: the camera opened and only the engine is missing: that is the network, not the camera
    camError(e.key || (engineStep ? 'cam.engine' : 'cam.fail'));
    animate();
    return;
  }
  // left the page or the app while it was loading, so this stream is not the mirror any more (QA-110, QA-111)
  if (mine !== camTry || cam !== st) { stopStream(st); return; }
  if (!$('togMain').offsetParent) { stopCam(); return; }
  // QA-113: the camera was unplugged or taken by another app: say so, and offer to start it again
  st.getVideoTracks()[0]?.addEventListener('ended', () => { if (cam !== st) return; stopCam(); camError('cam.ended'); if (S.look && face) drawStep(); });
  btn.classList.add('hidden'); btn.disabled = false;
  $('camBtn').textContent = t('tog.cameraOn'); $('camBtn').classList.remove('hidden');
  $('mirrorLab').textContent = t('tog.mirror');
  announce(t('tog.mirror'));
  if (S.step >= S.look.steps.length) drawStep(); // QA-92: the end screen switches from before/after to her live face
  lastLm = null; seen = 0; frames = []; tween.cur = null;
  stopAnim();
  const v = $('cam'), c = $('mirror'), x = c.getContext('2d'), cb = $('mirrorBefore'), xb = cb.getContext('2d');
  let lastTs = -1;
  const loop = () => {
    if (!cam) return;
    raf = requestAnimationFrame(loop);
    if (v.readyState < 2) return;
    const t0 = performance.now(), ts = Math.max(lastTs + 1, Math.round(t0)); lastTs = ts;
    const lm = videoEngine.detectForVideo(v, ts).faceLandmarks?.[0];
    if (lm) {
      seen = t0;
      // light smoothing so the makeup does not shake
      lastLm = lastLm ? lm.map((p, j) => ({ x: lastLm[j].x * 0.35 + p.x * 0.65, y: lastLm[j].y * 0.35 + p.y * 0.65, z: p.z })) : lm;
    } else if (t0 - seen > 350) lastLm = null; // by time, not frames: a slow phone left makeup hanging in the air (QA-191)
    const [W, H] = mirrorSize(480 * 640 * liveSize ** 2);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; cb.width = W; cb.height = H; }
    const view = mirrorView(W, H, v.videoWidth, v.videoHeight, lastLm, true);
    const { upto, guide } = mirrorPlan();
    render(x, v, lastLm, S.look.steps, upto, view, true);
    if (upto) render(xb, v, lastLm, [], 0, view, true);
    mirrorBack(v, view, W, H, true);
    if (guide) drawGuide(x, v, lastLm, guide, view, true, (t0 - stepT0) / 1000, prefs.calm, guideEye(guide), guideOpt());
    drawMap(v, lastLm, true, view, W, H);
    $('faceLost').classList.toggle('hidden', !!lastLm);
    // slower phones: draw a smaller mirror
    frames.push(performance.now() - t0);
    if (frames.length === 40) { const avgMs = frames.reduce((a, b) => a + b) / 40; frames = []; if (avgMs > 45 && liveSize > 0.7) liveSize = Math.round(liveSize * 10 - 2) / 10; else if (avgMs < 22 && liveSize < 1) liveSize = Math.round(liveSize * 10 + 2) / 10; }
  };
  loop();
}
// ---------- framing: the whole face, or close in on the area of the current step ----------
// Whole face = large and centred like a makeup mirror. Focus = the step's area (one eye at a time),
// up to ×2.3 for eyes, ×2 for lips, ×1.5 for cheeks. Moves only past a 4% dead zone, in a 900ms eased glide.
const guideEye = (step) => (S.focus && EYE_CATS.has(step.cat) ? S.eye : null);
const tween = { cur: null, from: null, to: null, t0: 0, moving: false, faceK: 1 };
const ease = (x) => 1 - (1 - x) ** 3;
function targetView(W, H, sw, sh, lm, mirror) {
  const cover = Math.max(W / sw, H / sh);
  if (!lm) return { k: cover, cx: sw / 2, cy: sh / 2, faceK: cover, faceW: sw * 0.4 };
  let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
  for (const p of lm) { const x = mirror ? 1 - p.x : p.x; if (x < x0) x0 = x; if (x > x1) x1 = x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
  let faceK, cx, cy;
  {
    // The whole face, hairline to chin and ear to ear, inside the part of the mirror she really sees:
    // above the panel, and beside the avatar window when there is room for that.
    const a = clearArea(W, H), fh = (y1 - y0) * sh, top = y0 * sh - fh * 0.2, bot = y1 * sh + fh * 0.05, fw = (x1 - x0) * sw * 1.08;
    const all = Math.min((a.x1 - a.x0) / fw, (a.y1 - a.y0) / (bot - top)), beside = Math.min((a.free1 - a.free0) / fw, (a.y1 - a.y0) / (bot - top));
    const use = beside >= all * 0.8 && beside >= Math.min(all, cover) ? { k: beside, x0: a.free0, x1: a.free1 } : { k: all, x0: a.x0, x1: a.x1 };
    // too close to the camera: show the full frame with side margins rather than cut off her forehead or chin
    faceK = Math.min(cover * 3, Math.max(Math.min(cover, Math.max(use.k, Math.min(W / sw, H / sh))), use.k));
    cx = (x0 + x1) / 2 * sw + (W / 2 - (use.x0 + use.x1) / 2) / faceK; cy = (top + bot) / 2 + (H / 2 - (a.y0 + a.y1) / 2) / faceK;
  }
  const v = { k: faceK, cx, cy, faceK, faceW: (x1 - x0) * sw };
  const step = mirrorPlan().guide, z = maxZoom(step);
  if (!S.focus || !step || z <= 1) return v;
  const box = focusBox(lm, step, sw, sh, mirror, S.eye);
  if (!box) return v;
  // Fit the area into the part of the mirror she actually sees: on phones the canvas is cropped
  // (object-fit) and the avatar window covers a corner, so centre it in what is left (QA-47).
  let bw = box.x1 - box.x0, bh = box.y1 - box.y0;
  const fitK = (q) => Math.min((q.x1 - q.x0) / bw, (q.y1 - q.y0) / bh);
  let a = safeArea(W, H, bw, bh);
  // On small phones (iPhone SE) the mirror is short, and no free rectangle between the label, the face
  // map, the light bar and the avatar window holds the padded area, so lips lost the zoom (QA-55).
  // Then keep less of the padding clear (focusBox pads 35% a side, half of it may run under a layer),
  // and if that still does not zoom at all, only the area itself.
  const want = faceK * Math.min(z, 1.3), m = box.faceW * 0.06, bw0 = bw, bh0 = bh;
  for (const pad of [1.35, 1]) {
    if (fitK(a) >= want) break;
    if (pad === 1 && fitK(a) > faceK * 1.15) break;
    bw = (bw0 - 2 * m) / 1.7 * pad + 2 * m; bh = (bh0 - 2 * m) / 1.7 * pad + 2 * m;
    a = safeArea(W, H, bw, bh);
  }
  let k = fitK(a);
  k = Math.max(faceK, Math.min(faceK * z, k));
  if (mirror) k = Math.min(k, Math.max(faceK, 1 / 0.6)); // at least 0.6 camera px per mirror px
  const sx = (a.x0 + a.x1) / 2, sy = (a.y0 + a.y1) / 2;
  return { ...v, k, cx: (box.x0 + box.x1) / 2 + (W / 2 - sx) / k, cy: (box.y0 + box.y1) / 2 + (H / 2 - sy) / k };
}
// The mirror above the panel (canvas px), and the columns left free by the avatar window (free0..free1).
function clearArea(W, H) {
  const st = $('stage').getBoundingClientRect();
  if (!st.width || !st.height) return { x0: 0, x1: W, y0: 0, y1: H, free0: 0, free1: W };
  const f = W / st.width, pn = document.querySelector('#togMain .panel').getBoundingClientRect(), pip = document.querySelector('#togMain .pip');
  // the panel may scroll over the mirror; only its resting overlap counts
  const over = pn.top < st.bottom && pn.left < st.right && pn.right > st.left && pn.top > st.top + st.height * 0.6 ? st.bottom - pn.top : 0;
  const a = { x0: 0, x1: W, y0: 0, y1: H - over * f, free0: 0, free1: W };
  const cb = $('camStart'); // the camera button stands in the top row: only her hair may go under it
  if (cb.offsetParent) { const q = cb.getBoundingClientRect(); if (q.top < st.top + st.height * 0.3) a.y0 = (q.bottom - st.top) * 0.65 * f; }
  if (pip.offsetParent) { const p = pip.getBoundingClientRect(); if (p.left - st.left > st.right - p.right) a.free1 = (p.left - st.left - 6) * f; else a.free0 = (p.right - st.left + 6) * f; }
  return a;
}
// The visible part of the mirror canvas (canvas px), clear of what sits on top of it: the label and the
// face map at the top (QA-51), the light bar, and the avatar window when it is on the mirror (QA-47).
// Tries the free rectangles between those layers and keeps the one where an area of bw x bh shows largest.
function safeArea(W, H, bw, bh) {
  const c = $('mirror'), r = c.getBoundingClientRect();
  if (!r.width || !r.height) return { x0: 0, y0: 0, x1: W, y1: H };
  const fit = getComputedStyle(c).objectFit, f = fit === 'contain' ? Math.min(r.width / W, r.height / H) : Math.max(r.width / W, r.height / H);
  const toX = (px) => W / 2 + (px - r.left - r.width / 2) / f, toY = (py) => H / 2 + (py - r.top - r.height / 2) / f;
  const vis = { x0: Math.max(0, toX(r.left)), y0: Math.max(0, toY(r.top)), x1: Math.min(W, toX(r.right)), y1: Math.min(H, toY(r.bottom)) };
  const m = 8 / f, obs = [];
  const add = (q) => { if (q && q.width && q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top) obs.push({ x0: toX(q.left) - m, y0: toY(q.top) - m, x1: toX(q.right) + m, y1: toY(q.bottom) + m }); };
  const vis_ = (el) => el && el.offsetParent ? el.getBoundingClientRect() : null;
  add(vis_($('mirrorLab'))); add(vis_($('light'))); add(vis_(document.querySelector('#togMain .pip')));
  // The face map appears as soon as the mirror zooms, so keep its place free even before it shows.
  const fm = $('fmap');
  if (fm.offsetParent) add(fm.getBoundingClientRect());
  else if (c.offsetParent) {
    const cs = getComputedStyle(fm), st = c.parentElement.getBoundingClientRect(), rtl = getComputedStyle(fm).direction === 'rtl';
    const w = parseFloat(cs.width) || 84, h = parseFloat(cs.height) || 105, e = 14, top = st.top + e;
    const left = rtl ? st.left + e : st.right - e - w;
    add({ left, right: left + w, top, bottom: top + h, width: w });
  }
  if (!obs.length) return vis;
  const xs0 = [vis.x0, ...obs.map((o) => o.x1)], xs1 = [vis.x1, ...obs.map((o) => o.x0)];
  const ys0 = [vis.y0, ...obs.map((o) => o.y1)], ys1 = [vis.y1, ...obs.map((o) => o.y0)];
  const hit = (q) => obs.some((o) => o.x0 < q.x1 && o.x1 > q.x0 && o.y0 < q.y1 && o.y1 > q.y0);
  let best = null, bs = 0;
  for (const x0 of xs0) for (const x1 of xs1) for (const y0 of ys0) for (const y1 of ys1) {
    const q = { x0: Math.max(vis.x0, x0), x1: Math.min(vis.x1, x1), y0: Math.max(vis.y0, y0), y1: Math.min(vis.y1, y1) };
    if (q.x1 <= q.x0 || q.y1 <= q.y0 || hit(q)) continue;
    const sc = Math.min((q.x1 - q.x0) / bw, (q.y1 - q.y0) / bh) + (q.x1 - q.x0) * (q.y1 - q.y0) / (W * H) * 1e-3;
    if (sc > bs) { bs = sc; best = q; }
  }
  return best || vis;
}
function mirrorView(W, H, sw, sh, lm, mirror) {
  // the canvas changed size (slower phone, turned phone): keep the same picture, in the new pixels
  if (tween.W && tween.W !== W) for (const v of new Set([tween.cur, tween.from, tween.to])) if (v) v.k *= W / tween.W;
  tween.W = W;
  const to = targetView(W, H, sw, sh, lm, mirror), now = performance.now();
  tween.faceK = to.faceK;
  if (!tween.cur || prefs.calm) { tween.cur = tween.to = tween.from = to; tween.moving = false; }
  else {
    const d = tween.to, dead = to.faceW * 0.04;
    if (Math.hypot(to.cx - d.cx, to.cy - d.cy) > dead || Math.abs(to.k / d.k - 1) > 0.04) {
      if (!tween.moving) { tween.from = tween.cur; tween.t0 = now; }
      tween.to = to; tween.moving = true;
    }
    if (tween.moving) {
      const e = ease(Math.min(1, (now - tween.t0) / 900)), f = tween.from, g = tween.to;
      tween.cur = { k: f.k + (g.k - f.k) * e, cx: f.cx + (g.cx - f.cx) * e, cy: f.cy + (g.cy - f.cy) * e };
      if (e >= 1) tween.moving = false;
    }
  }
  const { k, cx, cy } = tween.cur;
  // smaller than the mirror on one side: keep the picture whole and inside; otherwise never show past its edge
  const place = (size, v) => (size <= 0 ? Math.min(0, Math.max(size, v)) : Math.max(0, Math.min(size, v)));
  return { k, ox: place(W - sw * k, W / 2 - cx * k), oy: place(H - sh * k, H / 2 - cy * k) };
}
// When she sits very close, the whole frame is narrower than the mirror: a soft blur of the same picture
// fills the sides, never black bars.
function mirrorBack(src, view, W, H, mirror) {
  const c = $('mirrorBg'), sw = src.videoWidth || src.naturalWidth, sh = src.videoHeight || src.naturalHeight, gap = sw * view.k < W - 1 || sh * view.k < H - 1;
  c.classList.toggle('hidden', !gap); if (!gap) return;
  const x = c.getContext('2d'); x.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? c.width : 0, 0); x.drawImage(src, 0, 0, c.width, c.height);
}
// Small map of the whole face in the corner, with the part the mirror shows. Tap = whole face.
function drawMap(src, lm, mirror, view, W, H) {
  const m = $('fmap'), zoomed = !!lm && view.k > tween.faceK * 1.12;
  m.classList.toggle('hidden', !zoomed);
  const z = (view.k / tween.faceK).toFixed(1);
  $('mirrorLab').textContent = t(cam ? 'tog.mirror' : 'tog.mirrorPhoto') + (zoomed ? ' · ' + t('tog.zoom', { z }) : '');
  if (!zoomed) return;
  const sw = src.videoWidth || src.naturalWidth, sh = src.videoHeight || src.naturalHeight;
  let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
  for (const p of lm) { const x = mirror ? 1 - p.x : p.x; if (x < x0) x0 = x; if (x > x1) x1 = x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
  const ch = (y1 - y0) * sh * 1.3, cw = ch * 0.8, cx = (x0 + x1) / 2 * sw - cw / 2, cy = (y0 + y1) / 2 * sh - ch / 2;
  const c = $('fmapC'); c.width = 168; c.height = 210;
  const x = c.getContext('2d'), s = c.width / cw;
  x.save(); x.setTransform(s, 0, 0, s, -cx * s, -cy * s);
  if (mirror) { x.translate(sw, 0); x.scale(-1, 1); }
  x.drawImage(src, 0, 0, sw, sh); x.restore();
  // what the mirror shows, in map pixels
  const rx = (-view.ox / view.k - cx) * s, ry = (-view.oy / view.k - cy) * s, rw = W / view.k * s, rh = H / view.k * s;
  x.fillStyle = 'rgba(15,11,13,.45)'; x.beginPath(); x.rect(0, 0, c.width, c.height); x.rect(rx + rw, ry, -rw, rh); x.fill('evenodd');
  x.strokeStyle = '#fff'; x.lineWidth = 3; x.strokeRect(rx, ry, rw, rh);
}
const setFocus = (on) => { S.focus = on; base = null; drawStep(); };
$('fmap').onclick = () => setFocus(false);
$('focusBtn').onclick = () => setFocus(!S.focus);
$('eyeBox').addEventListener('click', (e) => { const b = e.target.closest('[data-eye]'); if (b) { S.eye = +b.dataset.eye; base = null; drawStep(); } });
$('camStart').onclick = startCam;
$('camBtn').onclick = () => { stopCam(); base = null; drawStep(); };
function stopCam() {
  cancelAnimationFrame(raf);
  camTry++; resetCamBtn(); $('camNote').classList.add('hidden');
  if (!cam) return;
  stopStream(cam); cam = null;
  $('camBtn').classList.add('hidden');
  $('faceLost').classList.add('hidden');
  base = null;
}
addEventListener('pagehide', stopCam);
// QA-20: the GPU context was closed under us. The live mirror recovers on its next frame; still pictures need a repaint.
addEventListener('makeup-lost', () => {
  if (!face) return;
  if ($('avatar').offsetParent && !$('faceBox').classList.contains('busy')) paint($('avatar'), [], 0);
  S.looks.forEach((l, i) => { if ($('lk' + i)) { paint($('lk' + i), l.steps, l.steps.length, face, 560); paint($('lkb' + i), [], 0, face, 560); } });
  if (S.look && $('togMain').offsetParent) {
    for (const id of ['avatar2', 'avatar3']) paint($(id), S.look.steps, Math.min(S.look.steps.length, S.step + 1));
    base = null; animate();
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && cam) { stopCam(); if (S.look && face) drawStep(); } });

// ---------- shelf ----------
function drawShelf() {
  $('shelfList').innerHTML = shelf.length ? shelf.map((p, i) => `<div class="card item"><span class="sw" style="background:${/^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#ccc'}"></span>
    <div><b>${esc([p.brand, p.name].filter(Boolean).join(' ') || t('cat.' + p.cat))}</b><small>${esc(t('cat.' + p.cat))}${p.shade ? ' · ' + esc(p.shade) : ''}</small></div>
    <button class="ghost" data-del="${i}" aria-label="${esc(t('common.delete') + ' ' + (p.name || ''))}">${esc(t('common.delete'))}</button></div>`).join('')
    : `<p class="note">${esc(t('shelf.empty'))}</p>`;
}
$('shelfList').addEventListener('click', (e) => { const b = e.target.closest('[data-del]'); if (b) { shelf.splice(+b.dataset.del, 1); store.set('shelf', shelf); drawShelf(); } });

function openProd(p = {}, conf = '', sources = []) {
  $('fCat').innerHTML = CATS.map((c) => `<option value="${c}">${esc(t('cat.' + c))}</option>`).join('');
  $('fCat').value = CATS.includes(p.cat) ? p.cat : 'lipstick';
  $('fCode').value = '';
  $('fBrand').value = p.brand || ''; $('fName').value = p.name || ''; $('fShade').value = p.shade || '';
  // QA-70: a scanned product has no colour. Show a sensible one for its kind, but save none until she picks one.
  const has = /^#[0-9a-f]{6}$/i.test(p.color || '');
  $('fColor').dataset.set = has ? '1' : '';
  $('fColor').value = has ? p.color : catColor($('fCat').value);
  $('dlgTitle').textContent = t(conf ? 'shelf.found' : 'shelf.manual');
  $('dlgConf').textContent = conf ? t('shelf.confidence', { c: t('conf.' + conf) }) : '';
  const src = $('fSrc'); src.textContent = '';
  sources.filter((s) => /^https:\/\//.test(s.url || '')).slice(0, 3).forEach((s) => { const a = document.createElement('a'); a.href = s.url; a.textContent = s.title || s.url; a.target = '_blank'; a.rel = 'noopener'; src.append(a, document.createElement('br')); });
  $('prodDlg').showModal();
}
// A colour that is believable for the kind of product, shown in the picker until she chooses her own.
const catColor = (c) => ({ mascara: '#1a1414', eyeliner: '#1a1414', brows: '#5a4032', foundation: face?.skin, concealer: face?.skin, powder: '#f3e6dc', setting: '#eef2f5', blush: '#e07b7b', highlighter: '#fff1d6', bronzer: '#a8714f' })[c] || '#c46a6a';
$('fColor').addEventListener('input', () => { $('fColor').dataset.set = '1'; });
$('fCat').addEventListener('change', () => { if (!$('fColor').dataset.set) $('fColor').value = catColor($('fCat').value); });
$('manualBtn').onclick = () => openProd();
$('dlgCancel').onclick = () => $('prodDlg').close();
$('prodForm').addEventListener('submit', (e) => {
  e.preventDefault();
  shelf.push({ cat: $('fCat').value, brand: $('fBrand').value.trim(), name: $('fName').value.trim(), shade: $('fShade').value.trim(), color: $('fColor').dataset.set ? $('fColor').value : '', code: $('fCode').value.replace(/\D/g, ''), added: Date.now() });
  store.set('shelf', shelf);
  $('prodDlg').close(); announce(t('shelf.added')); drawShelf();
});

// Product lookup by barcode in Open Beauty Facts, an open product database.
const OBF_CAT = [[/lip-?liner|lip-pencil/, 'lipliner'], [/lipstick|lip-gloss|lip-colou?r|lips/, 'lipstick'], [/mascara/, 'mascara'], [/foundation|bb-cream|cc-cream/, 'foundation'],
  [/bronz|contour/, 'bronzer'], [/concealer/, 'concealer'], [/eyeliner|eye-liner|kohl/, 'eyeliner'], [/eye-?shadow/, 'eyeshadow'], [/blush/, 'blush'], [/highlight/, 'highlighter'],
  [/powder/, 'powder'], [/brow/, 'brows']];
async function lookupCode(code) {
  const r = await fetch(`https://world.openbeautyfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,product_name_he,brands,categories_tags,url`);
  if (!r.ok) return null;
  const j = await r.json();
  if (j.status !== 1 || !j.product) return null;
  const pr = j.product, tags = (pr.categories_tags || []).join(' ');
  return { brand: (pr.brands || '').split(',')[0].trim(), name: pr.product_name_he || pr.product_name || '', cat: (OBF_CAT.find(([re]) => re.test(tags)) || [])[1],
    url: `https://world.openbeautyfacts.org/product/${encodeURIComponent(code)}` };
}
$('fLookup').onclick = async () => {
  const code = $('fCode').value.replace(/\D/g, ''), st = $('fSrc');
  if (code.length < 8) { st.textContent = t('shelf.codeShort'); $('fCode').focus(); return; }
  st.innerHTML = `<span class="spin" aria-hidden="true"></span> ${esc(t('shelf.scanning'))}`;
  try {
    const p = await lookupCode(code);
    if (!p) { st.textContent = t('shelf.lookupNone'); return; }
    if (p.brand) $('fBrand').value = p.brand;
    if (p.name) $('fName').value = p.name;
    if (p.cat) { $('fCat').value = p.cat; if (!$('fColor').dataset.set) $('fColor').value = catColor(p.cat); }
    st.textContent = t('shelf.lookupOk') + ' ';
    const a = document.createElement('a'); a.href = p.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = t('shelf.src'); st.append(a);
  } catch (e) { console.error(e); st.textContent = t('shelf.lookupFail'); }
};
// Barcode reader: the browser's own where it exists (Chrome on Android/Mac). Safari and every
// iPhone browser lack it, so there we load a ZXing reader in WebAssembly, served from this site.
let detectorP = null;
async function nativeOk() {
  try { return 'BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('ean_13'); } catch { return false; }
}
function getDetector() {
  return detectorP || (detectorP = (async () => {
    if (await nativeOk()) return window.BarcodeDetector;
    const { BarcodeDetector: Z, prepareZXingModule } = await import('./lib/barcode_bundle.js');
    const wasm = new URL('wasm/zxing_reader.wasm', location.href).href;
    prepareZXingModule({ overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasm : prefix + path) } });
    return Z;
  })().catch((e) => { detectorP = null; throw e; }));
}
$('prodPhoto').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  const st = $('scanStatus');
  st.innerHTML = `<span class="spin" aria-hidden="true"></span> ${esc(t('shelf.scanning'))}`;
  let Detector;
  try { Detector = await getDetector(); } catch (err) { console.error(err); st.textContent = t('shelf.noDetector'); openProd(); $('fCode').focus(); return; }
  try {
    const codes = await new Detector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] }).detect(await createImageBitmap(file));
    const code = codes.find((c) => /^\d{8,14}$/.test(c.rawValue))?.rawValue;
    st.textContent = '';
    if (!code) { st.textContent = t('shelf.noBarcode'); return; }
    openProd(); $('fCode').value = code; $('fLookup').click();
  } catch (err) { console.error(err); st.textContent = t('shelf.noBarcode'); }
});

// ---------- settings ----------
function drawPrefs() {
  disarmReset(); $('resetMsg').textContent = '';
  $('lang').innerHTML = Object.values(langs).map((l) => `<option value="${esc(l.code)}">${esc(l.name)}</option>`).join('');
  $('lang').value = L.code;
  $('textSize').innerHTML = [1, 2, 3].map((n) => `<button class="chip" aria-pressed="${prefs.text === n}" data-t="${n}" style="font-size:${[1, 1.15, 1.3][n - 1]}em">${esc(t('set.text.' + n))}</button>`).join('');
  $('optContrast').checked = prefs.contrast; $('optCalm').checked = prefs.calm; $('optSpeak').checked = prefs.speak;
  $('optSpeak').closest('label').classList.toggle('hidden', !canSpeak);
}
$('lang').onchange = (e) => { prefs.lang = e.target.value; L = langs[prefs.lang] || langs.he; applyPrefs(); applyLang(); drawTabs(); route(); };
// QA-79: only the pressed state changes, so focus stays on the button she pressed
$('textSize').addEventListener('click', (e) => {
  const b = e.target.closest('[data-t]'); if (!b) return;
  prefs.text = +b.dataset.t; applyPrefs();
  $('textSize').querySelectorAll('[data-t]').forEach((x) => x.setAttribute('aria-pressed', x === b));
});
$('optContrast').onchange = (e) => { prefs.contrast = e.target.checked; applyPrefs(); };
$('optCalm').onchange = (e) => { prefs.calm = e.target.checked; prefs.calmSet = true; applyPrefs(); base = null; };
sysCalm.addEventListener?.('change', (e) => { if (prefs.calmSet) return; prefs.calm = e.matches; applyPrefs(); base = null; drawPrefs(); });
$('optSpeak').onchange = (e) => { prefs.speak = e.target.checked; applyPrefs(); };
// QA-81: deleting needs a second press within 6 seconds, and says what will go
let resetArm = 0;
$('resetBtn').onclick = () => {
  const b = $('resetBtn');
  if (!resetArm) {
    b.textContent = t('set.resetSure', { n: shelf.length }); b.classList.add('danger'); $('resetMsg').textContent = t('set.resetHint');
    resetArm = setTimeout(disarmReset, 6000);
    return;
  }
  disarmReset();
  store.del('photo'); store.del('photoLm'); store.del('shelf'); shelf = []; face = null; S.look = null; S.looks = []; $('resetMsg').textContent = t('set.resetDone');
};
function disarmReset() { clearTimeout(resetArm); resetArm = 0; $('resetBtn').textContent = t('set.reset'); $('resetBtn').classList.remove('danger'); if ($('resetMsg').textContent === t('set.resetHint')) $('resetMsg').textContent = ''; }

// ---------- start ----------
const saved = store.get('photo', null);
waking = !!saved;
applyPrefs(); applyLang(); drawTabs(); route();
window.__mkUp = true; // index.html explains itself when this line is never reached
if (saved) {
  (async () => {
    let f = await wakeFace(saved).catch(() => null);
    if (!f) {
      $('homeStatus').innerHTML = `<span class="spin" aria-hidden="true"></span> ${esc(t('wait.waking'))}`;
      f = await loadFace(saved).catch((e) => (console.error(e), null));
      if (f) keepFace(saved, f);
    } else setTimeout(() => engineFiles().catch(() => {}), 2500); // the mirror needs the engine; fetch it quietly
    waking = false; $('homeStatus').textContent = '';
    if (!face && f && !lastTry) face = f;
    if (!lastTry) showView();
  })();
}
