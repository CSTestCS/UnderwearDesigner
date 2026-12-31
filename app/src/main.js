import { Viewer } from './viewer.js';
import {
  UVLayout, randomDesign, renderDesign, coverageMask, similarity, mulberry32, SHAPE_KEYS, MATCH_RECT, LACE_STYLES,
} from './generator.js';
import {
  randomBaseColor, accentFor, seamFor, randomSkinTone, rgbToHex, hexToRgb, laceFor,
} from './color.js';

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
  design: null,
  colors: null,
  skin: null,
  locks: new Set(),
  colorsLocked: false,
  skinLocked: false,
  showBra: true,
  showTail: false,
  tintMatch: true,
  linkCams: true,
  matchIndex: 0,
  matches: [],
};

const SLIDERS = [
  { key: 'crotch', label: 'Crotch coverage', lo: 'narrow', hi: 'wide' },
  { key: 'rear', label: 'Rear coverage', lo: 'cheeky', hi: 'full' },
  { key: 'rise', label: 'Rise', lo: 'low', hi: 'high' },
  { key: 'legShape', label: 'Leg opening shape', lo: 'flat', hi: 'high arch' },
  { key: 'legShift', label: 'Leg opening shift', lo: 'front', hi: 'back' },
  { key: 'straightness', label: 'Waistband straightness', lo: 'follows curve', hi: 'straight' },
];

let uv, bra, viewers, refs = [], genCanvas, braTinted, skinBody, skinFace, skinBase, refTintCanvas;

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

async function boot() {
  buildPanel();
  status('Loading model…');
  const [vrmBuf, island, allowed, braImg, refList, remap] = await Promise.all([
    fetchBuf(ASSETS + 'model.vrm'),
    loadBitmap(ASSETS + 'uv_island.png'),
    loadBitmap(ASSETS + 'uv_allowed.png'),
    loadBitmap(ASSETS + 'bra.png'),
    fetch('dist/references.json').then((r) => r.json()),
    fetchBuf(ASSETS + 'leg_remap.bin'),
  ]);
  const islandC = toCanvas(island);
  uv = new UVLayout(islandC.getContext('2d').getImageData(0, 0, 2048, 2048), toCanvas(allowed), remap);
  bra = braImg;
  genCanvas = canvas();
  braTinted = canvas();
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

  status('Indexing your reference textures…');
  refs = await loadReferences(refList);

  randomize();
  status('');
  $('#loading').remove();
}

async function loadReferences(list) {
  const out = [];
  let i = 0;
  for (const r of list) {
    i++;
    status(`Indexing your reference textures… ${i}/${list.length}`);
    try {
      const resp = await fetch(ASSETS + 'references/' + encodeURIComponent(r.file));
      const blob = await resp.blob();
      const bmp = await createImageBitmap(blob);
      if (bmp.width !== 2048 || bmp.height !== 2048) { bmp.close(); continue; }
      const mask = coverageMask(bmp);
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

function randomize() {
  const seed = newSeed();
  const keep = {};
  for (const k of state.locks) keep[k] = state.design?.[k];
  state.design = randomDesign(seed, keep);
  const rnd = mulberry32(seed ^ 0x5bd1e995);
  if (!state.colorsLocked || !state.colors) {
    const base = randomBaseColor(rnd).rgb;
    state.colors = { base, accent: accentFor(base, rnd), seam: seamFor(base), ...laceFor(base, rnd) };
  }
  if (!state.skinLocked || !state.skin) state.skin = randomSkinTone(rnd);
  syncPanel();
  applySkin();
  regenerate();
}

function regenerate() {
  const t0 = performance.now();
  renderDesign(state.design, state.colors, uv, genCanvas);
  tintBra();
  findMatches();
  compose();
  drawPreview();
  $('#seed').textContent = `#${state.design.seed.toString(16).toUpperCase().padStart(8, '0')}`;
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

// the supplied bra is flat navy with darker details: tint by luminance ratio
const NAVY = [27, 42, 52];
function tintBra() {
  const f = state.colors.base.map((v, i) => Math.max(v, 6) / NAVY[i]);
  recolorMultiply(bra, braTinted, f);
}

function findMatches() {
  const m = coverageMask(genCanvas);
  state.matches = refs
    .map((r, i) => ({ i, score: similarity(m, r.mask) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  state.matchIndex = 0;
  renderMatchList();
}

async function refBitmap(r) {
  if (!r.bitmap) r.bitmap = await createImageBitmap(r.blob);
  return r.bitmap;
}

let composeToken = 0;
async function compose() {
  const token = ++composeToken;
  const braLayer = state.showBra ? braTinted : null;
  viewers[0].setBodyLayers([skinBody, genCanvas, braLayer]);
  const best = state.matches[state.matchIndex];
  if (!best) {
    viewers[1].setBodyLayers([skinBody, braLayer]);
    return;
  }
  const r = refs[best.i];
  const bmp = await refBitmap(r);
  if (token !== composeToken) return;
  let layer = bmp;
  if (state.tintMatch) {
    const f = state.colors.base.map((v, i) => Math.max(v, 6) / NAVY[i]);
    layer = recolorMultiply(bmp, refTintCanvas, f);
  }
  viewers[1].setBodyLayers([skinBody, layer, braLayer]);
  $('#matchName').textContent = r.name;
  $('#matchScore').textContent = `${Math.round(best.score * 100)}% shape overlap`;
}

function drawPreview() {
  const c = $('#preview');
  const ctx = c.getContext('2d');
  const { x, y, w, h } = MATCH_RECT;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.globalAlpha = 1;
  ctx.drawImage(skinBody, x, y, w, h, 0, 0, c.width, c.height);
  ctx.drawImage(genCanvas, x, y, w, h, 0, 0, c.width, c.height);
}

/* ------------------------------------------------------------------ */
/* export                                                              */
/* ------------------------------------------------------------------ */

async function exportPng() {
  const blob = await new Promise((res) => genCanvas.toBlob(res, 'image/png'));
  const name = `Underwear_${state.design.seed.toString(16).toUpperCase().padStart(8, '0')}.png`;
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

let regenQueued = false;
function queueRegen() {
  if (regenQueued) return;
  regenQueued = true;
  requestAnimationFrame(() => {
    regenQueued = false;
    regenerate();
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

function sliderRow({ key, label, lo, hi }, get, set, min = 0, max = 1, step = 0.001, fmt) {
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
    queueRegen();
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

  // colours
  for (const [id, key] of [['#cBase', 'base'], ['#cAccent', 'accent'], ['#cSeam', 'seam'], ['#cLace', 'lace']]) {
    $(id).addEventListener('input', (e) => {
      state.colors[key] = hexToRgb(e.target.value);
      if (key === 'lace') {
        const v = state.colors.lace;
        state.colors.laceShade = v.map((c) => Math.round(c * 0.8));
      }
      if (key === 'base') {
        compose();
      }
      queueRegen();
    });
    syncers.push(() => ($(id).value = rgbToHex(state.colors[key])));
  }
  $('#shuffleColors').addEventListener('click', () => {
    const rnd = mulberry32(newSeed());
    const base = randomBaseColor(rnd).rgb;
    state.colors = { base, accent: accentFor(base, rnd), seam: seamFor(base), ...laceFor(base, rnd) };
    syncPanel();
    regenerate();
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
  $('#btnExport').addEventListener('click', exportPng);
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
    if (e.code === 'Space' || e.code === 'KeyR') { e.preventDefault(); randomize(); }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); exportPng(); }
  });
}

function syncPanel() {
  for (const s of syncers) s();
}

function renderMatchList() {
  const ul = $('#matches');
  ul.innerHTML = '';
  state.matches.forEach((m, k) => {
    const li = document.createElement('li');
    li.className = k === state.matchIndex ? 'on' : '';
    li.innerHTML = `<span>${refs[m.i].name}</span><b>${Math.round(m.score * 100)}%</b>`;
    li.addEventListener('click', () => {
      state.matchIndex = k;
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
window.__designer = { state, randomize, regenerate, exportPng, get genCanvas() { return genCanvas; }, get viewers() { return viewers; } };
