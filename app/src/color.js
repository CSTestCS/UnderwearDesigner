// Color utilities: OKLCH <-> sRGB and "pleasant random" palettes.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

function oklabToLinear(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}
function linearToOklab(r, g, b) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function oklchToRgb(L, C, h) {
  // reduce chroma until the colour fits in sRGB (keeps hue + lightness)
  let c = C;
  for (let i = 0; i < 40; i++) {
    const hr = (h * Math.PI) / 180;
    const lin = oklabToLinear(L, c * Math.cos(hr), c * Math.sin(hr));
    if (lin.every((v) => v >= -0.0005 && v <= 1.0005)) {
      return lin.map((v) => Math.round(clamp(toSrgb(clamp(v, 0, 1)), 0, 1) * 255));
    }
    c *= 0.92;
  }
  const lin = oklabToLinear(L, 0, 0);
  return lin.map((v) => Math.round(clamp(toSrgb(clamp(v, 0, 1)), 0, 1) * 255));
}

export function rgbToOklch([r, g, b]) {
  const [L, A, B] = linearToOklab(toLin(r / 255), toLin(g / 255), toLin(b / 255));
  const C = Math.hypot(A, B);
  let h = (Math.atan2(B, A) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { L, C, h };
}

export const rgbToHex = ([r, g, b]) =>
  '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
export const hexToRgb = (hex) => {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};

// Hues that turn muddy (olive / khaki / brown) when they are not light.
function deMud(L, C, h) {
  if (h > 62 && h < 118 && (L < 0.86 || C < 0.07)) {
    // push toward warm gold/rust or fresh green depending on side
    h = h < 90 ? lerp(35, 55, (h - 62) / 28) : lerp(130, 150, (h - 90) / 28);
  }
  return h;
}

/** Pick a pleasant base colour. Returns {rgb, family}. */
export function randomBaseColor(rnd) {
  const r = rnd();
  let L, C, h = rnd() * 360, family;
  if (r < 0.22) {
    family = 'neutral';
    // black -> white shades, with a whisper of tint
    const t = rnd();
    L = t < 0.35 ? lerp(0.17, 0.3, rnd()) : t < 0.7 ? lerp(0.88, 0.98, rnd()) : lerp(0.35, 0.86, rnd());
    C = rnd() < 0.5 ? 0 : lerp(0.004, 0.018, rnd());
  } else if (r < 0.44) {
    family = 'pastel';
    L = lerp(0.83, 0.93, rnd());
    C = lerp(0.045, 0.095, rnd());
  } else if (r < 0.74) {
    family = 'vivid';
    L = lerp(0.56, 0.74, rnd());
    C = lerp(0.11, 0.19, rnd());
  } else {
    family = 'deep';
    L = lerp(0.32, 0.5, rnd());
    C = lerp(0.07, 0.14, rnd());
  }
  if (family !== 'neutral') h = deMud(L, C, h);
  return { rgb: oklchToRgb(L, C, h), family };
}

/** Accent (trim / waistband) chosen to harmonise with the base. */
export function accentFor(baseRgb, rnd) {
  const { L, C, h } = rgbToOklch(baseRgb);
  const r = rnd();
  let out;
  if (r < 0.34) {
    // tonal: darker (or lighter for very dark bases), like the reference textures
    const dl = L < 0.3 ? 0.12 : -0.13;
    out = oklchToRgb(clamp(L + dl, 0.12, 0.97), C * 1.05, h);
  } else if (r < 0.52) {
    out = oklchToRgb(clamp(L > 0.6 ? L - 0.28 : L + 0.3, 0.15, 0.96), Math.min(C, 0.08), h);
  } else if (r < 0.72) {
    // neutral contrast
    out = L > 0.55 ? oklchToRgb(lerp(0.18, 0.28, rnd()), 0.01, h) : oklchToRgb(lerp(0.93, 0.98, rnd()), 0.008, h);
  } else if (r < 0.86) {
    // complementary-ish, lightness pushed away from base
    const hh = deMud(0.6, 0.1, (h + 150 + rnd() * 60) % 360);
    const LL = L > 0.55 ? lerp(0.35, 0.5, rnd()) : lerp(0.75, 0.88, rnd());
    out = oklchToRgb(LL, lerp(0.07, 0.14, rnd()), hh);
  } else {
    // analogous
    const hh = deMud(L, C, (h + (rnd() < 0.5 ? -1 : 1) * lerp(30, 55, rnd()) + 360) % 360);
    out = oklchToRgb(clamp(L + (L > 0.5 ? -0.1 : 0.12), 0.2, 0.95), Math.max(C, 0.06), hh);
  }
  return out;
}

/** Seam / stitching colour: a slightly darker shade of the base (as in the references). */
export function seamFor(baseRgb) {
  const { L, C, h } = rgbToOklch(baseRgb);
  return oklchToRgb(L < 0.28 ? L - 0.07 : L - 0.1, C, h);
}

const SKIN = [
  [255, 233, 218], [246, 211, 186], [234, 190, 158], [214, 163, 126],
  [186, 133, 96], [150, 100, 68], [112, 72, 48], [82, 54, 38],
];
export function randomSkinTone(rnd) {
  const t = rnd() * (SKIN.length - 1);
  const i = Math.floor(t), f = t - i;
  const a = SKIN[i], b = SKIN[Math.min(i + 1, SKIN.length - 1)];
  const jitter = () => (rnd() - 0.5) * 10;
  return a.map((v, k) => Math.round(clamp(lerp(v, b[k], f) + jitter(), 0, 255)));
}

/** Lace (outer trim) colour: ivory/white, black, a tint of the base, or the accent family. */
export function laceFor(baseRgb, rnd) {
  const { L, C, h } = rgbToOklch(baseRgb);
  const r = rnd();
  let lace;
  if (r < 0.3) lace = oklchToRgb(lerp(0.94, 0.985, rnd()), lerp(0, 0.02, rnd()), lerp(70, 95, rnd()));   // ivory / white
  else if (r < 0.45) lace = oklchToRgb(lerp(0.18, 0.26, rnd()), 0.01, h);                                // black
  else if (r < 0.75) lace = oklchToRgb(clamp(L > 0.6 ? L - 0.12 : L + 0.14, 0.2, 0.95), C * 0.9, h);     // tonal
  else lace = oklchToRgb(clamp(L > 0.55 ? L - 0.3 : L + 0.3, 0.2, 0.95), Math.max(0.05, C * 0.8), (h + 25) % 360);
  const ll = rgbToOklch(lace);
  return { lace, laceShade: oklchToRgb(Math.max(0.12, ll.L - 0.1), ll.C, ll.h) };
}

/* ------------------------------------------------------------------ */
/* Palette swatches (the user's own named colours)                     */
/* ------------------------------------------------------------------ */

/**
 * A swatch image holds one colour in a few shades (main, darker, lighter).
 * Returns { main, dark, light } from its RGBA pixel data.
 */
export function parseSwatch(data) {
  const counts = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const k = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const cols = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([k]) => [(k >> 16) & 255, (k >> 8) & 255, k & 255]);
  if (!cols.length) return null;
  const main = cols[0];
  const Lm = rgbToOklch(main).L;
  const others = cols.slice(1).sort((a, b) => rgbToOklch(a).L - rgbToOklch(b).L);
  const dark = others.find((c) => rgbToOklch(c).L < Lm) || oklchToRgb(Math.max(0.05, Lm - 0.08), rgbToOklch(main).C, rgbToOklch(main).h);
  const light = [...others].reverse().find((c) => rgbToOklch(c).L > Lm) || oklchToRgb(Math.min(0.99, Lm + 0.08), rgbToOklch(main).C, rgbToOklch(main).h);
  return { main, dark, light };
}

const hueDist = (a, b) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/**
 * Build a garment palette from swatches [{ name, main, dark, light }].
 * Accent and lace swatches are chosen to stand out from the fabric (in lightness,
 * or in hue for colourful pairs) so the result never turns muddy.
 */
export function paletteFromSwatches(swatches, rnd) {
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const lch = (s) => rgbToOklch(s.main);
  const base = pick(swatches);
  const B = lch(base);
  const contrast = (s) => {
    const o = lch(s);
    const dL = Math.abs(o.L - B.L);
    const neutral = o.C < 0.035 || B.C < 0.035;
    return s !== base && (dL > 0.22 || (!neutral && dL > 0.08 && hueDist(o.h, B.h) > 50));
  };
  const r = rnd();
  let pool;
  if (r < 0.3) pool = swatches.filter((s) => s !== base && hueDist(lch(s).h, B.h) < 25 && Math.abs(lch(s).L - B.L) > 0.18);   // tonal
  else if (r < 0.55) pool = swatches.filter((s) => lch(s).C < 0.04 && Math.abs(lch(s).L - B.L) > 0.3);                      // neutral
  else pool = swatches.filter(contrast);
  if (!pool.length) pool = swatches.filter(contrast);
  const accent = pool.length ? pick(pool) : base;
  const lacePool = rnd() < 0.5 ? [accent] : swatches.filter((s) => lch(s).C < 0.04 && Math.abs(lch(s).L - B.L) > 0.25);
  const lace = lacePool.length ? pick(lacePool) : accent;
  return {
    base: base.main,
    accent: accent === base ? (B.L > 0.5 ? base.dark : base.light) : accent.main,
    seam: B.L < 0.25 ? base.light : base.dark,
    lace: lace.main,
    laceShade: lace.dark,
    names: { base: base.name, accent: accent.name, lace: lace.name },
  };
}

/**
 * `fg` shifted lighter or darker until it stands out on `bg` (OKLab lightness
 * difference >= minDL); unchanged when it already does.
 */
export function contrastOn(fg, bg, minDL = 0.26) {
  if (!bg) return fg;
  const f = rgbToOklch(fg), b = rgbToOklch(bg);
  if (Math.abs(f.L - b.L) >= minDL) return fg;
  const L = b.L > 0.55 ? Math.max(0.08, b.L - minDL - 0.12) : Math.min(0.97, b.L + minDL + 0.12);
  return oklchToRgb(L, f.C, f.h);
}
