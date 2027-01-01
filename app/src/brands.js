/*
 * Fictional brands.  A design is generated once; its brand is then applied as a
 * deterministic transform on top (shape leanings, required / forbidden features,
 * colour treatment), so switching brands on the same design shows each brand's
 * take on it.  Choices a brand makes (e.g. lace vs. a bow) come from the design's
 * seed, so they are stable.
 */
import { mulberry32 } from './generator.js';
import { rgbToOklch, oklchToRgb } from './color.js';

export const BRANDS = [
  { id: 'simplicity', name: 'Simplicity', blurb: 'Clean basics: no prints or outer trims, always a trim and/or band.' },
  { id: 'regency', name: 'Regency', blurb: 'Classic shapes, never wrinkled, no trims.' },
  { id: 'allure', name: 'Allure', blurb: 'Narrow crotch and/or cheeky rear, higher leg openings; always lace or a bow.' },
  { id: 'crosscut', name: 'CrossCut', blurb: 'Sharpened, angular curves; no outer trims.' },
  { id: 'party', name: 'Party Goods', blurb: 'Simple cuts with a print, often wrinkly, in loud colours.' },
  { id: 'regalia', name: 'Regalia', blurb: 'Always a thick trim.' },
  { id: 'signature', name: 'Signature', blurb: 'Never wrinkled; the Signature logo as a print, a decal or around the band.' },
  { id: 'thatcher', name: 'Thatcher Co', blurb: 'Simple cuts in the Thatcher print, muted colours, often wrinkly.' },
];
export const NO_BRAND = { id: 'none', name: 'No brand', blurb: 'No brand rules.' };
export const brandOf = (id) => BRANDS.find((b) => b.id === id) || NO_BRAND;
/** Brands that may use outer trims (lace) and therefore bow decals. */
export const allowsOuterTrim = (id) => !['simplicity', 'regency', 'crosscut', 'party', 'thatcher'].includes(id);

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function simpleRules(p, r) {
  p.lace.on = false;
  p.decal.on = false;
  if (!p.trim.on && !p.waistband.on) {
    if (r() < 0.5) p.trim.on = true;
    else p.waistband.on = true;
  }
}

/** Underwear parameters as the given brand makes them. */
export function applyBrand(src, brand) {
  const p = structuredClone(src);
  p.decal = p.decal || { on: false, pick: 0, anchor: 0, scale: 1 };
  p.print = p.print || { on: false };
  const r = mulberry32(((src.seed >>> 0) ^ 0x6b7d13a5) >>> 0);
  switch (brand) {
    case 'simplicity':
      p.print.on = false;
      simpleRules(p, r);
      break;
    case 'regency':
      p.wrinkles = 0;
      p.trim.on = false;
      p.lace.on = false;
      break;
    case 'allure': {
      const m = r();
      if (m < 0.67) p.crotch *= 0.35;                 // narrow crotch
      if (m > 0.33) p.rear *= 0.4;                    // cheeky rear
      p.legShape = lerp(p.legShape, 1, 0.45);         // higher leg openings
      const bow = p.decal.on && p.decal.force === 'bow';
      if (!p.lace.on && !bow) {
        if (r() < 0.5) p.lace.on = true;
        else Object.assign(p.decal, { on: true, force: 'bow' });
      }
      break;
    }
    case 'crosscut':
      p.lace.on = false;
      p.sharp = 1;
      break;
    case 'party':
      simpleRules(p, r);
      p.print.on = true;
      p.print.tonal = false;
      if (r() < 0.7) p.wrinkles = Math.max(p.wrinkles || 0, lerp(0.45, 0.9, r()));
      break;
    case 'regalia':
      p.trim.on = true;
      p.trim.width = Math.max(p.trim.width, lerp(10, 14, r()));
      break;
    case 'signature': {
      p.wrinkles = 0;
      const m = r();
      if (m < 0.34) Object.assign(p.print, { on: true, force: 'signature' });
      else if (m < 0.67) Object.assign(p.decal, { on: true, force: r() < 0.5 ? 'sigLogo' : 'sigS' });
      else { p.waistband.on = true; p.waistband.width = Math.max(p.waistband.width, lerp(18, 30, r())); p.bandLogo = true; }
      break;
    }
    case 'thatcher':
      simpleRules(p, r);
      Object.assign(p.print, { on: true, force: 'thatcher' });
      if (r() < 0.7) p.wrinkles = Math.max(p.wrinkles || 0, lerp(0.45, 0.9, r()));
      break;
    default:
      break;
  }
  if (!allowsOuterTrim(brand) && p.decal.on && p.decal.force !== 'sigLogo' && p.decal.force !== 'sigS') p.decal.on = false;
  return p;
}

/** Bra parameters as the brand makes them (features only; shapes are the bra's own). */
export function applyBrandBra(src, brand, seed) {
  const p = structuredClone(src);
  p.decal = p.decal || { on: false, pick: 0, anchor: 0, scale: 1 };
  p.print = p.print || { on: false };
  const r = mulberry32(((seed >>> 0) ^ 0x1f3a77c9) >>> 0);
  const simple = () => { p.lace.on = false; p.decal.on = false; if (!p.trim.on && !p.bandAccent.on) p.trim.on = true; };
  switch (brand) {
    case 'simplicity': p.print.on = false; simple(); break;
    case 'regency': p.trim.on = false; p.lace.on = false; break;
    case 'allure':
      p.coverage *= 0.75;
      p.plunge *= 0.7;
      if (!p.lace.on && !(p.decal.on && p.decal.force === 'bow')) {
        if (r() < 0.5) p.lace.on = true;
        else Object.assign(p.decal, { on: true, force: 'bow' });
      }
      break;
    case 'crosscut': p.lace.on = false; p.cupShape *= 0.25; break;   // pointed, triangular cups
    case 'party': simple(); p.print.on = true; p.print.tonal = false; break;
    case 'regalia': p.trim.on = true; p.trim.width = Math.max(p.trim.width, lerp(7, 9, r())); break;
    case 'signature': {
      const m = r();
      if (m < 0.34) Object.assign(p.print, { on: true, force: 'signature' });
      else if (m < 0.67) Object.assign(p.decal, { on: true, force: r() < 0.5 ? 'sigLogo' : 'sigS' });
      else p.bandLogo = true;
      break;
    }
    case 'thatcher': simple(); Object.assign(p.print, { on: true, force: 'thatcher' }); break;
    default: break;
  }
  if (!allowsOuterTrim(brand) && p.decal.on && p.decal.force !== 'sigLogo' && p.decal.force !== 'sigS') p.decal.on = false;
  return p;
}

/** Sock parameters as the brand makes them. */
export function applyBrandSocks(src, brand, seed) {
  const p = structuredClone(src);
  const r = mulberry32(((seed >>> 0) ^ 0x2b992ddf) >>> 0);
  const noOuter = () => { p.lace.on = false; if (p.garter.style === 'thigh') p.garter.on = false; if (p.decal.force !== 'sigLogo') p.decal.on = false; };
  switch (brand) {
    case 'simplicity':                             // plain knits, always a band
      noOuter(); p.print.on = false; p.pattern = 'none'; p.band.on = true;
      if (p.stripes.mode === 'full') p.stripes.mode = 'band';
      break;
    case 'regency':                                // no trims: self-coloured tops, no lace
      p.lace.on = false; p.band.accent = false; p.stripes.mode = 'none'; p.toe.on = false;
      if (p.garter.style === 'thigh') p.garter.on = false;
      break;
    case 'allure':                                 // long and sheer, lace tops or bows
      p.length = Math.max(p.length, lerp(0.82, 1, r()));
      if (r() < 0.6) { p.sheer.on = true; p.sheer.opacity = Math.min(p.sheer.opacity, lerp(0.35, 0.6, r())); }
      if (!p.lace.on && !(p.decal.on && p.decal.force === 'bow')) {
        if (r() < 0.55) p.lace.on = true;
        else p.decal = { ...p.decal, on: true, force: 'bow' };
      }
      break;
    case 'crosscut':                               // angular: pointed tops, argyle / stripes
      noOuter(); p.pointed = true; p.curve = Math.max(p.curve, lerp(0.6, 1, r()));
      if (p.pattern === 'dots') p.pattern = 'argyle';
      break;
    case 'party':                                  // loud prints / patterns, striped tops
      noOuter(); p.band.on = true; p.sheer.on = false;
      if (r() < 0.6) { p.print.on = true; p.print.tonal = false; } else if (p.pattern === 'none' && p.stripes.mode !== 'full') p.stripes.mode = 'full';
      break;
    case 'regalia':                                // thick bands
      p.band.on = true; p.band.height = Math.max(p.band.height, lerp(56, 72, r())); p.band.accent = true; p.band.ribbed = true;
      break;
    case 'signature': {                            // the logo on the band
      p.band.on = true; p.band.height = Math.max(p.band.height, lerp(22, 32, r())); p.band.accent = true;
      if (r() < 0.5) p.bandLogo = true;
      else p.decal = { ...p.decal, on: true, force: 'sigLogo', tint: true };
      break;
    }
    case 'thatcher':                               // the Thatcher print, muted
      noOuter(); p.sheer.on = false; p.pattern = 'none'; p.stripes.mode = 'none';
      Object.assign(p.print, { on: true, force: 'thatcher' });
      break;
    default: break;
  }
  if (!allowsOuterTrim(brand) && p.decal.on && p.decal.force === 'bow') p.decal.on = false;
  return p;
}

/** Colour treatment: Party Goods goes loud, Thatcher Co goes muted. */
export function brandColors(c, brand) {
  if (brand !== 'party' && brand !== 'thatcher') return c;
  const out = { ...c };
  const b = rgbToOklch(c.base), a = rgbToOklch(c.accent);
  // hue decides the treatment, so the same design always gets the same colours
  if (brand === 'party') {
    const L = clamp(b.L, 0.62, 0.8);
    out.base = oklchToRgb(L, 0.24, b.h);
    let ah = (b.h + 120 + (a.h % 90)) % 360;
    out.accent = oklchToRgb(L > 0.7 ? 0.5 : 0.88, 0.22, ah);
    out.seam = oklchToRgb(L - 0.16, 0.2, b.h);
    out.lace = out.accent;
    out.laceShade = oklchToRgb(0.4, 0.18, ah);
  } else {
    const L = clamp(b.L, 0.38, 0.7);
    out.base = oklchToRgb(L, Math.min(b.C, 0.045), b.h);
    out.accent = oklchToRgb(L > 0.55 ? L - 0.22 : L + 0.2, Math.min(a.C, 0.035), a.h);
    out.seam = oklchToRgb(L - 0.1, Math.min(b.C, 0.04), b.h);
    out.lace = out.accent;
    out.laceShade = oklchToRgb(Math.max(0.2, L - 0.25), 0.03, a.h);
  }
  delete out.names;
  return out;
}
