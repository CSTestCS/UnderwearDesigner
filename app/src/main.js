import { Viewer } from './viewer.js';
import {
  UVLayout, randomDesign, renderDesign, coverageMask, similarity, mulberry32, SHAPE_KEYS, MATCH_RECT, LACE_STYLES, cutName,
} from './generator.js';
import {
  randomBaseColor, accentFor, seamFor, randomSkinTone, rgbToHex, hexToRgb, laceFor, parseSwatch, paletteFromSwatches,
} from './color.js';
import { preparePrint } from './prints.js';
import { randomBra, renderBra, BRA_RECT } from './bra.js';

const $ = (s) => document.querySelector(s);
const ASSETS = '../assets/';

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function canvas(w = 2048, h = 2048) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
async function fetchBuf(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Could not load ${url} (${r.status})`);
  return r.arrayBuffer();
}
async function loadBitmap(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Could not load ${url} (${r.status})`);
  return createImageBitmap(await r.blob());
}
function toCanvas(src) {
  const c = canvas(src.width, src.height);
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}
function status(msg) {
  $('#status').textContent = msg || '';
}

/** Multiply every pixel by target/base per channel (keeps all painted detail). */
function recolorMultiply(src, out, factor) {
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, out.width, out.height);
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  const d = img.data;
  const [fr, fg, fb] = factor;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = Math.min(255, d[i] * fr);
    d[i + 1] = Math.min(255, d[i + 1] * fg);
    d[i + 2] = Math.min(255, d[i + 2] * fb);
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** Average colour of the opaque pixels inside a rectangle. */
function averageColor(src, x, y, w, h) {
  const c = canvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, x, y, w, h, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 250) continue;
    r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
  }
  return n ? [r / n, g / n, b / n] : [200, 160, 140];
}

/* ------------------------------------------------------------------ */
/* state                                                               */
/* ------------------------------------------------------------------ */

const state = {
  paletteSource: 'mix',          // 'generated' | 'swatches' | 'mix'
  cut: '',
  design: null,
  colors: null,
  skin: null,
  locks: new Set(),
  colorsLocked: false,
  bra: null,
  braColors: null,
  braLocks: new Set(),
  braColorsLocked: false,
  braMatchColors: true,
  keepUnderwear: false,
  keepBra: false,
  showUnderwear: true,
  tab: 'underwear',
  braMatches: [],
  braMatchIndex: 0,
  skinLocked: false,
  showBra: true,
  showTail: false,
  tintMatch: true,
  linkCams: true,
  matchIndex: 0,
  matches: [],
};

const BRA_SLIDERS = [
  { key: 'coverage', label: 'Cup coverage', lo: 'minimal', hi: 'full' },
  { key: 'plunge', label: 'Neckline', lo: 'deep plunge', hi: 'high' },
  { key: 'cupShape', label: 'Cup shape', lo: 'triangle', hi: 'rounded' },
  { key: 'cupWidth', label: 'Cup width', lo: 'narrow', hi: 'wide' },
  { key: 'band', label: 'Band width', lo: 'thin', hi: 'wide' },
  { key: 'sides', label: 'Side / back height', lo: 'low', hi: 'high' },
  { key: 'length', label: 'Lower length', lo: 'band only', hi: 'camisole' },
];

const SLIDERS = [
  { key: 'crotch', label: 'Crotch coverage', lo: 'narrow', hi: 'wide' },
  { key: 'rear', label: 'Rear coverage', lo: 'cheeky', hi: 'full' },
  { key: 'rise', label: 'Rise', lo: 'low', hi: 'high' },
  { key: 'legShape', label: 'Leg opening shape', lo: 'flat', hi: 'high arch' },
  { key: 'legShift', label: 'Leg opening shift', lo: 'front', hi: 'back' },
  { key: 'straightness', label: 'Waistband straightness', lo: 'follows curve', hi: 'straight' },
  { key: 'wrinkles', label: 'Wrinkles', lo: 'none', hi: 'heavy' },
  { key: 'wrinkleOpacity', label: 'Wrinkle opacity', lo: 'blended', hi: 'strong' },
];

let prints = [], swatches = [];
let uv, viewers, refs = [], braRefs = [], genCanvas, braCanvas, skinBody, skinFace, skinBase, refTintCanvas, braRefTintCanvas;

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

async function boot() {
  buildPanel();
  status('Loading model…');
  const libsReady = loadLibraries();
  const [vrmBuf, island, allowed, refList, braRefList, remap, shapeMap] = await Promise.all([
    fetchBuf(ASSETS + 'model.vrm'),
    loadBitmap(ASSETS + 'uv_island.png'),
    loadBitmap(ASSETS + 'uv_allowed.png'),
    fetch('dist/references.json').then((r) => r.json()),
    fetch('dist/bra_references.json').then((r) => r.json()),
    fetchBuf(ASSETS + 'leg_remap.bin'),
    loadBitmap(ASSETS + 'shape_map.png'),
  ]);
  const islandC = toCanvas(island);
  uv = new UVLayout(islandC.getContext('2d').getImageData(0, 0, 2048, 2048), toCanvas(allowed), remap);
  uv.setShape(toCanvas(shapeMap).getContext('2d').getImageData(0, 0, shapeMap.width, shapeMap.height));
  genCanvas = canvas();
  braCanvas = canvas();
  braRefTintCanvas = canvas();
  skinBody = canvas();
  skinFace = canvas(1024, 1024);
  refTintCanvas = canvas();

  viewers = [new Viewer($('#viewA .stage')), new Viewer($('#viewB .stage'))];
  await Promise.all(viewers.map((v) => v.load(vrmBuf)));
  viewers.forEach((v) => {
    v.setTailVisible(state.showTail);
    v.onCameraChange = (src) => {
      if (!state.linkCams) return;
      for (const o of viewers) if (o !== src) o.copyCameraFrom(src);
    };
  });
  // reference skin colour of the stock body texture (belly area)
  skinBase = averageColor(viewers[0].origBody, 960, 560, 128, 160);

  status('Loading prints and swatches…');
  await libsReady;

  status('Indexing your reference textures…');
  refs = await loadReferences(refList, 'references/', undefined);
  braRefs = await loadReferences(braRefList, 'bra_references/', BRA_RECT);

  randomize();
  status('');
  $('#loading').remove();
}

function fillPrintSelect() {
  const sel = $('#printSelect');
  if (!sel) return;
  sel.innerHTML = prints.map((p, i) => `<option value="${i}">${p.name}${p.user ? ' (yours)' : ''}</option>`).join('');
}

/* ---- print / swatch libraries: bundled assets plus the user's own ---- */
const prettyName = (file) => file.replace(/\.png$/i, '').replace(/LegoBlack/g, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim();

async function libraryEntries(kind) {
  const out = [];
  try {
    const list = await (await fetch(`dist/${kind}.json`)).json();
    for (const r of list) out.push({ name: r.name, user: false, blob: () => fetch(ASSETS + kind + '/' + encodeURIComponent(r.file)).then((x) => x.blob()) });
  } catch (e) { console.warn('no bundled', kind, e); }
  if (window.desktop?.listAssets) {
    for (const f of await window.desktop.listAssets(kind)) out.push({ name: prettyName(f.file), user: true, blob: async () => new Blob([f.data], { type: 'image/png' }) });
  }
  return out;
}

async function loadPrints() {
  const out = [];
  for (const e of await libraryEntries('prints')) {
    try {
      const bmp = await createImageBitmap(await e.blob());
      out.push({ ...preparePrint(bmp, e.name), user: e.user });
      bmp.close();
    } catch (err) { console.warn('print failed', e.name, err); }
  }
  // a user print with the same name replaces the bundled one
  const seen = new Map();
  for (const pr of out) seen.set(pr.name, pr);
  prints = [...seen.values()];
}

async function loadSwatches() {
  const out = new Map();
  const parsed = await Promise.all((await libraryEntries('swatches')).map(async (e) => {
    try {
      const bmp = await createImageBitmap(await e.blob());
      const c = canvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const sw = parseSwatch(ctx.getImageData(0, 0, c.width, c.height).data);
      return sw && { name: e.name, ...sw };
    } catch (err) { console.warn('swatch failed', e.name, err); return null; }
  }));
  for (const sw of parsed) if (sw) out.set(sw.name, sw);
  swatches = [...out.values()];
}

async function loadLibraries() {
  await Promise.all([loadPrints(), loadSwatches()]);
  fillPrintSelect();
  $('#libInfo').textContent = `${prints.length} prints · ${swatches.length} swatches`;
}

async function addToLibrary(kind) {
  if (!window.desktop?.addAssets) { toast('Adding files works in the desktop app'); return; }
  const r = await window.desktop.addAssets(kind);
  if (!r.length) return;
  await loadLibraries();
  toast(kind === 'prints' ? `Prints: ${prints.length}` : `Swatches: ${swatches.length}`);
  regenerate('underwear');
}

async function loadReferences(list, dir, rect) {
  const out = [];
  let i = 0;
  for (const r of list) {
    i++;
    status(`Indexing your reference textures… ${i}/${list.length}`);
    try {
      const resp = await fetch(ASSETS + dir + encodeURIComponent(r.file));
      const blob = await resp.blob();
      const bmp = await createImageBitmap(blob);
      if (bmp.width !== 2048 || bmp.height !== 2048) { bmp.close(); continue; }
      const mask = coverageMask(bmp, rect);
      bmp.close();
      out.push({ ...r, blob, mask, bitmap: null });
    } catch (e) {
      console.warn('reference failed', r.file, e);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* design flow                                                         */
/* ------------------------------------------------------------------ */

function newSeed() {
  return (crypto.getRandomValues(new Uint32Array(1))[0] >>> 0) || 1;
}

const hex8 = (n) => n.toString(16).toUpperCase().padStart(8, '0');

function paletteFrom(rnd) {
  const src = state.paletteSource;
  const useSwatches = swatches.length > 1 && (src === 'swatches' || (src === 'mix' && rnd() < 0.5));
  if (useSwatches) return paletteFromSwatches(swatches, rnd);
  const base = randomBaseColor(rnd).rgb;
  return { base, accent: accentFor(base, rnd), seam: seamFor(base), ...laceFor(base, rnd) };
}

function randomize() {
  const seed = newSeed();
  const rnd = mulberry32(seed ^ 0x5bd1e995);
  if (!state.keepUnderwear || !state.design) {
    const keep = {};
    for (const k of state.locks) keep[k] = state.design?.[k];
    state.design = randomDesign(seed, keep);
    if (!state.colorsLocked || !state.colors) state.colors = paletteFrom(rnd);
  }
  if (!state.keepBra || !state.bra) {
    const keep = {};
    for (const k of state.braLocks) keep[k] = state.bra?.[k];
    state.bra = randomBra(newSeed(), keep);
    if (!state.braColorsLocked || !state.braColors) state.braColors = paletteFrom(mulberry32(state.bra.seed ^ 0x77));
  }
  if (!state.skinLocked || !state.skin) state.skin = randomSkinTone(rnd);
  syncPanel();
  applySkin();
  regenerate('both');
}

const braColors = () => (state.braMatchColors ? state.colors : state.braColors);

let lastBraKey = '';
let matchTimer = 0;
function regenerate(which = 'both', { immediateMatch = true } = {}) {
  const t0 = performance.now();
  let changed = false;
  if (which !== 'bra') {
    const res = renderDesign(state.design, state.colors, uv, genCanvas, { prints });
    state.cut = cutName(state.design, res.geometry, uv);
    $('#cutName').textContent = state.cut;
    $('#viewCut').textContent = '· ' + state.cut;
    changed = true;
  }
  // the bra only needs redrawing when it changed, or when it borrows colours that changed
  const braKey = JSON.stringify([state.bra, braColors()]);
  let braChanged = false;
  if (which !== 'underwear' || braKey !== lastBraKey) {
    renderBra(state.bra, braColors(), uv, braCanvas);
    lastBraKey = braKey;
    braChanged = true;
  }
  composeMain();
  drawPreview();
  $('#seed').textContent = `#${hex8(state.design.seed)} · bra #${hex8(state.bra.seed)}`;
  // matching + the matched (tinted) reference: deferred while sliders are being dragged
  const doMatch = () => {
    if (changed) findMatches();
    if (braChanged) findBraMatches();
    compose();
  };
  clearTimeout(matchTimer);
  if (immediateMatch) doMatch();
  else matchTimer = setTimeout(doMatch, 180);
  console.debug('regen ms', Math.round(performance.now() - t0));
}

function applySkin() {
  const f = state.skin.map((v, i) => v / skinBase[i]);
  recolorMultiply(viewers[0].origBody, skinBody, f);
  if (viewers[0].origFace) {
    recolorMultiply(viewers[0].origFace, skinFace, f);
    viewers.forEach((v) => v.setFace(skinFace));
  }
}

// the reference textures are flat navy with darker details: tint by ratio
const NAVY = [27, 42, 52];
const tintFactor = (c) => c.base.map((v, i) => Math.max(v, 6) / NAVY[i]);

function findMatches() {
  const m = coverageMask(genCanvas);
  state.matches = refs
    .map((r, i) => ({ i, score: similarity(m, r.mask) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  state.matchIndex = 0;
  renderMatchList();
}

function findBraMatches() {
  const m = coverageMask(braCanvas, BRA_RECT);
  state.braMatches = braRefs
    .map((r, i) => ({ i, score: similarity(m, r.mask) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  state.braMatchIndex = 0;
  renderMatchList();
}

async function refBitmap(r) {
  if (!r.bitmap) r.bitmap = await createImageBitmap(r.blob);
  return r.bitmap;
}

let composeToken = 0;
function composeMain() {
  viewers[0].setBodyLayers([skinBody, state.showUnderwear ? genCanvas : null, state.showBra ? braCanvas : null]);
}

// tinted copies of matched references, keyed by reference + tint
const tintCache = new Map();
function tinted(r, bmp, factor) {
  const key = r.name + '|' + factor.map((v) => v.toFixed(3)).join(',');
  let c = tintCache.get(key);
  if (!c) {
    c = recolorMultiply(bmp, canvas(bmp.width, bmp.height), factor);
    tintCache.set(key, c);
    if (tintCache.size > 8) tintCache.delete(tintCache.keys().next().value);
  }
  return c;
}

let lastMatchKey = '';
async function compose() {
  const token = ++composeToken;
  composeMain();
  const mu = state.matches[state.matchIndex], mb = state.braMatches[state.braMatchIndex];
  const ru = mu && refs[mu.i], rb = mb && braRefs[mb.i];
  const [bu, bb] = await Promise.all([ru ? refBitmap(ru) : null, rb ? refBitmap(rb) : null]);
  if (token !== composeToken) return;
  let lu = state.showUnderwear ? bu : null, lb = state.showBra ? bb : null;
  if (state.tintMatch) {
    if (lu) lu = tinted(ru, bu, tintFactor(state.colors));
    if (lb) lb = tinted(rb, bb, tintFactor(braColors()));
  }
  // skip the texture upload when the matched view is unchanged
  const key = [ru?.name, rb?.name, state.showUnderwear, state.showBra, state.tintMatch, lu && tintFactor(state.colors).join(), lb && tintFactor(braColors()).join(), state.skin.join()].join('|');
  if (key !== lastMatchKey) {
    viewers[1].setBodyLayers([skinBody, lu, lb]);
    lastMatchKey = key;
  }
  const parts = [];
  if (ru && state.showUnderwear) parts.push(`${ru.name} <small>${Math.round(mu.score * 100)}%</small>`);
  if (rb && state.showBra) parts.push(`${rb.name} <small>${Math.round(mb.score * 100)}%</small>`);
  $('#matchName').innerHTML = parts.join(' + ') || '—';
}

function drawPreview() {
  const c = $('#preview');
  const ctx = c.getContext('2d');
  const bra = state.tab === 'bra';
  const { x, y, w, h } = bra ? BRA_RECT : MATCH_RECT;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.globalAlpha = 1;
  ctx.drawImage(skinBody, x, y, w, h, 0, 0, c.width, c.height);
  ctx.drawImage(bra ? braCanvas : genCanvas, x, y, w, h, 0, 0, c.width, c.height);
}

/* ------------------------------------------------------------------ */
/* export                                                              */
/* ------------------------------------------------------------------ */

async function exportPng(which = 'underwear') {
  const bra = which === 'bra';
  const blob = await new Promise((res) => (bra ? braCanvas : genCanvas).toBlob(res, 'image/png'));
  const camel = (state.cut || 'Underwear').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').map((w) => w[0].toUpperCase() + w.slice(1)).join('');
  const name = bra ? `Bra_${hex8(state.bra.seed)}.png` : `${camel}_${hex8(state.design.seed)}.png`;
  if (window.desktop?.savePng) {
    const r = await window.desktop.savePng(name, await blob.arrayBuffer());
    if (r.saved) toast(`Saved ${r.filePath}`);
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`Downloaded ${name}`);
  }
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 3200);
}

/* ------------------------------------------------------------------ */
/* panel                                                               */
/* ------------------------------------------------------------------ */

let regenQueued = null;
function queueRegen(which = 'underwear') {
  if (regenQueued) { if (regenQueued !== which) regenQueued = 'both'; return; }
  regenQueued = which;
  requestAnimationFrame(() => {
    const w = regenQueued;
    regenQueued = null;
    regenerate(w, { immediateMatch: false });
  });
}

function lockButton(key, onToggle) {
  const b = document.createElement('button');
  b.className = 'lock';
  b.title = 'Keep this value when randomizing';
  b.innerHTML = '<span class="ico"></span>';
  b.addEventListener('click', () => {
    const on = !b.classList.contains('on');
    b.classList.toggle('on', on);
    onToggle(on);
  });
  return b;
}

function sliderRow({ key, label, lo, hi }, get, set, min = 0, max = 1, step = 0.001, fmt, piece = 'underwear') {
  const row = document.createElement('div');
  row.className = 'row';
  row.innerHTML = `
    <div class="row-head"><label>${label}</label><span class="val"></span></div>
    <input type="range" min="${min}" max="${max}" step="${step}">
    ${lo ? `<div class="ends"><span>${lo}</span><span>${hi}</span></div>` : ''}`;
  const input = row.querySelector('input');
  const val = row.querySelector('.val');
  const show = () => (val.textContent = fmt ? fmt(+input.value) : Math.round(+input.value * 100));
  input.addEventListener('input', () => {
    set(+input.value);
    show();
    queueRegen(piece);
  });
  row._sync = () => {
    input.value = get();
    show();
  };
  return row;
}

const syncers = [];

function buildPanel() {
  const shape = $('#shape');
  for (const s of SLIDERS) {
    const row = sliderRow(s, () => state.design[s.key], (v) => (state.design[s.key] = v));
    row.querySelector('.row-head').prepend(lockButton(s.key, (on) => (on ? state.locks.add(s.key) : state.locks.delete(s.key))));
    shape.appendChild(row);
    syncers.push(row._sync);
  }

  // trim / waistband
  const det = $('#details');
  const toggleRow = (label, lockKey, getOn, setOn, sliderCfg) => {
    const wrap = document.createElement('div');
    wrap.className = 'row';
    const head = document.createElement('div');
    head.className = 'row-head';
    head.appendChild(lockButton(lockKey, (on) => (on ? state.locks.add(lockKey) : state.locks.delete(lockKey))));
    const lab = document.createElement('label');
    lab.className = 'check';
    lab.innerHTML = `<input type="checkbox"> ${label}`;
    const cb = lab.querySelector('input');
    cb.addEventListener('change', () => {
      setOn(cb.checked);
      wrap.classList.toggle('off', !cb.checked);
      queueRegen();
    });
    head.appendChild(lab);
    wrap.appendChild(head);
    const sl = sliderRow(sliderCfg.cfg, sliderCfg.get, sliderCfg.set, sliderCfg.min, sliderCfg.max, sliderCfg.step, (v) => `${v.toFixed(1)} px`);
    sl.classList.add('sub');
    wrap.appendChild(sl);
    syncers.push(() => {
      cb.checked = getOn();
      wrap.classList.toggle('off', !cb.checked);
      sl._sync();
    });
    return wrap;
  };
  det.appendChild(toggleRow('Trim (leg openings & top)', 'trim', () => state.design.trim.on, (v) => (state.design.trim.on = v), {
    cfg: { label: 'Trim thickness' }, get: () => state.design.trim.width, set: (v) => (state.design.trim.width = v), min: 2, max: 14, step: 0.5,
  }));
  det.appendChild(toggleRow('Waistband', 'waistband', () => state.design.waistband.on, (v) => (state.design.waistband.on = v), {
    cfg: { label: 'Waistband thickness' }, get: () => state.design.waistband.width, set: (v) => (state.design.waistband.width = v), min: 6, max: 44, step: 0.5,
  }));

  // outer trim (lace)
  const lace = document.createElement('div');
  lace.className = 'row';
  const lh = document.createElement('div');
  lh.className = 'row-head';
  lh.appendChild(lockButton('lace', (on) => (on ? state.locks.add('lace') : state.locks.delete('lace'))));
  const ll = document.createElement('label');
  ll.className = 'check';
  ll.innerHTML = '<input type="checkbox"> Outer trim (lace)';
  const lcb = ll.querySelector('input');
  lcb.addEventListener('change', () => { state.design.lace.on = lcb.checked; lace.classList.toggle('off', !lcb.checked); queueRegen(); });
  lh.appendChild(ll);
  lace.appendChild(lh);
  const lsub = document.createElement('div');
  lsub.className = 'row sub';
  const sel = document.createElement('select');
  LACE_STYLES.forEach((n, i) => sel.insertAdjacentHTML('beforeend', `<option value="${i}">${n}</option>`));
  sel.addEventListener('change', () => { state.design.lace.style = +sel.value; queueRegen(); });
  lsub.insertAdjacentHTML('beforeend', '<div class="row-head"><label>Style</label></div>');
  lsub.appendChild(sel);
  const where = document.createElement('div');
  where.className = 'seam-grid flush';
  for (const [k, label] of [['legs', 'Leg openings'], ['waist', 'Waist']]) {
    const l = document.createElement('label');
    l.className = 'check';
    l.innerHTML = `<input type="checkbox"> ${label}`;
    const cb = l.querySelector('input');
    cb.addEventListener('change', () => { state.design.lace[k] = cb.checked; queueRegen(); });
    syncers.push(() => (cb.checked = state.design.lace[k]));
    where.appendChild(l);
  }
  lsub.appendChild(where);
  lace.appendChild(lsub);
  for (const [cfg, key, min, max, step, fmt] of [
    [{ label: 'Lace depth' }, 'width', 6, 40, 0.5, (v) => `${v.toFixed(1)} px`],
    [{ label: 'Pattern scale', lo: 'fine', hi: 'bold' }, 'scale', 0.5, 2, 0.01, (v) => `${v.toFixed(2)}×`],
  ]) {
    const r = sliderRow(cfg, () => state.design.lace[key], (v) => (state.design.lace[key] = v), min, max, step, fmt);
    r.classList.add('sub');
    lace.appendChild(r);
    syncers.push(r._sync);
  }
  syncers.push(() => { lcb.checked = state.design.lace.on; lace.classList.toggle('off', !lcb.checked); sel.value = state.design.lace.style; });
  det.appendChild(lace);

  // seams
  const seams = document.createElement('div');
  seams.className = 'row';
  const sh = document.createElement('div');
  sh.className = 'row-head';
  sh.appendChild(lockButton('seams', (on) => (on ? state.locks.add('seams') : state.locks.delete('seams'))));
  sh.insertAdjacentHTML('beforeend', '<label>Faux seams</label>');
  seams.appendChild(sh);
  const grid = document.createElement('div');
  grid.className = 'seam-grid';
  for (const [k, label] of [['front', 'Front panel'], ['gusset', 'Gusset'], ['rear', 'Rear panel'], ['side', 'Hip']]) {
    const l = document.createElement('label');
    l.className = 'check';
    l.innerHTML = `<input type="checkbox"> ${label}`;
    const cb = l.querySelector('input');
    cb.addEventListener('change', () => {
      state.design.seams[k] = cb.checked;
      queueRegen();
    });
    syncers.push(() => (cb.checked = state.design.seams[k]));
    grid.appendChild(l);
  }
  seams.appendChild(grid);
  for (const [cfg, key, min, max, step, fmt] of [
    [{ label: 'Seam thickness' }, 'width', 1.5, 7, 0.25, (v) => `${v.toFixed(1)} px`],
    [{ label: 'Front seam position', lo: 'centre', hi: 'hip' }, 'frontPos', 0, 1, 0.001],
    [{ label: 'Gusset seam height', lo: 'low', hi: 'high' }, 'gussetPos', 0, 1, 0.001],
    [{ label: 'Rear seam position', lo: 'seam', hi: 'apex' }, 'rearPos', 0, 1, 0.001],
  ]) {
    const r = sliderRow(cfg, () => state.design.seams[key], (v) => (state.design.seams[key] = v), min, max, step, fmt);
    r.classList.add('sub');
    seams.appendChild(r);
    syncers.push(r._sync);
  }
  det.appendChild(seams);

  // print
  const pr = document.createElement('div');
  pr.className = 'row';
  const ph = document.createElement('div');
  ph.className = 'row-head';
  ph.appendChild(lockButton('print', (on) => (on ? state.locks.add('print') : state.locks.delete('print'))));
  const pl = document.createElement('label');
  pl.className = 'check';
  pl.innerHTML = '<input type="checkbox"> Print';
  const pcb = pl.querySelector('input');
  pcb.addEventListener('change', () => { state.design.print.on = pcb.checked; pr.classList.toggle('off', !pcb.checked); queueRegen(); });
  ph.appendChild(pl);
  pr.appendChild(ph);
  const psub = document.createElement('div');
  psub.className = 'row sub';
  const psel = document.createElement('select');
  psel.id = 'printSelect';
  psel.addEventListener('change', () => { state.design.print.pick = (+psel.value + 0.5) / Math.max(1, prints.length); queueRegen(); });
  psub.insertAdjacentHTML('beforeend', '<div class="row-head"><label>Pattern</label></div>');
  psub.appendChild(psel);
  const pchecks = document.createElement('div');
  pchecks.className = 'seam-grid flush';
  for (const [k, label] of [['tonal', 'Tonal (shades of the fabric)'], ['swap', 'Swap print colors']]) {
    const l = document.createElement('label');
    l.className = 'check';
    l.innerHTML = `<input type="checkbox"> ${label}`;
    const cb = l.querySelector('input');
    cb.addEventListener('change', () => { state.design.print[k] = cb.checked; queueRegen(); });
    syncers.push(() => (cb.checked = !!state.design.print[k]));
    pchecks.appendChild(l);
  }
  psub.appendChild(pchecks);
  pr.appendChild(psub);
  for (const [cfg, key, min, max, step, fmt] of [
    [{ label: 'Print scale', lo: 'small', hi: 'large' }, 'scale', 0.15, 1.5, 0.01, (v) => `${v.toFixed(2)}×`],
    [{ label: 'Offset across', lo: '', hi: '' }, 'ox', 0, 1, 0.001],
    [{ label: 'Offset down', lo: '', hi: '' }, 'oy', 0, 1, 0.001],
    [{ label: 'Texture strength', lo: 'subtle', hi: 'strong' }, 'strength', 0, 1, 0.001],
  ]) {
    const r = sliderRow(cfg, () => state.design.print[key], (v) => (state.design.print[key] = v), min, max, step, fmt);
    r.classList.add('sub');
    pr.appendChild(r);
    syncers.push(r._sync);
  }
  const pbtn = document.createElement('div');
  pbtn.className = 'btns';
  pbtn.innerHTML = '<button id="addPrints">Add prints…</button><button id="openPrints">Open prints folder</button>';
  pr.appendChild(pbtn);
  syncers.push(() => {
    pcb.checked = state.design.print.on;
    pr.classList.toggle('off', !pcb.checked);
    psel.value = String(Math.min(prints.length - 1, Math.floor(state.design.print.pick * prints.length)));
  });
  det.appendChild(pr);
  pbtn.querySelector('#addPrints').addEventListener('click', () => addToLibrary('prints'));
  pbtn.querySelector('#openPrints').addEventListener('click', () => window.desktop?.openAssetFolder?.('prints'));

  // palette source / swatches
  $('#paletteSource').addEventListener('change', (e) => (state.paletteSource = e.target.value));
  $('#addSwatches').addEventListener('click', () => addToLibrary('swatches'));
  $('#openSwatches').addEventListener('click', () => window.desktop?.openAssetFolder?.('swatches'));
  syncers.push(() => {
    const n = state.colors?.names;
    $('#swatchNames').textContent = n ? `Swatches: ${n.base} · ${n.accent}${n.lace && n.lace !== n.accent ? ' · ' + n.lace : ''}` : 'Generated colors';
  });

  // colours
  for (const [id, key] of [['#cBase', 'base'], ['#cAccent', 'accent'], ['#cSeam', 'seam'], ['#cLace', 'lace']]) {
    $(id).addEventListener('input', (e) => {
      state.colors[key] = hexToRgb(e.target.value);
      delete state.colors.names;
      if (key === 'lace') {
        const v = state.colors.lace;
        state.colors.laceShade = v.map((c) => Math.round(c * 0.8));
      }
      queueRegen('underwear');
    });
    syncers.push(() => ($(id).value = rgbToHex(state.colors[key])));
  }
  $('#shuffleColors').addEventListener('click', () => {
    const rnd = mulberry32(newSeed());
    state.colors = paletteFrom(rnd);
    syncPanel();
    regenerate('underwear');
  });
  $('#lockColors').addEventListener('click', (e) => {
    state.colorsLocked = !state.colorsLocked;
    e.currentTarget.classList.toggle('on', state.colorsLocked);
  });
  $('#cSkin').addEventListener('input', (e) => {
    state.skin = hexToRgb(e.target.value);
    applySkin();
    compose();
    drawPreview();
  });
  syncers.push(() => ($('#cSkin').value = rgbToHex(state.skin)));
  $('#newSkin').addEventListener('click', () => {
    state.skin = randomSkinTone(mulberry32(newSeed()));
    syncPanel();
    applySkin();
    compose();
    drawPreview();
  });
  $('#lockSkin').addEventListener('click', (e) => {
    state.skinLocked = !state.skinLocked;
    e.currentTarget.classList.toggle('on', state.skinLocked);
  });

  // model options
  $('#optBra').addEventListener('change', (e) => { state.showBra = e.target.checked; compose(); });
  $('#optUnderwear').addEventListener('change', (e) => { state.showUnderwear = e.target.checked; compose(); });
  $('#optTail').addEventListener('change', (e) => { state.showTail = e.target.checked; viewers.forEach((v) => v.setTailVisible(state.showTail)); });
  $('#optTint').addEventListener('change', (e) => { state.tintMatch = e.target.checked; compose(); });
  $('#optLink').addEventListener('change', (e) => {
    state.linkCams = e.target.checked;
    if (state.linkCams) viewers[1].copyCameraFrom(viewers[0]);
  });

  // camera buttons
  document.querySelectorAll('[data-view]').forEach((b) =>
    b.addEventListener('click', () => {
      const idx = +b.closest('.view').dataset.index;
      const targets = state.linkCams ? viewers : [viewers[idx]];
      targets.forEach((v) => v.setView(b.dataset.view));
    }),
  );

  $('#btnRandom').addEventListener('click', randomize);
  $('#btnExport').addEventListener('click', () => exportPng('underwear'));
  $('#btnExportBra').addEventListener('click', () => exportPng('bra'));
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
    if (e.target.tagName === 'SELECT') return;
    if (e.code === 'Space' || e.code === 'KeyR') { e.preventDefault(); randomize(); }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); exportPng(state.tab); }
  });

  // tabs + whole-piece locks
  document.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      state.tab = t.dataset.tab;
      document.querySelectorAll('.tab').forEach((o) => o.classList.toggle('on', o === t));
      $('#tab-underwear').hidden = state.tab !== 'underwear';
      $('#tab-bra').hidden = state.tab !== 'bra';
      $('#texLabel').textContent = `(${state.tab})`;
      $('#matchKind').textContent = state.tab;
      renderMatchList();
      drawPreview();
    }),
  );
  $('#lockUnderwear').addEventListener('click', (e) => { state.keepUnderwear = !state.keepUnderwear; e.currentTarget.classList.toggle('on', state.keepUnderwear); });
  $('#lockBra').addEventListener('click', (e) => { state.keepBra = !state.keepBra; e.currentTarget.classList.toggle('on', state.keepBra); });

  buildBraPanel();
}

function checkRow(label, lockSet, lockKey, getOn, setOn, piece, extra = []) {
  const wrap = document.createElement('div');
  wrap.className = 'row';
  const head = document.createElement('div');
  head.className = 'row-head';
  head.appendChild(lockButton(lockKey, (on) => (on ? lockSet.add(lockKey) : lockSet.delete(lockKey))));
  const lab = document.createElement('label');
  lab.className = 'check';
  lab.innerHTML = `<input type="checkbox"> ${label}`;
  const cb = lab.querySelector('input');
  cb.addEventListener('change', () => { setOn(cb.checked); wrap.classList.toggle('off', !cb.checked); queueRegen(piece); });
  head.appendChild(lab);
  wrap.appendChild(head);
  for (const el of extra) { el.classList.add('sub'); wrap.appendChild(el); }
  syncers.push(() => { cb.checked = getOn(); wrap.classList.toggle('off', !cb.checked); });
  return wrap;
}

function buildBraPanel() {
  const B = () => state.bra;
  const shape = $('#braShape');
  for (const s of BRA_SLIDERS) {
    const row = sliderRow(s, () => B()[s.key], (v) => (B()[s.key] = v), 0, 1, 0.001, undefined, 'bra');
    row.querySelector('.row-head').prepend(lockButton(s.key, (on) => (on ? state.braLocks.add(s.key) : state.braLocks.delete(s.key))));
    shape.appendChild(row);
    syncers.push(row._sync);
  }
  const det = $('#braDetails');
  const px = (v) => `${v.toFixed(1)} px`;
  const sl = (cfg, get, set, min, max, step, fmt) => {
    const r = sliderRow(cfg, get, set, min, max, step, fmt, 'bra');
    syncers.push(r._sync);
    return r;
  };

  // straps
  const straps = document.createElement('div');
  straps.className = 'row';
  const sh = document.createElement('div');
  sh.className = 'row-head';
  sh.appendChild(lockButton('straps', (on) => (on ? state.braLocks.add('straps') : state.braLocks.delete('straps'))));
  sh.insertAdjacentHTML('beforeend', '<label>Straps</label>');
  straps.appendChild(sh);
  const sel = document.createElement('select');
  for (const [v, n] of [['classic', 'Classic'], ['racer', 'Racerback'], ['none', 'Strapless']]) sel.insertAdjacentHTML('beforeend', `<option value="${v}">${n}</option>`);
  sel.addEventListener('change', () => { B().straps.style = sel.value; queueRegen('bra'); });
  syncers.push(() => (sel.value = B().straps.style));
  const selWrap = document.createElement('div');
  selWrap.className = 'row sub';
  selWrap.appendChild(sel);
  straps.appendChild(selWrap);
  const sw = sl({ label: 'Strap width' }, () => B().straps.width, (v) => (B().straps.width = v), 4, 30, 0.5, px);
  sw.classList.add('sub');
  straps.appendChild(sw);
  det.appendChild(straps);

  det.appendChild(checkRow('Trim (neckline & band)', state.braLocks, 'trim', () => B().trim.on, (v) => (B().trim.on = v), 'bra',
    [sl({ label: 'Trim thickness' }, () => B().trim.width, (v) => (B().trim.width = v), 2, 12, 0.5, px)]));
  det.appendChild(checkRow('Band & straps in trim color', state.braLocks, 'bandAccent', () => B().bandAccent.on, (v) => (B().bandAccent.on = v), 'bra'));

  // lace
  const lsel = document.createElement('select');
  LACE_STYLES.forEach((n, i) => lsel.insertAdjacentHTML('beforeend', `<option value="${i}">${n}</option>`));
  lsel.addEventListener('change', () => { B().lace.style = +lsel.value; queueRegen('bra'); });
  syncers.push(() => (lsel.value = B().lace.style));
  const lselWrap = document.createElement('div');
  lselWrap.appendChild(lsel);
  const where = document.createElement('div');
  where.className = 'seam-grid flush';
  for (const [k, label] of [['neckline', 'Neckline'], ['band', 'Band']]) {
    const l = document.createElement('label');
    l.className = 'check';
    l.innerHTML = `<input type="checkbox"> ${label}`;
    const cb = l.querySelector('input');
    cb.addEventListener('change', () => { B().lace[k] = cb.checked; queueRegen('bra'); });
    syncers.push(() => (cb.checked = B().lace[k]));
    where.appendChild(l);
  }
  lselWrap.appendChild(where);
  det.appendChild(checkRow('Outer trim (lace)', state.braLocks, 'lace', () => B().lace.on, (v) => (B().lace.on = v), 'bra', [
    lselWrap,
    sl({ label: 'Lace depth' }, () => B().lace.width, (v) => (B().lace.width = v), 6, 36, 0.5, px),
    sl({ label: 'Pattern scale', lo: 'fine', hi: 'bold' }, () => B().lace.scale, (v) => (B().lace.scale = v), 0.5, 2, 0.01, (v) => `${v.toFixed(2)}×`),
  ]));

  // seams
  const seams = document.createElement('div');
  seams.className = 'row';
  const seh = document.createElement('div');
  seh.className = 'row-head';
  seh.appendChild(lockButton('seams', (on) => (on ? state.braLocks.add('seams') : state.braLocks.delete('seams'))));
  seh.insertAdjacentHTML('beforeend', '<label>Faux seams</label>');
  seams.appendChild(seh);
  const grid = document.createElement('div');
  grid.className = 'seam-grid';
  for (const [k, label] of [['underwire', 'Underwire'], ['vertical', 'Cup (vertical)'], ['horizontal', 'Cup (across)']]) {
    const l = document.createElement('label');
    l.className = 'check';
    l.innerHTML = `<input type="checkbox"> ${label}`;
    const cb = l.querySelector('input');
    cb.addEventListener('change', () => { B().seams[k] = cb.checked; queueRegen('bra'); });
    syncers.push(() => (cb.checked = B().seams[k]));
    grid.appendChild(l);
  }
  seams.appendChild(grid);
  for (const [cfg, key, min, max, step, fmt] of [
    [{ label: 'Seam thickness' }, 'width', 1.5, 7, 0.25, px],
    [{ label: 'Vertical seam position', lo: 'inner', hi: 'outer' }, 'vPos', 0, 1, 0.001],
    [{ label: 'Across seam height', lo: 'high', hi: 'low' }, 'hPos', 0, 1, 0.001],
  ]) {
    const r = sl(cfg, () => B().seams[key], (v) => (B().seams[key] = v), min, max, step, fmt);
    r.classList.add('sub');
    seams.appendChild(r);
  }
  det.appendChild(seams);

  // colours
  const syncMatch = () => $('#braColorRow').classList.toggle('disabled', state.braMatchColors);
  $('#braMatch').addEventListener('change', (e) => { state.braMatchColors = e.target.checked; syncMatch(); syncPanel(); regenerate('bra'); });
  for (const [id, key] of [['#bBase', 'base'], ['#bAccent', 'accent'], ['#bSeam', 'seam'], ['#bLace', 'lace']]) {
    $(id).addEventListener('input', (e) => {
      state.braColors[key] = hexToRgb(e.target.value);
      if (key === 'lace') state.braColors.laceShade = state.braColors.lace.map((c) => Math.round(c * 0.8));
      queueRegen('bra');
    });
    syncers.push(() => ($(id).value = rgbToHex(braColors()[key])));
  }
  syncers.push(syncMatch);
  $('#shuffleBraColors').addEventListener('click', () => {
    state.braColors = paletteFrom(mulberry32(newSeed()));
    syncPanel();
    regenerate('bra');
  });
  $('#lockBraColors').addEventListener('click', (e) => {
    state.braColorsLocked = !state.braColorsLocked;
    e.currentTarget.classList.toggle('on', state.braColorsLocked);
  });
}

function syncPanel() {
  for (const s of syncers) s();
}

function renderMatchList() {
  const ul = $('#matches');
  ul.innerHTML = '';
  const bra = state.tab === 'bra';
  const list = bra ? state.braMatches : state.matches;
  const src = bra ? braRefs : refs;
  list.forEach((m, k) => {
    const li = document.createElement('li');
    li.className = k === (bra ? state.braMatchIndex : state.matchIndex) ? 'on' : '';
    li.innerHTML = `<span>${src[m.i].name}</span><b>${Math.round(m.score * 100)}%</b>`;
    li.addEventListener('click', () => {
      if (bra) state.braMatchIndex = k; else state.matchIndex = k;
      renderMatchList();
      compose();
    });
    ul.appendChild(li);
  });
}

boot().catch((e) => {
  console.error(e);
  status('Error: ' + e.message);
  const l = $('#loading');
  if (l) l.querySelector('p').textContent = 'Failed to start: ' + e.message;
});

// exposed for automated checks
window.__designer = { get uv() { return uv; }, state, get braCanvas() { return braCanvas; }, randomize, regenerate, exportPng, get genCanvas() { return genCanvas; }, get viewers() { return viewers; } };
