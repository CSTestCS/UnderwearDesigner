/*
 * Decals: small images (a bow, a logo) placed at spots that make sense on a
 * garment.  Like prints they take the garment's colours: the decal's own shading
 * (luminance) is kept and mapped onto a palette colour, so a white bow with grey
 * shading becomes e.g. an accent-coloured bow with darker shading.
 */

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
}

/** Crop to content and measure the decal once. */
export function prepareDecal(img, name) {
  const src = canvasOf(img.width, img.height);
  const sctx = src.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(img, 0, 0);
  const d = sctx.getImageData(0, 0, img.width, img.height).data;
  let x0 = img.width, y0 = img.height, x1 = -1, y1 = -1, lmin = 255, lmax = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const o = (y * img.width + x) * 4;
      if (d[o + 3] < 16) continue;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      const l = 0.3 * d[o] + 0.59 * d[o + 1] + 0.11 * d[o + 2];
      lmin = Math.min(lmin, l); lmax = Math.max(lmax, l);
    }
  }
  if (x1 < 0) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const c = canvasOf(w, h);
  c.getContext('2d').drawImage(src, x0, y0, w, h, 0, 0, w, h);
  // small images are pixel art: scale them up crisply
  return { name, canvas: c, w, h, lmin, lmax, pixel: Math.max(w, h) < 96 };
}

const _tint = new Map();
/** Decal recoloured to `rgb` keeping its shading (cached). */
function tinted(dec, rgb) {
  const key = dec.name + rgb.join();
  let c = _tint.get(key);
  if (c) return c;
  c = canvasOf(dec.w, dec.h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(dec.canvas, 0, 0);
  const img = ctx.getImageData(0, 0, dec.w, dec.h);
  const d = img.data;
  const span = dec.lmax - dec.lmin;
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
    // brightest tone = the colour itself, darker tones shade it (flat decals: flat colour)
    const k = span > 8 ? 0.55 + 0.45 * ((l - dec.lmin) / span) : 1;
    d[i] = rgb[0] * k; d[i + 1] = rgb[1] * k; d[i + 2] = rgb[2] * k;
  }
  ctx.putImageData(img, 0, 0);
  if (_tint.size > 64) _tint.clear();
  _tint.set(key, c);
  return c;
}

/**
 * Draw a decal centred at (x, y), `height` px tall, rotated by `angle` (radians).
 * `rgb` = tint colour or null for the decal's own colours.
 */
export function drawDecal(ctx, dec, x, y, height, angle, rgb) {
  const src = rgb ? tinted(dec, rgb) : dec.canvas;
  let s = height / dec.h;
  if (dec.pixel) s = Math.max(1, Math.round(s));        // whole-pixel steps keep pixel art crisp
  ctx.save();
  ctx.imageSmoothingEnabled = !dec.pixel;
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.drawImage(src, (-dec.w * s) / 2, (-dec.h * s) / 2, dec.w * s, dec.h * s);
  ctx.restore();
}

/**
 * Repeat a logo along a path (e.g. looped around a waistband).
 * pts: [[x, y], ...] centre line; height: logo height in px.
 */
export function loopLogo(ctx, dec, pts, height, rgb, gap = 0.6) {
  const src = tinted(dec, rgb);
  const s = height / dec.h, step = dec.w * s * (1 + gap);
  let acc = step / 2;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    while (acc <= seg) {
      const t = acc / seg;
      ctx.save();
      ctx.translate(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      ctx.rotate(Math.atan2(y1 - y0, x1 - x0));
      ctx.drawImage(src, (-dec.w * s) / 2, (-dec.h * s) / 2, dec.w * s, dec.h * s);
      ctx.restore();
      acc += step;
    }
    acc -= seg;
  }
}
