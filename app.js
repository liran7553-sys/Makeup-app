import { render, drawGuide, skinTone, faceCrop } from './makeup.js';
import { buildLooks, withShelf, OCCASIONS, OUTFITS, META } from './looks.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const CATS = ['foundation', 'concealer', 'powder', 'brows', 'eyeshadow', 'eyeliner', 'mascara', 'blush', 'highlighter', 'lipstick', 'other'];

// ---------- storage (this device only) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('mk.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('mk.' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('mk.' + k); } catch {} }
};
const prefs = Object.assign({ lang: 'he', text: 1, contrast: false, calm: false, speak: false }, store.get('prefs', {}));
let shelf = store.get('shelf', []);
const S = { occ: 'dinner', outfit: 'black', looks: [], look: null, sel: 0, step: 0, mode: 'guide', light: 'day', cut: 50 };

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
function route() {
  const v = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'home';
  document.querySelectorAll('section[data-view]').forEach((s) => s.classList.toggle('on', s.dataset.view === v));
  document.querySelectorAll('#tabs a').forEach((a) => (a.dataset.v === v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  if (v !== 'together') { stopCam(); stopAnim(); }
  ({ home: drawHome, looks: drawLooks, together: drawTogether, shelf: drawShelf, prefs: drawPrefs })[v]();
  window.scrollTo(0, 0);
}
addEventListener('hashchange', route);

// ---------- face engine ----------
let enginePromise = null, videoEngine = null;
const getVision = () => import('./lib/vision_bundle.js');
const WASM = new URL('wasm', location.href).href.replace(/\/$/, '');
const MODEL = new URL('models/face_landmarker.task', location.href).href;
async function loadModel(onP) {
  const res = await fetch(MODEL);
  if (!res.ok) throw new Error('model ' + res.status);
  const total = +res.headers.get('content-length') || 3758596;
  const r = res.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value); got += value.length; onP?.(Math.min(99, Math.round(got / total * 100))); }
  const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  return buf;
}
let modelBuf = null, fileset = null;
async function makeEngine(mode, onP) {
  const { FaceLandmarker, FilesetResolver } = await getVision();
  fileset = fileset || await FilesetResolver.forVisionTasks(WASM);
  modelBuf = modelBuf || await loadModel(onP);
  const opts = (delegate) => ({ baseOptions: { modelAssetBuffer: modelBuf, delegate }, runningMode: mode, numFaces: 1 });
  if (mode === 'VIDEO') { try { return await FaceLandmarker.createFromOptions(fileset, opts('GPU')); } catch (e) { console.warn('GPU off', e); } }
  return FaceLandmarker.createFromOptions(fileset, opts('CPU'));
}
function getEngine(onP) {
  if (!enginePromise) enginePromise = makeEngine('IMAGE', onP).catch((e) => { enginePromise = null; throw e; });
  return enginePromise;
}

// ---------- the person's face ----------
let face = null; // {img, lm, skin, crop}
async function loadFace(dataUrl, onP) {
  const img = new Image(); img.src = dataUrl; await img.decode();
  const eng = await getEngine(onP);
  const r = eng.detect(img);
  const lm = r.faceLandmarks?.[0];
  if (!lm) return null;
  return { img, lm, skin: skinTone(img, lm), crop: faceCrop(lm, img.naturalWidth, img.naturalHeight) };
}
function paint(canvas, steps, upto, f = face, size = 720) {
  if (!f) return;
  const { crop } = f;
  canvas.width = Math.round(size * 0.8); canvas.height = size;
  const k = canvas.width / crop.w;
  render(canvas.getContext('2d'), f.img, f.lm, steps, upto, { k, ox: -crop.x * k, oy: -crop.y * k });
}
async function resizeToDataUrl(file, max = 900) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.86);
}

async function useSelfie(url) {
  const st = $('homeStatus');
  st.innerHTML = `<span class="spin" aria-hidden="true"></span> ${esc(t('home.analyzing'))}`;
  try {
    const f = await loadFace(url, (p) => (st.textContent = t('home.loadingModel', { p })));
    if (!f) { st.textContent = t('home.noFace'); return; }
    face = f; store.set('photo', url); S.looks = []; S.look = null;
    st.textContent = ''; announce(t('home.title'));
    drawHome();
  } catch (err) { console.error(err); st.textContent = t('home.engineFail'); }
}
$('selfie').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (file) await useSelfie(await resizeToDataUrl(file));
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
  $('homeShelf').textContent = shelf.length ? t('home.shelfCount', { n: shelf.length }) : t('home.shelfEmpty');
}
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
  return t('looks.sentence', { occ: '{occ}', outfit: '{outfit}' }).split(/(\{occ\}|\{outfit\})/).map((part) => (part === '{occ}' ? occ : part === '{outfit}' ? out : esc(part))).join('');
}
function drawLooks(shuffle) {
  const need = !face;
  $('lbSentence').innerHTML = sentence();
  $('looksNeed').classList.toggle('hidden', !need);
  $('lbDock').classList.toggle('hidden', need);
  $('lbDetail').classList.toggle('hidden', need);
  if (need) { $('lbBook').textContent = ''; $('lookList').innerHTML = `<a class="btn" href="#home">${esc(t('home.take'))}</a>`; $('lbPager').innerHTML = ''; return; }
  S.looks = buildLooks(S.occ, S.outfit, face.skin).map((l) => ({ ...l, steps: withShelf(l.steps, shelf) }));
  S.sel = Math.min(S.sel, S.looks.length - 1);
  $('lbBook').textContent = t('looks.book', { n: S.looks.length });
  const n = String(S.looks.length).padStart(2, '0');
  $('lookList').innerHTML = S.looks.map((l, i) => `<div role="listitem" style="display:contents"><button class="lb-card" data-l="${i}" aria-current="${i === S.sel}" aria-describedby="lbHold">
      <canvas id="lk${i}" aria-hidden="true"></canvas><canvas id="lkb${i}" class="before" aria-hidden="true"></canvas>
      ${i === 0 ? `<span class="lb-badge rec glass">${esc(t('looks.rec'))}</span>` : ''}<span class="lb-hint glass" aria-hidden="true"></span>
      <span class="lb-holdtag glass" aria-hidden="true">${esc(t('looks.holdOn'))}</span>
      <span class="lb-cap"><span class="lb-num">${String(i + 1).padStart(2, '0')} / ${n}</span><h2>${esc(t('look.' + l.id))}</h2><p>${esc(t('look.' + l.id + '.d'))}</p></span></button></div>`).join('')
    + `<span class="sr" id="lbHold">${esc(t('looks.hold'))}</span>`;
  $('lookList').classList.remove('shuffle');
  if (shuffle) { void $('lookList').offsetWidth; $('lookList').classList.add('shuffle'); }
  S.looks.forEach((l, i) => { paint($('lk' + i), l.steps, l.steps.length, face, 560); paint($('lkb' + i), [], 0, face, 560); });
  $('lbPager').innerHTML = S.looks.map((_, i) => `<i class="${i === S.sel ? 'on' : ''}"></i>`).join('');
  drawLookDetail();
}
// The products a look uses: hers first, otherwise the closest real shade in the product list.
function lookProducts(l) {
  const seen = new Set(), out = [];
  for (const s of l.steps) {
    if (s.cat === 'powder' || seen.has(s.k)) continue;
    seen.add(s.k);
    if (s.own) { out.push({ own: s.own, s }); continue; }
    const p = products.filter((x) => x.cat === s.cat).sort((a, b) => cd(a.hex, s.c) - cd(b.hex, s.c))[0];
    out.push(p ? { p, s } : { s });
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
    if (o) return `<li class="lb-pc"><span class="lb-sw" style="background:${/^#[0-9a-f]{6}$/i.test(o.color) ? o.color : '#ccc'}"></span><span class="lb-br">${esc(o.brand || t('cat.' + s.cat))}</span><bdi class="lb-sh">${esc(o.shade || o.name || '')}</bdi><span class="lb-ln">${esc(t('step.' + s.k))}</span><span class="lb-own">${esc(t('looks.inShelf'))}</span></li>`;
    if (p) return `<li class="lb-pc"><span class="lb-sw" style="background:${esc(p.hex)}"></span><span class="lb-br">${esc(p.brand)}</span><bdi class="lb-sh">${esc(p.shade)}</bdi><span class="lb-ln">${esc(t('step.' + s.k))}</span>${owned(p) ? `<span class="lb-own">${esc(t('looks.inShelf'))}</span>` : ''}</li>`;
    return `<li class="lb-pc soon"><span class="lb-sw"></span><span class="lb-br">${esc(t('cat.' + s.cat))}</span><span class="lb-ln">${esc(t('looks.soon'))}</span></li>`;
  };
  $('lbDetail').innerHTML = `<div class="lb-fade">
    <dl class="lb-stats"><div><dd>${l.steps.length}</dd><dt>${esc(t('looks.stepsL'))}</dt></div><div><dd>${m.mins}</dd><dt>${esc(t('looks.mins'))}</dt></div>
      <div><dd>${esc(t('level.' + m.level))}</dd><dt>${esc(t('looks.levelL'))}</dt></div><div><dd>${own}/${l.steps.length}</dd><dt>${esc(t('looks.shelfL'))}</dt></div></dl>
    <p class="lb-why">${esc(t('look.' + l.id + '.why'))} ${esc(t('outfit.' + S.outfit + '.why'))}</p>
    <h3>${esc(t('looks.emph'))}</h3><dl class="lb-prof">${['skin', 'eyes', 'lips'].map(bar).join('')}</dl>
    <h3>${esc(t('looks.prods'))}</h3><ul class="lb-prods">${lookProducts(l).map(card).join('')}</ul></div>`;
  $('lbStart').textContent = t('looks.startMins', { n: m.mins });
}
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
  e.preventDefault(); holdOff(); if (!held) selectLook(+c.dataset.l, true);
});
$('lookList').addEventListener('click', (e) => {
  const c = e.target.closest('.lb-card'); if (!c) return;
  if (held) { held = false; return; }
  selectLook(+c.dataset.l, true);
});
// On phones, the card that settles in the middle of the rail is the chosen one.
let railT = 0;
$('lookList').addEventListener('scroll', () => {
  clearTimeout(railT);
  railT = setTimeout(() => {
    const r = $('lookList'), mid = r.getBoundingClientRect().left + r.clientWidth / 2;
    let best = S.sel, bd = Infinity;
    r.querySelectorAll('.lb-card').forEach((c) => { const b = c.getBoundingClientRect(), d = Math.abs(b.left + b.width / 2 - mid); if (d < bd) { bd = d; best = +c.dataset.l; } });
    if (r.scrollWidth > r.clientWidth + 4) selectLook(best);
  }, 90);
}, { passive: true });
$('lbStart').onclick = () => { const l = S.looks[S.sel]; if (!l) return; S.look = l; S.look.picks = {}; S.step = 0; location.hash = 'together'; };

// ---------- camera ----------
async function openCam() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { key: 'cam.insecure' });
  try {
    return await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 1280 } }, audio: false });
  } catch (e) {
    throw Object.assign(e, { key: e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'cam.denied' : /NotFound|Overconstrained/.test(e?.name) ? 'cam.none' : 'cam.fail' });
  }
}
const stopStream = (st) => st?.getTracks().forEach((tr) => tr.stop());

// selfie from the live camera
let shotCam = null;
$('takeBtn').onclick = async () => {
  const st = $('homeStatus'); st.textContent = '';
  try { shotCam = await openCam(); } catch (e) { st.textContent = t(e.key || 'cam.fail'); return; }
  const v = $('shotVid'); v.srcObject = shotCam; $('shotDlg').showModal(); await v.play().catch(() => {});
};
const closeShot = () => { stopStream(shotCam); shotCam = null; if ($('shotDlg').open) $('shotDlg').close(); };
$('shotCancel').onclick = closeShot;
$('shotDlg').addEventListener('close', closeShot);
$('shotTake').onclick = async () => {
  const v = $('shotVid'); if (!v.videoWidth) return;
  const s = Math.min(1, 900 / Math.max(v.videoWidth, v.videoHeight));
  const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  closeShot();
  await useSelfie(c.toDataURL('image/jpeg', 0.88));
};

// ---------- real products (data/products.json, kept by the makeup artist) ----------
let products = [];
const PCAT = { brow: 'brows', setting: 'powder', 'lip-liner': 'lipstick', 'lip-gloss': 'lipstick' };
fetch('data/products.json').then((r) => r.json()).then((list) => {
  products = list.filter((p) => /^#[0-9a-f]{6}$/i.test(p.hex)).map((p) => ({ ...p, cat: PCAT[p.category] || p.category }));
  if (S.look && $('togMain').offsetParent) drawStep();
  if (face && $('lbDetail').offsetParent) drawLookDetail();
}).catch((e) => console.warn('products', e));
const UT = { cool: 0, neutral: 1, olive: 2, warm: 3 };
const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const luma = (h) => { const [r, g, b] = rgb(h); return 0.3 * r + 0.59 * g + 0.11 * b; };
const cd = (a, b) => { const x = rgb(a), y = rgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9\u0590-\u05ff]+/g, ' ').trim();
// Is this product on her shelf? Same brand, and the shade name appears in what she saved.
function owned(p) {
  const shade = norm(p.shade).split(' ')[0];
  return shelf.some((o) => norm(o.brand) && norm(p.brand).startsWith(norm(o.brand).split(' ')[0]) && shade && norm([o.name, o.shade].join(' ')).includes(shade));
}
// Shades of real products for a step: lipsticks cool -> warm, foundations closest to her skin.
function shadesFor(step) {
  let list = products.filter((p) => p.cat === step.cat);
  if (!list.length) return [];
  if ((step.cat === 'foundation' || step.cat === 'concealer') && face) list = list.sort((a, b) => cd(a.hex, step.c) - cd(b.hex, step.c)).slice(0, 10).sort((a, b) => luma(b.hex) - luma(a.hex));
  else list = list.sort((a, b) => (UT[a.undertone] ?? 1) - (UT[b.undertone] ?? 1) || luma(b.hex) - luma(a.hex));
  return list;
}

// ---------- together (live mirror + avatar step by step) ----------
let cam = null, raf = 0, lastLm = null, miss = 0, frames = [], liveSize = 1, stepT0 = performance.now(), base = null, baseKey = '';
const MODES = ['guide', 'preview', 'full'];
const LIGHTS = ['day', 'eve', 'flash'];
function lookSteps() {
  const picks = S.look.picks || {};
  return withShelf(S.look.base || (S.look.base = S.look.steps), shelf).map((s, i) => picks[i] ? { ...s, c: picks[i].hex, own: null, pick: picks[i] } : s);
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
  if (S.mode === 'full') return { upto: n, guide: null };
  if (S.mode === 'preview') return { upto: Math.min(n, i + 1), guide: i < n ? steps[i] : null };
  return { upto: 0, guide: i < n ? steps[i] : null };
}
const photoView = (c) => { const k = c.width / face.crop.w; return { k, ox: -face.crop.x * k, oy: -face.crop.y * k }; };
// Photo mirror (no camera): makeup is drawn once per change, the guide animates on top.
function paintMirror() {
  if (cam) return; // the live loop draws it
  const c = $('mirror'), { upto, guide } = mirrorPlan();
  const key = S.step + '|' + S.mode + '|' + S.look.steps.map((s) => s.c).join();
  if (key !== baseKey || !base) {
    paint(c, S.look.steps, upto);
    base = base || document.createElement('canvas');
    base.width = c.width; base.height = c.height; base.getContext('2d').drawImage(c, 0, 0);
    paint($('mirrorBefore'), [], 0);
    baseKey = key;
  }
  const x = c.getContext('2d');
  x.drawImage(base, 0, 0);
  if (guide) drawGuide(x, face.img, face.lm, guide, photoView(c), false, (performance.now() - stepT0) / 1000, prefs.calm);
}
let anim = 0;
function animate() {
  cancelAnimationFrame(anim);
  if (cam || !S.look || !face || !$('togMain').offsetParent) return;
  paintMirror();
  if (!prefs.calm && mirrorPlan().guide) anim = requestAnimationFrame(animate);
}
const stopAnim = () => cancelAnimationFrame(anim);
const splitHow = (txt) => txt.split(/(?<=[.!?])\s+/).filter(Boolean);
function drawStep(sayIt) {
  const steps = S.look.steps, n = steps.length, i = S.step, done = i >= n;
  stepT0 = performance.now();
  for (const id of ['avatar2', 'avatar3']) paint($(id), steps, done ? n : i + 1);
  $('mirrorLab').textContent = t(cam ? 'tog.mirror' : 'tog.mirrorPhoto');
  $('prog').innerHTML = steps.map((_, j) => `<i class="${j < i ? 'd' : j === i ? 'c' : ''}"></i>`).join('');
  $('prevBtn').disabled = i === 0;
  $('nextBtn').disabled = done;
  $('againBtn').disabled = done;
  $('nextBtn').textContent = t(i === n - 1 ? 'tog.finish' : 'tog.next');
  if (done) {
    $('step').innerHTML = `<p class="eyebrow">${esc(t('look.' + S.look.id))}</p><h2>${esc(t('tog.done'))}</h2><p>${esc(t('tog.doneB'))}</p>`;
    $('fanBox').innerHTML = '';
    if (sayIt) speak(t('tog.done'));
    animate();
    return;
  }
  const s = steps[i], how = splitHow(t('step.' + s.k + '.b'));
  $('step').innerHTML = `<p class="eyebrow">${esc(t('tog.step', { a: i + 1, b: n }))} · ${esc(t('cat.' + s.cat))} · ${esc(t('common.minutes', { n: s.min }))}</p>
    <h2>${esc(t('step.' + s.k))}</h2>
    <ol class="how${how.length < 2 ? ' one' : ''}">${how.map((h) => `<li>${esc(h)}</li>`).join('')}</ol>`;
  drawFan(s, i);
  animate();
  if (sayIt) { announce(t('tog.step', { a: i + 1, b: n }) + ': ' + t('step.' + s.k)); if (prefs.speak) speak(t('step.' + s.k) + '. ' + t('step.' + s.k + '.b')); }
}
function prodCard(s) {
  const dot = (c) => `<span class="dot" style="background:${esc(c)}"></span>`;
  if (s.pick) {
    const p = s.pick;
    return `<div class="prod">${dot(p.hex)}<div><b>${esc(p.brand)} · ${esc(p.shade)}</b><small>${esc(p.line)} · ${esc(t('finish.' + p.finish))}${owned(p) ? ' · ' + esc(t('fan.ownYes')) : ''}</small>
      ${/^https:\/\//.test(p.source_url || '') ? `<a href="${esc(p.source_url)}" target="_blank" rel="noopener">${esc(t('shelf.src'))}</a>` : ''}</div></div>`;
  }
  if (s.own) return `<div class="prod">${dot(/^#[0-9a-f]{6}$/i.test(s.own.color) ? s.own.color : '#ccc')}<div><b>${esc([s.own.brand, s.own.name, s.own.shade].filter(Boolean).join(' '))}</b><small>${esc(t('fan.fromShelf'))}</small></div></div>`;
  return `<div class="prod">${dot(s.c)}<div><b>${esc(t('fan.suggestT'))}</b><small>${esc(t('tog.suggest', { c: t('cat.' + s.cat) }))}</small></div></div>`;
}
function drawFan(s, i) {
  const list = shadesFor(s), sel = s.pick?.id;
  $('fanBox').innerHTML = (list.length ? `<div class="fanhead"><h3>${esc(t('fan.title'))}</h3><small>${esc(t(s.cat === 'foundation' || s.cat === 'concealer' ? 'fan.nearSkin' : 'fan.count', { n: list.length }))}</small></div>
    <div class="fan" role="group" aria-label="${esc(t('fan.title'))}">${list.map((p) => `<button aria-pressed="${p.id === sel}" data-pid="${esc(p.id)}" aria-label="${esc(p.brand + ' ' + p.shade)}">
      <span class="dot" style="background:${esc(p.hex)}">${owned(p) ? `<span class="own">${esc(t('fan.own'))}</span>` : ''}</span><span class="n" aria-hidden="true">${esc(p.shade)}</span></button>`).join('')}</div>` : '') + prodCard(s);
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
  announce(picks[S.step] ? p.brand + ' ' + p.shade : t('fan.cleared'));
});
const go = (d) => { S.step = Math.max(0, Math.min(S.look.steps.length, S.step + d)); drawStep(true); };
$('nextBtn').onclick = () => go(1);
$('prevBtn').onclick = () => go(-1);
$('againBtn').onclick = () => { stepT0 = performance.now(); animate(); announce(t('tog.again')); };
$('readBtn').onclick = () => { const s = S.look.steps[S.step]; speak(s ? t('step.' + s.k) + '. ' + t('step.' + s.k + '.b') : t('tog.done')); };
addEventListener('keydown', (e) => {
  if (!$('togMain').offsetParent || /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName)) return;
  const fwd = L.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight', back = L.dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
  if (e.key === fwd) go(1); else if (e.key === back) go(-1);
});

function camError(key) { const n = $('camNote'); n.textContent = t(key); n.classList.remove('hidden'); }
async function startCam() {
  $('camNote').classList.add('hidden');
  const btn = $('camStart'); btn.disabled = true; btn.innerHTML = `<span class="spin" aria-hidden="true"></span> ${esc(t('cam.loading'))}`;
  try {
    cam = await openCam();
    const v = $('cam'); v.srcObject = cam; await v.play();
    if (!videoEngine) videoEngine = await makeEngine('VIDEO');
  } catch (e) {
    console.error(e); stopStream(cam); cam = null;
    camError(e.key || 'cam.fail');
    btn.disabled = false; btn.textContent = t('tog.camera');
    return;
  }
  if (!$('togMain').offsetParent) { stopCam(); return; } // left the page while loading
  btn.classList.add('hidden'); btn.disabled = false;
  $('camBtn').textContent = t('tog.cameraOn'); $('camBtn').classList.remove('hidden');
  $('mirrorLab').textContent = t('tog.mirror');
  announce(t('tog.mirror'));
  lastLm = null; miss = 0; frames = []; zoom = null;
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
      miss = 0;
      // light smoothing so the makeup does not shake
      lastLm = lastLm ? lm.map((p, j) => ({ x: lastLm[j].x * 0.35 + p.x * 0.65, y: lastLm[j].y * 0.35 + p.y * 0.65, z: p.z })) : lm;
    } else if (++miss > 12) lastLm = null;
    const W = Math.round(480 * liveSize), H = Math.round(640 * liveSize);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; cb.width = W; cb.height = H; }
    const view = frameFace(W, H, v.videoWidth, v.videoHeight, lastLm);
    const { upto, guide } = mirrorPlan();
    render(x, v, lastLm, S.look.steps, upto, view, true);
    if (upto) render(xb, v, lastLm, [], 0, view, true);
    if (guide) drawGuide(x, v, lastLm, guide, view, true, (t0 - stepT0) / 1000, prefs.calm);
    $('faceLost').classList.toggle('hidden', !!lastLm);
    // slower phones: draw a smaller mirror
    frames.push(performance.now() - t0);
    if (frames.length === 40) { const avgMs = frames.reduce((a, b) => a + b) / 40; frames = []; if (avgMs > 45 && liveSize > 0.6) liveSize -= 0.2; }
  };
  loop();
}
// Keep the face large and centred, like a makeup mirror. Mirrored x, matching render().
let zoom = null;
function frameFace(W, H, vw, vh, lm) {
  const cover = Math.max(W / vw, H / vh);
  let tk = cover, cx = vw / 2, cy = vh / 2;
  if (lm) {
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
    for (const p of lm) { const x = 1 - p.x; if (x < x0) x0 = x; if (x > x1) x1 = x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
    tk = Math.min(cover * 3, Math.max(cover, (H * 0.72) / ((y1 - y0) * vh)));
    cx = (x0 + x1) / 2 * vw; cy = (y0 + y1) / 2 * vh;
  }
  const f = zoom ? 0.12 : 1;
  zoom = zoom || { k: tk, cx, cy };
  zoom.k += (tk - zoom.k) * f; zoom.cx += (cx - zoom.cx) * f; zoom.cy += (cy - zoom.cy) * f;
  const k = zoom.k;
  const ox = Math.min(0, Math.max(W - vw * k, W / 2 - zoom.cx * k)), oy = Math.min(0, Math.max(H - vh * k, H / 2 - zoom.cy * k));
  return { k, ox, oy };
}
$('camStart').onclick = startCam;
$('camBtn').onclick = () => { stopCam(); base = null; drawStep(); };
function stopCam() {
  cancelAnimationFrame(raf);
  if (!cam) return;
  stopStream(cam); cam = null;
  $('camBtn').classList.add('hidden');
  $('camStart').classList.remove('hidden'); $('camStart').textContent = t('tog.camera');
  $('faceLost').classList.add('hidden');
  base = null;
}
addEventListener('pagehide', stopCam);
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
  $('fColor').value = /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : '#c46a6a';
  $('dlgTitle').textContent = t(conf ? 'shelf.found' : 'shelf.manual');
  $('dlgConf').textContent = conf ? t('shelf.confidence', { c: t('conf.' + conf) }) : '';
  const src = $('fSrc'); src.textContent = '';
  sources.filter((s) => /^https:\/\//.test(s.url || '')).slice(0, 3).forEach((s) => { const a = document.createElement('a'); a.href = s.url; a.textContent = s.title || s.url; a.target = '_blank'; a.rel = 'noopener'; src.append(a, document.createElement('br')); });
  $('prodDlg').showModal();
}
$('manualBtn').onclick = () => openProd();
$('dlgCancel').onclick = () => $('prodDlg').close();
$('prodForm').addEventListener('submit', (e) => {
  e.preventDefault();
  shelf.push({ cat: $('fCat').value, brand: $('fBrand').value.trim(), name: $('fName').value.trim(), shade: $('fShade').value.trim(), color: $('fColor').value, code: $('fCode').value.replace(/\D/g, ''), added: Date.now() });
  store.set('shelf', shelf);
  $('prodDlg').close(); announce(t('shelf.added')); drawShelf();
});

// Product lookup by barcode in Open Beauty Facts, an open product database.
const OBF_CAT = [[/lipstick|lip-gloss|lip-colou?r|lip-liner|lips/, 'lipstick'], [/mascara/, 'mascara'], [/foundation|bb-cream|cc-cream/, 'foundation'],
  [/concealer/, 'concealer'], [/eyeliner|eye-liner|kohl/, 'eyeliner'], [/eye-?shadow/, 'eyeshadow'], [/blush/, 'blush'], [/highlight/, 'highlighter'],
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
    if (p.cat) $('fCat').value = p.cat;
    st.textContent = t('shelf.lookupOk') + ' ';
    const a = document.createElement('a'); a.href = p.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = t('shelf.src'); st.append(a);
  } catch (e) { console.error(e); st.textContent = t('shelf.lookupFail'); }
};
$('prodPhoto').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  const st = $('scanStatus');
  if (!('BarcodeDetector' in window)) { st.textContent = t('shelf.noDetector'); openProd(); $('fCode').focus(); return; }
  st.innerHTML = `<span class="spin" aria-hidden="true"></span> ${esc(t('shelf.scanning'))}`;
  try {
    const codes = await new BarcodeDetector().detect(await createImageBitmap(file));
    const code = codes.find((c) => /^\d{8,14}$/.test(c.rawValue))?.rawValue;
    st.textContent = '';
    if (!code) { st.textContent = t('shelf.noBarcode'); return; }
    openProd(); $('fCode').value = code; $('fLookup').click();
  } catch (err) { console.error(err); st.textContent = t('shelf.noBarcode'); }
});

// ---------- settings ----------
function drawPrefs() {
  $('lang').innerHTML = Object.values(langs).map((l) => `<option value="${esc(l.code)}">${esc(l.name)}</option>`).join('');
  $('lang').value = L.code;
  $('textSize').innerHTML = [1, 2, 3].map((n) => `<button class="chip" aria-pressed="${prefs.text === n}" data-t="${n}" style="font-size:${[1, 1.15, 1.3][n - 1]}em">${esc(t('set.text.' + n))}</button>`).join('');
  $('optContrast').checked = prefs.contrast; $('optCalm').checked = prefs.calm; $('optSpeak').checked = prefs.speak;
  $('optSpeak').closest('label').classList.toggle('hidden', !canSpeak);
}
$('lang').onchange = (e) => { prefs.lang = e.target.value; L = langs[prefs.lang] || langs.he; applyPrefs(); applyLang(); drawTabs(); route(); };
$('textSize').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) { prefs.text = +b.dataset.t; applyPrefs(); drawPrefs(); } });
$('optContrast').onchange = (e) => { prefs.contrast = e.target.checked; applyPrefs(); };
$('optCalm').onchange = (e) => { prefs.calm = e.target.checked; applyPrefs(); base = null; };
$('optSpeak').onchange = (e) => { prefs.speak = e.target.checked; applyPrefs(); };
$('resetBtn').onclick = () => { store.del('photo'); store.del('shelf'); shelf = []; face = null; S.look = null; S.looks = []; $('resetMsg').textContent = t('set.resetDone'); };

// ---------- start ----------
applyPrefs(); applyLang(); drawTabs(); route();
const saved = store.get('photo', null);
if (saved) {
  $('homeStatus').innerHTML = `<span class="spin" aria-hidden="true"></span> ${esc(t('home.analyzing'))}`;
  loadFace(saved).then((f) => { face = f; $('homeStatus').textContent = ''; route(); }).catch(() => ($('homeStatus').textContent = ''));
}

