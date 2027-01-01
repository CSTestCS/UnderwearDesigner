/*
 * Fabric prints.  A print texture is only used as a mask: its own colours are
 * thrown away and replaced by the garment's palette, so every print takes the
 * colours of the underwear.
 *
 *  - flat prints (a few flat colours, e.g. the floral, stripes, leopard): every
 *    distinct colour becomes a layer.  A transparent background, or the dominant
 *    colour of an opaque print, stays the fabric colour; the other layers, from
 *    lightest to darkest, take the accent and the seam colours.
 *  - textures (many tones, e.g. heather): the tones lighten and darken the fabric
 *    colour around its own value.
 *
 * Prints tile straight across the garment (not mirrored) with a random scale and
 * offset.  The scale is snapped so a whole number of tiles spans the island from
 * back seam to back seam, so the pattern still meets itself at the butt seam.
 */
import { contrastOn } from './color.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Analyse a print image once: returns { name, kind, w, h, layers: [canvas] }. */
export function preparePrint(img, name) {
  const w = img.width, h = img.height;
  const src = canvasOf(w, h);
  const sctx = src.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(img, 0, 0);
  const d = sctx.getImageData(0, 0, w, h).data;
  const n = w * h;
  const counts = new Map();
  let opaque = 0;
  for (let i = 0; i < n; i++) {
    if (d[i * 4 + 3] < 128) continue;
    opaque++;
    const k = ((d[i * 4] >> 3) << 10) | ((d[i * 4 + 1] >> 3) << 5) | (d[i * 4 + 2] >> 3);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  // ignore stray anti-aliasing colours
  const major = [...counts.entries()].filter(([, c]) => c > n * 0.002).sort((a, b) => b[1] - a[1]);
  const lum = (k) => 0.3 * ((k >> 10) & 31) + 0.59 * ((k >> 5) & 31) + 0.11 * (k & 31);
  const mk = () => {
    const c = canvasOf(w, h);
    return { c, ctx: c.getContext('2d'), img: c.getContext('2d').createImageData(w, h) };
  };

  if (major.length > 8) {
    // texture: luminance deviation around the mean
    let sum = 0, sq = 0;
    for (let i = 0; i < n; i++) {
      const l = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2];
      sum += l;
      sq += l * l;
    }
    const mean = sum / n, sd = Math.sqrt(Math.max(1, sq / n - mean * mean));
    const L = mk(), D = mk();
    const ld = L.img.data, dd = D.img.data;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const l = 0.3 * d[o] + 0.59 * d[o + 1] + 0.11 * d[o + 2];
      const z = clamp((l - mean) / (2.5 * sd), -1, 1) * (d[o + 3] / 255);
      ld[o] = ld[o + 1] = ld[o + 2] = 255;
      if (z > 0) ld[o + 3] = z * 255; else dd[o + 3] = -z * 255;
    }
    L.ctx.putImageData(L.img, 0, 0);
    D.ctx.putImageData(D.img, 0, 0);
    return { name, kind: 'texture', w, h, layers: [L.c, D.c] };
  }

  // flat print: one mask per colour; the background stays the fabric colour
  let keys = major.map(([k]) => k);
  if (opaque > n * 0.98 && keys.length > 1) keys = keys.slice(1);
  keys.sort((a, b) => lum(b) - lum(a));
  keys = keys.slice(0, 3);
  const layers = keys.map(() => mk());
  const kr = keys.map((k) => ((k >> 10) & 31) << 3), kg = keys.map((k) => ((k >> 5) & 31) << 3), kb = keys.map((k) => (k & 31) << 3);
  const outs = layers.map((l) => l.img.data);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (d[o + 3] < 8) continue;
    const r = d[o], g = d[o + 1], b = d[o + 2];
    let best = -1, bd = 1e9;
    for (let j = 0; j < keys.length; j++) {
      const dr = r - kr[j], dg = g - kg[j], db = b - kb[j];
      const e = dr * dr + dg * dg + db * db;
      if (e < bd) { bd = e; best = j; }
    }
    // pixels nearer the dropped background colour stay fabric
    if (best >= 0 && bd < 60 * 60) {
      const t = outs[best];
      t[o] = t[o + 1] = t[o + 2] = 255;
      t[o + 3] = d[o + 3];
    }
  }
  layers.forEach((l) => l.ctx.putImageData(l.img, 0, 0));
  return { name, kind: 'flat', w, h, layers: layers.map((l) => l.c) };
}

const mixRgb = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const css = ([r, g, b]) => `rgb(${r},${g},${b})`;

let _pc, _lc;

/**
 * Paint print `pr` (from preparePrint) with settings `pp` onto ctx, clipped to
 * what is already painted (source-atop).  Tiled across the whole texture.
 */
export function drawPrint(ctx, pr, pp, colors, CX, TEX, HW) {
  _pc = _pc || canvasOf(TEX, TEX);
  _lc = _lc || canvasOf(TEX, TEX);
  const pctx = _pc.getContext('2d'), lctx = _lc.getContext('2d');
  pctx.setTransform(1, 0, 0, 1, 0, 0);
  pctx.clearRect(0, 0, TEX, TEX);
  const base = colors.base;
  const light = (0.3 * base[0] + 0.59 * base[1] + 0.11 * base[2]) / 255;
  // tones for the layers, from the garment palette
  let tones;
  if (pr.kind === 'texture') tones = [[255, 255, 255], [0, 0, 0]];
  else if (pp.tonal) {
    const t = light > 0.55 ? [0, 0, 0] : [255, 255, 255];
    tones = [mixRgb(base, t, 0.28), mixRgb(base, t, 0.5), mixRgb(base, t, 0.7)];
  } else {
    tones = [colors.accent, colors.seam, mixRgb(colors.seam, [0, 0, 0], 0.35)];
    if (pp.swap) tones = [tones[1], tones[0], tones[2]];
  }
  // logo prints (Signature) must read on the fabric: push tones off the base colour
  if (pr.logo && pr.kind !== 'texture') tones = tones.map((t) => contrastOn(t, base));
  const tile = Math.max(pr.w, pr.h);
  let s = (pp.scale * 1024) / tile;             // print size relative to a 1024px tile
  const span = 2 * HW;                          // seam to seam, around the body
  const k = Math.max(1, Math.round(span / (pr.w * s)));
  s = span / (k * pr.w);
  // fixed-size prints (Thatcher) keep one print pixel per texel, whole-pixel offsets
  if (pp.fixed) s = 1;
  const ox = pp.fixed ? Math.round(pp.ox * 64) : pp.ox * pr.w * s, oy = pp.fixed ? Math.round(pp.oy * 64) : pp.oy * pr.h * s;
  const m = new DOMMatrix().translate(CX - HW + ox, oy).scale(s);
  pr.layers.forEach((layer, i) => {
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.globalCompositeOperation = 'source-over';
    lctx.clearRect(0, 0, TEX, TEX);
    const pat = lctx.createPattern(layer, 'repeat');
    pat.setTransform(m);
    lctx.fillStyle = pat;
    lctx.imageSmoothingEnabled = !pp.fixed;
    lctx.fillRect(0, 0, TEX, TEX);
    lctx.globalCompositeOperation = 'source-in';
    lctx.fillStyle = css(tones[Math.min(i, tones.length - 1)]);
    lctx.fillRect(0, 0, TEX, TEX);
    pctx.globalAlpha = pr.kind === 'texture' ? lerp(0.25, 0.7, pp.strength ?? 0.5) * (i ? 1 : 0.8) : 1;
    pctx.drawImage(_lc, 0, 0);
  });
  pctx.globalAlpha = 1;
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.drawImage(_pc, 0, 0);
  ctx.restore();
}
