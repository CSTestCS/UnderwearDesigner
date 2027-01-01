/*
 * Sock / stocking generator.
 *
 * Socks live in the leg islands of the body texture (left leg x 8..487, right leg
 * mirrored at 2047-x, y 1044 (upper thigh) .. 2040 (ankle)) plus the foot islands
 * in the centre (assets/foot_mask.png, baked from the mesh by tools/bake_feet.py).
 * Each leg island is one unrolled tube: x runs once around the leg (inner seam at
 * both edges, front at x~370, outer side ~246, back ~122), y runs down the leg.
 *
 * Gartered stockings add a suspender belt on the hip island with straps that
 * meet the leg straps at the island edges (positions measured from the reference).
 */
import { TEX, mulberry32, drawLace, LACE_STYLES, pickPrint, pickDecal, placeDecal } from './generator.js';
import { drawPrint } from './prints.js';
import { drawDecal, loopLogo } from './decals.js';
import { rgbToOklch, oklchToRgb, contrastOn } from './color.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const css = (c, a = 1) => (a >= 1 ? `rgb(${c[0]},${c[1]},${c[2]})` : `rgba(${c[0]},${c[1]},${c[2]},${a})`);

export const SOCK_RECT = { x: 0, y: 800, w: 2048, h: 1248, scale: 8 };
const LEG_X0 = 0, LEG_X1 = 489;           // left leg island (with gutter; torso starts at 490)
const LEG_TOP = 1040, LEG_BOT = 2048;
const mirrorLeg = (x) => 2047 - x;
const FRONT = 370;                         // front of the shin (left leg)
const TOE_Y = 1530;
const FOOT_X0 = 490, FOOT_X1 = 1558;        // foot islands sit between the leg islands                        // foot islands: toes at the bottom

// length 0..1 -> top edge y (ankle, crew, knee, over-knee, thigh)
const LEN_PTS = [[0, 1985], [0.2, 1857], [0.45, 1556], [0.65, 1400], [1, 1160]];
export function sockTopY(len) {
  for (let i = 1; i < LEN_PTS.length; i++) {
    if (len <= LEN_PTS[i][0]) {
      const [a, ya] = LEN_PTS[i - 1], [b, yb] = LEN_PTS[i];
      return lerp(ya, yb, (len - a) / (b - a));
    }
  }
  return LEN_PTS[LEN_PTS.length - 1][1];
}

/** Random sock parameters; `keep` holds values for locked controls. */
export function randomSocks(seed, keep = {}) {
  const rnd = mulberry32(seed ^ 0x3c6ef372);
  const kind = rnd();
  // mostly thigh-highs / knee-highs / crew, like the references
  let length = kind < 0.1 ? rnd() * 0.08 : kind < 0.3 ? lerp(0.15, 0.28, rnd()) : kind < 0.5 ? lerp(0.4, 0.5, rnd()) : kind < 0.6 ? lerp(0.6, 0.72, rnd()) : lerp(0.85, 1, rnd());
  const garter = length > 0.8 && rnd() < 0.3;
  if (garter) length = Math.min(length, 0.92);
  const thigh = length > 0.6;
  const p = {
    seed,
    length,
    curve: rnd() < 0.7 ? 0 : rnd(),                    // top dips toward the back / rises at the front
    band: { on: rnd() < 0.75, height: lerp(10, thigh ? 46 : 34, rnd()), accent: rnd() < 0.35, ribbed: rnd() < 0.6 },
    ribs: { on: !thigh ? rnd() < 0.55 : rnd() < 0.15, period: lerp(5, 11, rnd()), width: lerp(1, 3, rnd()), strength: lerp(0.25, 0.6, rnd()) },
    stripes: { mode: (() => { const s = rnd(); return s < 0.7 ? 'none' : s < 0.88 ? 'band' : 'full'; })(), count: 1 + Math.floor(rnd() * 3), width: lerp(6, 18, rnd()), gap: lerp(5, 18, rnd()) },
    sheer: { on: thigh ? rnd() < 0.4 : rnd() < 0.05, opacity: lerp(0.35, 0.8, rnd()) },
    toe: { on: rnd() < 0.25 },
    pattern: (() => { const s = rnd(); return s < 0.9 ? 'none' : s < 0.95 ? 'argyle' : 'dots'; })(),
    garter: { on: garter, width: lerp(14, 30, rnd()), strap: lerp(12, 20, rnd()), accent: rnd() < 0.5 },
    lace: { on: thigh && rnd() < 0.2, style: Math.floor(rnd() * LACE_STYLES.length), width: lerp(10, 22, rnd()), scale: lerp(0.75, 1.3, rnd()) },
    print: { on: rnd() < 0.08, pick: rnd(), scale: lerp(0.2, 0.6, rnd()), ox: rnd(), oy: rnd(), swap: rnd() < 0.4, tonal: rnd() < 0.3, strength: rnd() },
    decal: { on: rnd() < 0.08, pick: rnd(), anchor: rnd(), scale: lerp(0.8, 1.2, rnd()), tint: true },
  };
  Object.assign(p.garter, randomGarter(seed, thigh && !garter && rnd() < 0.12));
  if (!p.garter.on && p.garter.style === 'thigh') p.garter.on = true;
  for (const k of Object.keys(keep)) if (keep[k] !== undefined) p[k] = structuredClone(keep[k]);
  return p;
}

/** Garter shape variety (its own random stream). thighOnly: a bridal-style thigh garter. */
export function randomGarter(seed, thighOnly = false) {
  const r = mulberry32(seed ^ 0x51ed270b);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const wide = r() < 0.25;
  return {
    style: thighOnly ? 'thigh' : 'belt',
    rise: r(),                                   // belt height on the hips
    width: wide ? lerp(45, 100, r()) : lerp(8, 34, r()),
    dipTop: r() < 0.5 ? 0 : r(),                 // V at the front of the upper edge
    dipBot: r() < 0.4 ? 0 : r(),                 // V / point at the front of the lower edge
    scallop: r() < 0.25 ? lerp(4, 10, r()) : 0,
    scallopPeriod: lerp(26, 60, r()),
    boning: wide && r() < 0.6,
    beltLace: r() < 0.2,
    laceW: lerp(10, 18, r()),
    tab: pick(['flare', 'flare', 'tab', 'none']),
    buckle: r() < 0.55,
    buckleAt: lerp(0.3, 0.75, r()),
    clasp: pick(['clip', 'clip', 'ring', 'bow']),
    hardware: pick(['silver', 'gold', 'fabric']),
    accent: r() < 0.5,
    thighY: r(),                                 // thigh garter: on the skin above the top ↔ on the band
    thighW: lerp(10, 22, r()),
    ruffle: Math.floor(r() * LACE_STYLES.length),
    thighBow: r() < 0.6,
    ...randomStraps(r),
  };
}

/** Front / side / back strap groups, each with its own settings. */
function randomStraps(r) {
  const width = lerp(8, 22, r() ** 1.3);
  const lean = (r() - 0.5) * 1.4;
  const taper = r() < 0.4 ? lerp(0.2, 0.9, r()) : 0;
  const same = r() < 0.6;                        // often the same strap front and back
  const grp = (on) => ({
    on,
    pos: r(),
    lean: same ? lean : (r() - 0.5) * 1.6,
    width: same ? width : lerp(8, 22, r() ** 1.3),
    taper: same ? taper : r() < 0.4 ? lerp(0.2, 0.9, r()) : 0,
  });
  const n = r();
  return { front: grp(true), back: grp(n > 0.18), side: grp(n > 0.85) };
}

// where each strap group may run around the leg (leg island x): the traced paths
// are clean from ~84 to ~430; outside that they run off around the body
export const STRAP_SECTORS = { front: [300, 415, 282, 428], side: [214, 280, 200, 292], back: [100, 185, 88, 204] };

/** Sock palettes lean neutral (white, black, greys, navy), like real hosiery. */
export function sockPalette(base, rnd) {
  if (rnd() < 0.45) {
    const N = [[246, 244, 240], [22, 22, 24], [52, 52, 56], [92, 92, 98], [30, 42, 58], [60, 44, 36]];
    const b = N[Math.floor(rnd() * N.length)];
    const o = rgbToOklch(b);
    base = { ...base, base: b, seam: oklchToRgb(Math.max(0.12, o.L - 0.1), o.C, o.h), accent: rnd() < 0.5 ? base.accent : oklchToRgb(o.L > 0.5 ? 0.3 : 0.92, 0.02, o.h) };
    delete base.names;
  }
  return base;
}

export function sockName(p) {
  let n;
  const belt = p.garter.on && p.garter.style !== 'thigh';
  if (belt) n = 'Gartered Stockings';
  else if (p.length > 0.8) n = 'Thigh-Highs';
  else if (p.length > 0.55) n = 'Over-the-Knee Socks';
  else if (p.length > 0.35) n = 'Knee-High Socks';
  else if (p.length > 0.1) n = 'Crew Socks';
  else n = 'Ankle Socks';
  const pre = [];
  if (p.sheer.on) pre.push(p.sheer.opacity < 0.55 ? 'Sheer' : 'Semi-Sheer');
  if (p.pattern === 'argyle') pre.push('Argyle');
  else if (p.pattern === 'dots') pre.push('Polka Dot');
  else if (p.stripes.mode === 'full') pre.push('Striped');
  else if (p.ribs.on) pre.push('Ribbed');
  if (p.lace.on) pre.push('Lace-Top');
  return [...pre, n].join(' ') + (p.garter.on && !belt ? ' with Thigh Garter' : '');
}

const shade = (c, dL) => { const o = rgbToOklch(c); return oklchToRgb(clamp(o.L + dL, 0.05, 0.98), o.C, o.h); };

let _foot = null, _layer = null, _lace = null, _seam = null;
/** assets/garter_seam.json (tools/bake_garter.py): leg-top -> hip continuation. */
export function setGarterSeam(data) { _seam = data; }
export function setFootMask(img) {
  _foot = document.createElement('canvas');
  _foot.width = _foot.height = TEX;
  _foot.getContext('2d').drawImage(img, 0, 0, TEX, TEX);
}

/** Top edge y at island x (left leg coordinates). */
function topAt(p, x, y0) {
  if (!p.curve) return y0;
  const th = ((x - FRONT) / 479) * Math.PI * 2;
  if (p.pointed) {                                        // CrossCut: a sharp V cut at the front
    const a = Math.abs(Math.atan2(Math.sin(th), Math.cos(th))) / Math.PI;
    return y0 + p.curve * 56 * Math.max(0, 1 - a / 0.3);
  }
  return y0 + p.curve * 26 * (1 - Math.cos(th)) * 0.5;    // front highest, back lowest
}

/**
 * Paint the socks onto `canvas`.  Garters (belt, straps, thigh garter) go onto
 * `over` when given, a layer meant to sit above the underwear; otherwise onto canvas.
 */
export function renderSocks(p, colors, uv, canvas, lib = {}, over = null) {
  if (canvas.width !== TEX) { canvas.width = TEX; canvas.height = TEX; }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, TEX, TEX);
  _layer = _layer || Object.assign(document.createElement('canvas'), { width: TEX, height: TEX });
  const L = _layer.getContext('2d');           // the opaque sock, made sheer when drawn
  L.globalCompositeOperation = 'source-over';
  L.clearRect(0, 0, TEX, TEX);

  let y0 = sockTopY(p.length);
  if (p.garter.on && p.garter.style !== 'thigh') y0 = Math.max(y0, 1250);
  const topPts = [];
  for (let x = LEG_X0; x <= LEG_X1; x += 3) topPts.push([x, topAt(p, x, y0)]);
  const bothLegs = (fn) => { fn((x) => x); fn(mirrorLeg); };
  const legPath = (c, fx, yOff = 0) => {
    c.beginPath();
    topPts.forEach(([x, y], i) => (i ? c.lineTo(fx(x), y + yOff) : c.moveTo(fx(x), y + yOff)));
    c.lineTo(fx(LEG_X1), LEG_BOT);
    c.lineTo(fx(LEG_X0), LEG_BOT);
    c.closePath();
  };

  // ---- body: leg tubes + feet
  const base = colors.base, dark = colors.seam || shade(base, -0.12), acc = colors.accent;
  L.fillStyle = css(base);
  bothLegs((fx) => { legPath(L, fx); L.fill(); });
  if (_foot) L.drawImage(_foot, 0, 0);       // black, recoloured below
  L.globalCompositeOperation = 'source-atop';
  L.fillStyle = css(base);
  L.fillRect(FOOT_X0, 1150, FOOT_X1 - FOOT_X0, 500);

  // ---- pattern / print on the fabric
  L.globalCompositeOperation = 'source-atop';
  const pr = pickPrint(p.print, lib);
  if (pr) {
    for (const fx of [(x) => x, mirrorLeg]) {
      L.save();
      L.beginPath();
      L.rect(Math.min(fx(0), fx(LEG_X1)), LEG_TOP, LEG_X1 + 1, LEG_BOT - LEG_TOP);
      L.clip();
      // one tile repeat per trip around the leg, so the print meets at the inner seam
      drawPrint(L, pr, pr.fixed ? { ...p.print, fixed: true } : p.print, colors, Math.min(fx(LEG_X0), fx(LEG_X1)) + 8 + 239.5, TEX, 239.5);
      L.restore();
    }
  }
  if (p.pattern === 'argyle') {
    const w = 80, h = 120;
    bothLegs((fx) => {
      for (let y = y0 - h; y < LEG_BOT; y += h / 2) {
        for (let x = LEG_X0 - w; x < LEG_X1 + w; x += w) {
          const ox = (Math.round((y - y0) / (h / 2)) % 2) * (w / 2);
          const cx = x + ox, cy = y;
          L.fillStyle = css(((Math.round((y - y0) / (h / 2)) + Math.round(x / w)) & 1) ? acc : dark);
          L.beginPath();
          L.moveTo(fx(cx), cy - h / 2); L.lineTo(fx(cx + w / 2), cy); L.lineTo(fx(cx), cy + h / 2); L.lineTo(fx(cx - w / 2), cy);
          L.closePath(); L.fill();
        }
      }
      // thin diagonal over-check
      L.strokeStyle = css(shade(base, 0.18)); L.lineWidth = 2;
      for (let x = LEG_X0 - 600; x < LEG_X1 + 600; x += w) {
        L.beginPath(); L.moveTo(fx(x), y0); L.lineTo(fx(x + (LEG_BOT - y0) * (w / h)), LEG_BOT); L.stroke();
        L.beginPath(); L.moveTo(fx(x), y0); L.lineTo(fx(x - (LEG_BOT - y0) * (w / h)), LEG_BOT); L.stroke();
      }
    });
  } else if (p.pattern === 'dots') {
    L.fillStyle = css(acc);
    const sp = 40;
    bothLegs((fx) => {
      for (let y = y0 + sp / 2, r = 0; y < LEG_BOT; y += sp * 0.87, r++) {
        for (let x = LEG_X0 + (r % 2) * sp / 2; x < LEG_X1 + sp; x += sp) {
          L.beginPath(); L.arc(fx(x), y, 7, 0, Math.PI * 2); L.fill();
        }
      }
    });
  }
  // stripes: all the way down, or a few athletic stripes under the band
  if (p.stripes.mode !== 'none') {
    L.fillStyle = css(acc);
    const s = p.stripes, period = s.width + s.gap;
    const start = y0 + (p.band.on ? p.band.height : 0) + (s.mode === 'band' ? 10 : s.gap);
    const end = s.mode === 'band' ? start + s.count * period : LEG_BOT;
    bothLegs((fx) => {
      for (let y = start; y < end; y += period) {
        L.beginPath();
        topPts.forEach(([x, ty], i) => { const yy = y + (ty - y0); i ? L.lineTo(fx(x), yy) : L.moveTo(fx(x), yy); });
        for (let i = topPts.length - 1; i >= 0; i--) { const [x, ty] = topPts[i]; L.lineTo(fx(x), y + s.width + (ty - y0)); }
        L.closePath(); L.fill();
      }
    });
  }
  // ribbing: fine vertical wales down the leg
  if (p.ribs.on) {
    L.strokeStyle = css(dark, p.ribs.strength);
    L.lineWidth = p.ribs.width;
    const n = Math.max(8, Math.round(479 / p.ribs.period));
    bothLegs((fx) => {
      L.beginPath();
      for (let k = 0; k < n; k++) { const x = LEG_X0 + 8 + (k / n) * 479; L.moveTo(fx(x), y0); L.lineTo(fx(x), LEG_BOT); }
      L.stroke();
    });
  }
  // reinforced / contrast toes
  if (p.toe.on && _foot) {
    L.fillStyle = css(acc);
    L.fillRect(FOOT_X0, TOE_Y, FOOT_X1 - FOOT_X0, 120);
  }

  // ---- top band (welt), always opaque
  const bandH = p.band.on ? p.band.height : 0;
  const bandColor = p.band.accent ? acc : p.sheer.on ? shade(base, -0.04) : base;
  const bandPath = (c, fx) => {
    c.beginPath();
    topPts.forEach(([x, y], i) => (i ? c.lineTo(fx(x), y) : c.moveTo(fx(x), y)));
    for (let i = topPts.length - 1; i >= 0; i--) c.lineTo(fx(topPts[i][0]), topPts[i][1] + bandH);
    c.closePath();
  };

  // ---- sheer: everything but the band (and toes) lets the skin through
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = p.sheer.on ? p.sheer.opacity : 1;
  ctx.drawImage(_layer, 0, 0);
  ctx.globalAlpha = 1;
  if (p.sheer.on && _foot) {
    // reinforced toe: denser knit over the toes
    ctx.save();
    ctx.beginPath(); ctx.rect(FOOT_X0, TOE_Y, FOOT_X1 - FOOT_X0, 120); ctx.clip();
    ctx.globalAlpha = Math.min(1, p.sheer.opacity + 0.3);
    ctx.drawImage(_layer, 0, 0);
    ctx.restore();
  }
  if (bandH) {
    ctx.fillStyle = css(bandColor);
    bothLegs((fx) => { bandPath(ctx, fx); ctx.fill(); });
    if (p.band.ribbed) {
      ctx.strokeStyle = css(shade(bandColor, -0.1), 0.5);
      ctx.lineWidth = 1.5;
      bothLegs((fx) => {
        ctx.save(); bandPath(ctx, fx); ctx.clip();
        ctx.beginPath();
        for (let x = LEG_X0; x <= LEG_X1; x += 5) { ctx.moveTo(fx(x), y0 - 30); ctx.lineTo(fx(x), y0 + bandH + 30); }
        ctx.stroke(); ctx.restore();
      });
    }
    // the band's lower edge reads as a fold
    ctx.strokeStyle = css(shade(bandColor, -0.14), 0.6);
    ctx.lineWidth = 2;
    bothLegs((fx) => {
      ctx.beginPath();
      topPts.forEach(([x, y], i) => (i ? ctx.lineTo(fx(x), y + bandH) : ctx.moveTo(fx(x), y + bandH)));
      ctx.stroke();
    });
  }

  // ---- logo looped around the band (Signature)
  if (p.bandLogo && bandH >= 10 && lib.brand?.sigLogo) {
    for (const fx of [(x) => x, mirrorLeg]) {
      const pts = [];
      for (let x = LEG_X0 - 30; x <= LEG_X1 + 30; x += 3) pts.push([fx(x), topAt(p, clamp(x, LEG_X0, LEG_X1), y0) + bandH / 2]);
      if (fx === mirrorLeg) pts.reverse();
      ctx.save();
      bandPath(ctx, fx);
      ctx.clip();
      loopLogo(ctx, lib.brand.sigLogo, pts, bandH * 0.6, contrastOn(colors.base, bandColor));
      ctx.restore();
    }
  }

  // ---- lace top (thigh-highs / stockings): above the top edge, on the skin
  if (p.lace.on) {
    _lace = _lace || Object.assign(document.createElement('canvas'), { width: TEX, height: TEX });
    const lctx = _lace.getContext('2d');
    lctx.globalCompositeOperation = 'source-over';
    lctx.clearRect(0, 0, TEX, TEX);
    const lc = { lace: colors.lace || acc, laceShade: colors.laceShade || dark };
    drawLace(lctx, topPts.map(([x, y]) => [x, y + 2]), -1, p.lace, lc, false);
    drawLace(lctx, topPts.map(([x, y]) => [mirrorLeg(x), y + 2]).reverse(), -1, p.lace, lc, false);
    lctx.globalCompositeOperation = 'destination-in';     // keep it inside the leg islands
    lctx.fillStyle = '#000';
    lctx.beginPath();
    lctx.rect(0, LEG_TOP, LEG_X1 + 1, LEG_BOT - LEG_TOP);
    lctx.rect(2047 - LEG_X1, LEG_TOP, LEG_X1 + 1, LEG_BOT - LEG_TOP);
    lctx.fill();
    lctx.globalCompositeOperation = 'source-over';
    ctx.globalCompositeOperation = 'destination-over';
    ctx.drawImage(_lace, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- garters: suspender belt + straps, or a thigh garter
  let gctx = ctx;
  if (over) {
    if (over.width !== TEX) { over.width = TEX; over.height = TEX; }
    gctx = over.getContext('2d');
    gctx.clearRect(0, 0, TEX, TEX);
  }
  if (p.garter.on) drawGarters(gctx, p, y0, bandH, colors, lib);

  // ---- decal: at the front of the band (a pair)
  const dec = pickDecal(p.decal, lib);
  if (dec) {
    ctx.globalCompositeOperation = 'source-over';
    // on the band when there is one (centred on it), else just under the top edge
    const onBand = bandH >= 14;
    const spot = (x) => onBand
      ? { x, y: topAt(p, x, y0) + bandH / 2, angle: 0, centre: true, pair: true, bow: 1, logo: 1, room: bandH * 2.4 }
      : { x, y: topAt(p, x, y0), angle: 0, below: true, pair: true, bow: 1, logo: 1, room: 120 };
    const below = (x) => ({ x, y: topAt(p, x, y0), angle: 0, below: true, pair: true, bow: 1, logo: 1, room: 120 });
    const spots = onBand ? [spot(FRONT), spot(246)] : [below(FRONT), below(246)];
    // a band too narrow for this decal: fall back to just under it
    if (onBand) spots.push(...[FRONT, 246].map((x) => ({ ...below(x), y: topAt(p, x, y0) + bandH })));
    placeDecal(ctx, dec, p.decal, spots, colors, undefined, mirrorLeg);
  }
  return canvas;
}

/* ------------------------------------------------------------------ */
/* Garters                                                             */
/* ------------------------------------------------------------------ */

const HARDWARE = { silver: [206, 208, 214], gold: [214, 178, 96] };

/** Seam column data at leg x (interpolated). */
function seamCol(a) {
  const C = _seam.cols, st = _seam.step;
  const f = clamp((a - C[0].x) / st, 0, C.length - 1.001);
  const i = Math.floor(f), t = f - i;
  return { c0: C[i], c1: C[i + 1], t };
}
/** Hip UV + density k cm above the seam, at leg x a. */
function hipAt(a, k) {
  const { c0, c1, t } = seamCol(a);
  const p0 = c0.pts[Math.min(k, c0.pts.length - 1)], p1 = c1.pts[Math.min(k, c1.pts.length - 1)];
  if (k >= Math.min(c0.pts.length, c1.pts.length)) return null;
  return [lerp(p0[0], p1[0], t), lerp(p0[1], p1[1], t), lerp(p0[2], p1[2], t)];
}
function legSeam(a) {
  const { c0, c1, t } = seamCol(a);
  return { y: lerp(c0.legY, c1.legY, t), den: lerp(c0.legDen, c1.legDen, t) };
}

/** A small hardware piece centred at (x, y), rotated to the strap direction. */
function withFrame(ctx, x, y, ang, fn) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  fn();
  ctx.restore();
}

function drawBow(ctx, x, y, s, rgb) {
  ctx.fillStyle = css(rgb);
  ctx.beginPath();
  ctx.moveTo(x, y); ctx.quadraticCurveTo(x - s * 1.1, y - s * 0.9, x - s * 1.2, y); ctx.quadraticCurveTo(x - s * 1.1, y + s * 0.9, x, y);
  ctx.moveTo(x, y); ctx.quadraticCurveTo(x + s * 1.1, y - s * 0.9, x + s * 1.2, y); ctx.quadraticCurveTo(x + s * 1.1, y + s * 0.9, x, y);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - s * 0.15, y); ctx.lineTo(x - s * 0.55, y + s * 1.2); ctx.lineTo(x - s * 0.25, y + s * 1.1);
  ctx.moveTo(x + s * 0.15, y); ctx.lineTo(x + s * 0.55, y + s * 1.2); ctx.lineTo(x + s * 0.25, y + s * 1.1);
  ctx.fill();
  ctx.fillStyle = css(shade(rgb, -0.12));
  ctx.beginPath(); ctx.ellipse(x, y, s * 0.28, s * 0.34, 0, 0, Math.PI * 2); ctx.fill();
}

function drawGarters(ctx, p, y0, bandH, colors, lib) {
  const g = p.garter;
  // bows use the bow decal (falls back to a drawn bow only if it is missing)
  const bowDec = (lib.decals || []).find((d) => /bow/i.test(d.name));
  const bow = (c, x, y, h, rgb, under) => {
    const col = contrastOn(rgb, under);
    if (bowDec) drawDecal(c, bowDec, x, y, h, 0, col);
    else drawBow(c, x, y, h * 0.45, col);
  };
  const gc = g.accent ? colors.accent : colors.base;
  const dark = shade(gc, -0.13);
  const metal = HARDWARE[g.hardware] || shade(gc, 0.14);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.lineJoin = 'round';

  if (g.style === 'thigh') {
    // bridal-style thigh garter: a ruffled band around the upper thigh, on the skin above
    // the top or over the band
    const yb = clamp(lerp(Math.max(LEG_TOP + 40, y0 - 70), y0 + bandH * 0.5, g.thighY), LEG_TOP + 30, LEG_BOT - 40);
    const w = g.thighW;
    const lc = { lace: colors.lace || colors.accent, laceShade: colors.laceShade || dark };
    _lace = _lace || Object.assign(document.createElement('canvas'), { width: TEX, height: TEX });
    const lctx = _lace.getContext('2d');
    lctx.globalCompositeOperation = 'source-over';
    lctx.clearRect(0, 0, TEX, TEX);
    const lace = { style: g.ruffle, width: w * 0.8, scale: 1 };
    for (const fx of [(x) => x, mirrorLeg]) {
      const line = (dy) => { const pts = []; for (let x = LEG_X0; x <= LEG_X1; x += 3) pts.push([fx(x), yb + dy]); return fx === mirrorLeg ? pts.reverse() : pts; };
      drawLace(lctx, line(-w / 2 + 2), -1, lace, lc, false);
      drawLace(lctx, line(w / 2 - 2), 1, lace, lc, false);
    }
    ctx.drawImage(_lace, 0, 0);
    ctx.fillStyle = css(gc);
    for (const fx of [(x) => x, mirrorLeg]) {
      ctx.fillRect(Math.min(fx(LEG_X0), fx(LEG_X1)), yb - w / 2, LEG_X1 - LEG_X0 + 1, w);
      // gathered elastic: soft pleat lines
      ctx.strokeStyle = css(dark, 0.45);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = LEG_X0 + 4; x < LEG_X1; x += 9) { ctx.moveTo(fx(x), yb - w / 2 + 2); ctx.lineTo(fx(x + 2), yb + w / 2 - 2); }
      ctx.stroke();
      if (g.thighBow) bow(ctx, fx(FRONT), yb, w * 1.5, g.accent ? colors.base : colors.accent, gc);
    }
    ctx.restore();
    return;
  }

  // ---- suspender belt on the hip island (mirror-symmetric, meets itself at the back seam)
  const HX0 = 489, HX1 = 1559, CXh = 1024, HWh = 535;
  const top0 = lerp(930, 800, g.rise);
  const dd = (x) => clamp(Math.abs(x - CXh) / HWh, 0, 1);       // 0 front centre .. 1 back seam
  const beltTop = (x) => top0 + g.dipTop * 60 * (1 - dd(x)) ** 2.2;
  const beltBot = (x) => {
    let y = beltTop(x) + g.width + g.dipBot * 75 * (1 - dd(x)) ** 2.6;
    if (g.scallop) y += g.scallop * (0.5 - 0.5 * Math.cos(((Math.abs(x - CXh)) / g.scallopPeriod) * Math.PI * 2));
    return y;
  };
  if (g.beltLace) {
    const lctx = (_lace = _lace || Object.assign(document.createElement('canvas'), { width: TEX, height: TEX })).getContext('2d');
    lctx.globalCompositeOperation = 'source-over';
    lctx.clearRect(0, 0, TEX, TEX);
    const pts = []; for (let x = CXh; x <= HX1 + 6; x += 3) pts.push([x, beltBot(x) - 3]);
    drawLace(lctx, pts, 1, { style: g.ruffle, width: g.laceW || 14, scale: 1 }, { lace: colors.lace || colors.accent, laceShade: colors.laceShade || dark }, true);
    ctx.drawImage(_lace, 0, 0);
  }
  ctx.fillStyle = css(gc);
  ctx.beginPath();
  for (let x = HX0; x <= HX1; x += 2) (x === HX0 ? ctx.moveTo(x, beltTop(x)) : ctx.lineTo(x, beltTop(x)));
  for (let x = HX1; x >= HX0; x -= 2) ctx.lineTo(x, beltBot(x));
  ctx.closePath();
  ctx.fill();
  if (g.boning) {
    ctx.strokeStyle = css(dark, 0.7);
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const d of [0.18, 0.42, 0.66, 0.88]) for (const x of [CXh - d * HWh, CXh + d * HWh]) { ctx.moveTo(x, beltTop(x) + 4); ctx.lineTo(x, beltBot(x) - 4); }
    ctx.stroke();
  }
  // edge stitching
  ctx.strokeStyle = css(dark, 0.55);
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 3]);
  for (const f of [beltTop, beltBot]) {
    const off = f === beltTop ? 3.5 : -3.5;
    ctx.beginPath();
    for (let x = HX0; x <= HX1; x += 3) (x === HX0 ? ctx.moveTo(x, f(x) + off) : ctx.lineTo(x, f(x) + off));
    ctx.stroke();
  }
  ctx.setLineDash([]);
  if (!_seam) { ctx.restore(); return; }

  // ---- straps: around-the-leg positions (leg x): front ~370, outer side ~246, back ~125
  for (const key of ['front', 'side', 'back']) {
    const S = g[key];
    if (!S?.on) continue;
    const [p0, p1, lo, hi] = STRAP_SECTORS[key];
    const w = S.width / 2;
    const tilt = S.lean * 1.6;                     // leg px of travel per cm of height
    // keep the whole strap (both edges, at its widest) inside its sector
    const wMax = w * (1 + S.taper);
    const clampA = (a) => clamp(a, lo + wMax, hi - wMax);
    const a0 = clampA(lerp(p0, p1, S.pos));
    const yT = topAt(p, a0, y0);
    // leg part: clasp at the stocking top -> seam.  Both strap edges are carried
    // across the seam separately (each to the exact same 3D point on the hip), and
    // traced straight up the body from there, so the two sides meet pixel for pixel.
    const seamA = clampA(a0 + tilt * ((yT - legSeam(a0).y) / 7.6));
    const ls = legSeam(seamA);
    const legL = [[a0 - w, yT + 4], [seamA - w, legSeam(seamA - w).y]];
    const legR = [[a0 + w, yT + 4], [seamA + w, legSeam(seamA + w).y]];
    for (const e of [legL, legR]) {                 // run 5px on into the gutter
      const [p0, p1] = e, d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
      e.push([p1[0] + ((p1[0] - p0[0]) / d) * 5, p1[1] + ((p1[1] - p0[1]) / d) * 5]);
    }
    // hip part
    const hipL = [], hipR = [], hip = [];
    let reached = false;
    for (let k = 0; k < 40; k++) {
      const ww = w * (1 + S.taper * Math.min(1, (k / 14) ** 2));
      const c = clampA(seamA + tilt * k);
      const q = hipAt(c, k), qL = hipAt(c - ww, k), qR = hipAt(c + ww, k);
      if (!q || !qL || !qR) break;
      if (q[1] <= beltBot(q[0]) + 2 && hip.length) {
        // into the belt: finish a few px inside it
        const prev = hip[hip.length - 1], pL = hipL[hipL.length - 1], pR = hipR[hipR.length - 1];
        const yb = beltBot(q[0]);
        const t = clamp((prev[1] - yb) / Math.max(1e-3, prev[1] - q[1]), 0, 1);
        hip.push([lerp(prev[0], q[0], t), yb - 4, lerp(prev[2], Math.hypot(qR[0] - qL[0], qR[1] - qL[1]) / 2, t)]);
        hipL.push([lerp(pL[0], qL[0], t), Math.min(lerp(pL[1], qL[1], t), yb - 4)]);
        hipR.push([lerp(pR[0], qR[0], t), Math.min(lerp(pR[1], qR[1], t), yb - 4)]);
        reached = true;
        break;
      }
      hip.push([q[0], q[1], Math.hypot(qR[0] - qL[0], qR[1] - qL[1]) / 2]);
      hipL.push([qL[0], qL[1]]);
      hipR.push([qR[0], qR[1]]);
    }
    if (hip.length < 2) continue;
    for (const e of [hipL, hipR]) {                 // and 5px back past the seam
      const [p0, p1] = e, d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
      e.unshift([p0[0] - ((p1[0] - p0[0]) / d) * 5, p0[1] - ((p1[1] - p0[1]) / d) * 5]);
    }
    const band = (c, L, R, fx) => {
      c.beginPath();
      L.forEach(([x, y], i) => (i ? c.lineTo(fx(x), y) : c.moveTo(fx(x), y)));
      for (let i = R.length - 1; i >= 0; i--) c.lineTo(fx(R[i][0]), R[i][1]);
      c.closePath();
      c.fill();
    };
    for (const mir of [false, true]) {
      const legF = mir ? mirrorLeg : (x) => x;
      const hipF = mir ? (x) => 2048 - x : (x) => x;
      ctx.fillStyle = css(gc);
      band(ctx, legL, legR, legF);
      band(ctx, hipL, hipR, hipF);
      const end = hip[hip.length - 1], before = hip[Math.max(0, hip.length - 3)];
      const ang = Math.atan2(end[1] - before[1], end[0] - before[0]) + Math.PI / 2;
      // junction with the belt
      if (reached && g.tab !== 'none') {
        withFrame(ctx, hipF(end[0]), end[1] + 4, mir ? -ang : ang, () => {
          const hw = end[2];
          ctx.fillStyle = css(gc);
          ctx.beginPath();
          if (g.tab === 'flare') {
            ctx.moveTo(-hw, 20); ctx.quadraticCurveTo(-hw, 4, -hw * 2.3, -2); ctx.lineTo(hw * 2.3, -2); ctx.quadraticCurveTo(hw, 4, hw, 20);
          } else {
            ctx.roundRect(-hw * 1.5, -4, hw * 3, 26, 5);
          }
          ctx.closePath(); ctx.fill();
          if (g.tab === 'tab') {
            ctx.strokeStyle = css(dark, 0.6); ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]);
            ctx.beginPath(); ctx.roundRect(-hw * 1.5 + 3, -1, hw * 3 - 6, 20, 4); ctx.stroke(); ctx.setLineDash([]);
          }
        });
      }
      // length adjuster on the hip part
      if (g.buckle && hip.length > 4) {
        const i = Math.round((hip.length - 1) * g.buckleAt);
        const q = hip[i], qa = hip[Math.max(0, i - 1)], qb = hip[Math.min(hip.length - 1, i + 1)];
        const an = Math.atan2(qb[1] - qa[1], qb[0] - qa[0]) + Math.PI / 2;
        withFrame(ctx, hipF(q[0]), q[1], mir ? -an : an, () => {
          const hw = q[2] * 1.35;
          ctx.fillStyle = css(metal);
          ctx.beginPath(); ctx.roundRect(-hw, -q[2] * 0.75, hw * 2, q[2] * 1.5, 3); ctx.fill();
          ctx.fillStyle = css(gc);
          ctx.fillRect(-hw + 3, -q[2] * 0.15 - 1.5, hw * 2 - 6, 3);                   // centre bar + strap through it
          ctx.strokeStyle = css(shade(metal, -0.2)); ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.roundRect(-hw, -q[2] * 0.75, hw * 2, q[2] * 1.5, 3); ctx.stroke();
        });
      }
      // clasp on the stocking top
      const cx = legF(a0), cy = yT + 2;
      const legAng = Math.atan2(ls.y - yT, seamA - a0) + Math.PI / 2;
      withFrame(ctx, cx, cy, mir ? -legAng : legAng, () => {
        if (g.clasp === 'clip') {
          ctx.fillStyle = css(metal);
          ctx.beginPath(); ctx.roundRect(-w * 1.35, -w * 1.3, w * 2.7, w * 2.4, w * 0.5); ctx.fill();
          ctx.fillStyle = css(shade(metal, -0.25));
          ctx.beginPath(); ctx.ellipse(0, w * 0.2, w * 0.55, w * 0.6, 0, 0, Math.PI * 2); ctx.fill();
        } else if (g.clasp === 'ring') {
          ctx.strokeStyle = css(metal); ctx.lineWidth = Math.max(2, w * 0.45);
          ctx.beginPath(); ctx.ellipse(0, -w * 0.4, w * 1.05, w * 0.85, 0, 0, Math.PI * 2); ctx.stroke();
          ctx.fillStyle = css(gc);
          ctx.fillRect(-w * 0.9, w * 0.3, w * 1.8, w * 1.2);
        } else {
          ctx.fillStyle = css(gc);
          ctx.fillRect(-w, -w, w * 2, w * 2);
        }
      });
      if (g.clasp === 'bow') bow(ctx, cx, cy - w * 2.2, Math.max(16, w * 2.6), g.accent ? colors.base : colors.accent, gc);
    }
  }
  ctx.restore();
}
