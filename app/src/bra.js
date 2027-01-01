// Procedural bra generator for the VRoid body UV layout.
//
// The chest is part of the same torso UV island as the hips.  Front centre is
// x = 1024; the island's left/right edges are the two halves of the back seam.
// Landmarks (right half; the left half is the mirror image) were measured from
// the reference bras:
//   * band bottom  ~588 at the back, dipping to ~610 under each breast
//   * cup peak / front strap root around x ~1171; the front strap ends where the
//     island meets the shoulder at about (1177, 213)
//   * classic back strap rises from the band at x ~1463 to the shoulder at (1408, 266)
//   * racerback strap leaves the back seam around y ~360
// Everything is drawn mirror-symmetric, so the back seam always matches.

import { TEX, CX, HW, mulberry32, drawLace, LACE_STYLES, pickPrint, pickDecal, placeDecal } from './generator.js';
import { drawPrint } from './prints.js';
import { loopLogo } from './decals.js';
import { contrastOn } from './color.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const mirrorX = (x) => 2 * CX - x;
const X0 = CX, X1 = 1620;                       // sampled range (past the seam into the gutter)
const SEAM = 1553;
const NX = X1 - X0 + 1;

export const BRA_SHAPE_KEYS = ['coverage', 'plunge', 'cupShape', 'cupWidth', 'band', 'sides', 'length'];
export const BRA_RECT = { x: 456, y: 150, w: 1136, h: 500, scale: 4 };

/** Random bra parameters.  `keep` holds values for locked controls. */
export function randomBra(seed, keep = {}) {
  const rnd = mulberry32(seed ^ 0x2545f491);
  const r1 = rnd();
  const p = {
    seed,
    coverage: rnd(),
    plunge: rnd(),
    cupShape: rnd(),
    cupWidth: rnd(),
    band: rnd() ** 1.8,
    sides: rnd() < 0.72 ? rnd() * 0.22 : rnd(),
    straps: { style: r1 < 0.12 ? 'none' : r1 < 0.84 ? 'classic' : 'racer', width: lerp(7, 22, rnd() ** 1.5) },
    trim: { on: rnd() < 0.4, width: lerp(3, 9, rnd() ** 1.3) },
    bandAccent: { on: rnd() < 0.3 },
    seams: {
      underwire: rnd() < 0.45,
      vertical: rnd() < 0.2,
      horizontal: rnd() < 0.18,
      width: lerp(2.5, 5, rnd()),
      vPos: rnd(),
      hPos: rnd(),
    },
    lace: {
      on: rnd() < 0.07,
      style: Math.floor(rnd() * LACE_STYLES.length),
      width: lerp(8, 22, rnd()),
      scale: lerp(0.75, 1.3, rnd()),
      neckline: true,
      band: rnd() < 0.4,
    },
    flavor: { peakX: rnd() },
  };
  // lower length (camisole): usually 0; drawn last so older seeds keep their shape
  p.length = rnd() < 0.95 ? 0 : rnd() ** 1.2;
  p.print = { on: rnd() < 0.25, pick: rnd(), scale: lerp(0.3, 1.0, rnd()), ox: rnd(), oy: rnd(), swap: rnd() < 0.4, tonal: rnd() < 0.3, strength: rnd() };
  p.decal = { on: rnd() < 0.15, pick: rnd(), anchor: rnd(), scale: lerp(0.8, 1.3, rnd()), tint: true };
  for (const k of Object.keys(keep)) if (keep[k] !== undefined) p[k] = structuredClone(keep[k]);
  return p;
}

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

// band-bottom landmarks (right half), smooth-interpolated
const BAND_PTS = [[1000, 593], [1024, 593], [1088, 598], [1148, 610], [1248, 605], [1348, 594], [1448, 588], [1553, 588], [1650, 588]];
function baseBot(x) {
  let i = 0;
  while (i < BAND_PTS.length - 2 && BAND_PTS[i + 1][0] < x) i++;
  const p0 = BAND_PTS[Math.max(0, i - 1)], p1 = BAND_PTS[i], p2 = BAND_PTS[i + 1], p3 = BAND_PTS[Math.min(BAND_PTS.length - 1, i + 2)];
  const t = clamp((x - p1[0]) / (p2[0] - p1[0]), 0, 1);
  // Catmull-Rom on y (x spacing is near-uniform enough for a smooth curve)
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
}

function catmull(P, n) {
  const out = [];
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((c) => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)));
    }
  }
  out.push(P[P.length - 1]);
  return out;
}

function hermite(y0, m0, y1, m1, t, L) {
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * m0 * L + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * m1 * L;
}
const smooth01 = (t) => t * t * (3 - 2 * t);

function blurSym(arr, r, passes) {
  for (let p = 0; p < passes; p++) {
    const src = Float32Array.from(arr);
    for (let i = 0; i < arr.length; i++) {
      let s = 0;
      for (let k = -r; k <= r; k++) {
        let j = i + k;
        if (j < 0) j = -j;                  // mirror at the front centre
        s += src[Math.min(arr.length - 1, j)];
      }
      arr[i] = s / (2 * r + 1);
    }
  }
}

export function buildBraGeometry(p, uv) {
  const strapless = p.straps.style === 'none';
  // strapless cups are lower and rounder (a tall point needs a strap to hold it)
  const round = strapless ? lerp(0.55, 1, p.cupShape) : clamp(p.cupShape, 0, 1);
  const coverage = strapless ? p.coverage * 0.55 : p.coverage;
  const bandW = lerp(14, 104, p.band);
  const lower = lerp(0, 36, p.band);           // wide bands also sit a little lower
  const Bot = new Float32Array(NX), Top = new Float32Array(NX), T = new Float32Array(NX);
  for (let i = 0; i < NX; i++) {
    Bot[i] = baseBot(X0 + i) + lower;
    Top[i] = Bot[i] - bandW;
  }
  const at = (arr, x) => arr[clamp(Math.round(x - X0), 0, NX - 1)];

  const xP = 1171 + lerp(-14, 14, p.flavor.peakX);
  const yPeak = lerp(512, 368, coverage);
  const xS = lerp(1290, 1395, p.cupWidth);
  const ySideS = at(Top, xS);
  const goreLow = at(Top, CX) - 2;
  const goreHigh = Math.min(goreLow, Math.max(yPeak + 45, 500));
  const yGore = lerp(goreLow, goreHigh, p.plunge);

  // back / side height (racerback needs a high back to anchor its strap)
  let yBack = lerp(at(Top, SEAM), 372, p.sides);
  const racer = p.straps.style === 'racer';
  if (racer) yBack = Math.min(yBack, 372);

  const sIn = (yPeak - yGore) / (xP - CX);
  const sOut = (ySideS - yPeak) / (xS - xP);
  for (let i = 0; i < NX; i++) {
    const x = X0 + i;
    let y;
    if (x <= xP) {
      const L = xP - CX, t = (x - CX) / L;
      y = hermite(yGore, sIn * lerp(1, 1.9, round), yPeak, sIn * lerp(1, 0, round), t, L);
    } else if (x <= xS) {
      const L = xS - xP, t = (x - xP) / L;
      y = hermite(yPeak, sOut * lerp(1.5, 0, round), ySideS, 0, t, L);
    } else {
      const t = clamp((x - xS) / (SEAM - xS), 0, 1);
      y = Top[i] + (yBack - at(Top, SEAM)) * smooth01(t);
    }
    T[i] = Math.min(y, Top[i]);
  }
  blurSym(T, 3, 2);
  for (let i = 0; i < NX; i++) T[i] = Math.min(T[i], Top[i]);

  // ---- hem: the band bottom, lowered toward the bottom of the torso island by the
  // "lower length" slider (100 = the whole torso, never onto the legs).  The crotch
  // strip columns are excluded: there the torso ends at the hip line, not the strip tip.
  const Hem = Float32Array.from(Bot);
  const L = clamp(p.length || 0, 0, 1);
  if (L > 0 && uv?.bottom) {
    const xs = CX + 140;                         // clear of the crotch strip's flare
    const low = new Float32Array(NX);
    for (let i = 0; i < NX; i++) {
      const x = Math.min(X0 + i, SEAM);
      low[i] = Math.min(uv.bottom[x], uv.bottom[xs]) + 6;
    }
    blurSym(low, 12, 3);
    for (let i = 0; i < NX; i++) Hem[i] = Math.max(Bot[i], lerp(Bot[i], low[i], L));
  }

  return { T, Top, Bot, Hem, xP, yPeak, xS, yGore, yBack, bandW, racer, at: (arr, x) => at(arr, x) };
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

const css = ([r, g, b]) => `rgb(${r},${g},${b})`;

function curvePath(ctx, arr, from = X1, mirrorFirst = true) {
  // left half (mirrored) from the far gutter to the centre, then out to the right
  let first = true;
  if (mirrorFirst) {
    for (let x = from; x >= X0; x--) {
      const y = arr[x - X0];
      first ? ctx.moveTo(mirrorX(x), y) : ctx.lineTo(mirrorX(x), y);
      first = false;
    }
  }
  for (let x = X0; x <= from; x++) {
    const y = arr[x - X0];
    first ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    first = false;
  }
}

function cubicPts(P0, P1, P2, P3, n = 80) {
  const pts = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, m = 1 - t;
    pts.push([
      m * m * m * P0[0] + 3 * m * m * t * P1[0] + 3 * m * t * t * P2[0] + t * t * t * P3[0],
      m * m * m * P0[1] + 3 * m * m * t * P1[1] + 3 * m * t * t * P2[1] + t * t * t * P3[1],
    ]);
  }
  return pts;
}

/** strap as a filled ribbon; it flares smoothly into the garment at its root */
function fillStrap(ctx, pts, w, flare) {
  const L = [], R = [];
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
    const hw = w / 2 + flare * Math.exp(-s / 11);
    L.push([pts[i][0] - (ty / l) * hw, pts[i][1] + (tx / l) * hw]);
    R.push([pts[i][0] + (ty / l) * hw, pts[i][1] - (tx / l) * hw]);
  }
  for (const fx of [(x) => x, mirrorX]) {
    ctx.beginPath();
    L.forEach(([x, y], i) => (i ? ctx.lineTo(fx(x), y) : ctx.moveTo(fx(x), y)));
    for (let i = R.length - 1; i >= 0; i--) ctx.lineTo(fx(R[i][0]), R[i][1]);
    ctx.closePath();
    ctx.fill();
  }
}

function extend(pts, d) {
  const a = pts[pts.length - 2], b = pts[pts.length - 1];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [...pts, [b[0] + ((b[0] - a[0]) / l) * d, b[1] + ((b[1] - a[1]) / l) * d]];
}

let _lace = null;

/**
 * Render a bra into a 2048x2048 canvas (transparent elsewhere).
 * @returns {{canvas, geometry}}
 */
export function renderBra(p, colors, uv, canvas, lib = {}) {
  if (canvas.width !== TEX) canvas.width = TEX;
  if (canvas.height !== TEX) canvas.height = TEX;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, TEX, TEX);
  const g = buildBraGeometry(p, uv);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // ---- straps first: the garment is painted over them, so a strap in a different
  // colour stops cleanly where it meets the cup / band instead of running into it
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = css(p.bandAccent.on ? colors.accent : colors.base);
  const w = p.straps.width;
  if (p.straps.style !== 'none') {
    const P0 = [g.xP, g.yPeak + 18];
    const front = cubicPts(P0, [g.xP + 1, lerp(P0[1], 213, 0.35)], [1178, lerp(P0[1], 213, 0.75)], [1177, 213]);
    fillStrap(ctx, extend(front, 60), w, w * 0.9);
    if (g.racer) {
      const yR = g.yBack + 8;
      const back = cubicPts([1575, yR], [1520, yR], [1452, 300], [1408, 266]);
      fillStrap(ctx, extend(back, 40), w * 1.15, 0);
    } else {
      const yb = g.at(g.T, 1463) + 10;
      const back = cubicPts([1463, yb], [1463, lerp(yb, 266, 0.45)], [1452, 318], [1408, 266]);
      fillStrap(ctx, extend(back, 40), w, w * 0.9);
    }
  }

  // ---- garment body: between the top edge and the band bottom
  ctx.fillStyle = css(colors.base);
  ctx.beginPath();
  curvePath(ctx, g.T);
  for (let x = X1; x >= X0; x--) ctx.lineTo(x, g.Hem[x - X0]);
  for (let x = X0; x <= X1; x++) ctx.lineTo(mirrorX(x), g.Hem[x - X0]);
  ctx.closePath();
  ctx.fill();

  // ---- print on the garment body only (straps keep their plain colour)
  const pr = pickPrint(p.print, lib);
  if (pr) {
    ctx.save();
    ctx.beginPath();
    curvePath(ctx, g.T);
    for (let x = X1; x >= X0; x--) ctx.lineTo(x, g.Hem[x - X0]);
    for (let x = X0; x <= X1; x++) ctx.lineTo(mirrorX(x), g.Hem[x - X0]);
    ctx.closePath();
    ctx.clip();
    drawPrint(ctx, pr, pr.fixed ? { ...p.print, fixed: true } : p.print, colors, CX, TEX, HW);
    ctx.restore();
  }

  // ---- details on the fabric
  ctx.globalCompositeOperation = 'source-atop';
  const s = p.seams;
  if (s.underwire || s.vertical || s.horizontal) {
    ctx.strokeStyle = css(colors.seam);
    ctx.lineWidth = s.width;
    const both = (draw) => { for (const fx of [(x) => x, mirrorX]) { ctx.beginPath(); draw(fx); ctx.stroke(); } };
    if (s.underwire) {
      // underwire: a U under each breast along the edge loop where the breast meets
      // the body (measured from the reference bras), clipped to the fabric
      const UW = [[1041, 500], [1043, 526], [1049, 550], [1058, 568], [1070, 582], [1086, 594], [1106, 602], [1130, 607],
        [1155, 608.5], [1180, 606], [1203, 600], [1222, 590], [1237, 577], [1248, 560], [1255, 538], [1257, 512], [1254, 484]];
      const pts = catmull(UW, 8);
      both((fx) => pts.forEach(([x, y], i) => (i ? ctx.lineTo(fx(x), y) : ctx.moveTo(fx(x), y))));
    }
    if (s.vertical) {
      const xv = g.xP + lerp(-28, 34, s.vPos);
      both((fx) => {
        ctx.moveTo(fx(xv), g.at(g.T, xv) - 6);
        ctx.quadraticCurveTo(fx(xv + 10), (g.at(g.T, xv) + g.at(g.Top, xv)) / 2, fx(xv + 4), g.at(g.Top, xv) + 2);
      });
    }
    if (s.horizontal) {
      const yh = g.yPeak + (g.at(g.Top, g.xP) - g.yPeak) * lerp(0.3, 0.62, s.hPos);
      both((fx) => {
        ctx.moveTo(fx(CX), yh + 14);
        ctx.quadraticCurveTo(fx((CX + g.xS) / 2), yh - 16, fx(g.xS + 20), yh + 22);
      });
    }
  }
  if (p.bandAccent.on) {
    ctx.fillStyle = css(colors.accent);
    ctx.beginPath();
    curvePath(ctx, g.Top);
    for (let x = X1; x >= X0; x--) ctx.lineTo(x, g.Bot[x - X0] + 2);
    for (let x = X0; x <= X1; x++) ctx.lineTo(mirrorX(x), g.Bot[x - X0] + 2);
    ctx.closePath();
    ctx.fill();
  }
  if (p.trim.on) {
    ctx.strokeStyle = css(colors.accent);
    ctx.lineWidth = 2 * p.trim.width;
    ctx.beginPath();
    curvePath(ctx, g.T);
    ctx.stroke();
    ctx.beginPath();
    curvePath(ctx, g.Hem);
    ctx.stroke();
  }

  // ---- logo looped around the band (Signature): an elastic band along the bottom
  // hem, all the way around, with the logo repeating on it (like the panties' waistband)
  if (p.bandLogo && lib.brand?.sigLogo) {
    const hem = (x) => g.Hem[clamp(Math.round(x) - X0, 0, g.Hem.length - 1)];
    let room = Infinity;
    for (let x = X0; x <= SEAM; x += 4) room = Math.min(room, hem(x) - g.at(g.T, x));
    const bh = clamp(room - 4, 10, 26);
    const bandRgb = colors.accent;
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = css(bandRgb);
    ctx.beginPath();
    for (let x = X0; x <= X1; x++) (x === X0 ? ctx.moveTo(x, hem(x) - bh) : ctx.lineTo(x, hem(x) - bh));
    for (let x = X1; x >= X0; x--) ctx.lineTo(x, hem(x) + 4);
    for (let x = X0; x <= X1; x++) ctx.lineTo(mirrorX(x), hem(x) + 4);
    for (let x = X1; x >= X0; x--) ctx.lineTo(mirrorX(x), hem(x) - bh);
    ctx.closePath();
    ctx.fill();
    const pts = [];
    for (let x = SEAM + 10; x >= X0; x -= 3) pts.push([mirrorX(x), hem(x) - bh / 2]);
    for (let x = X0 + 3; x <= SEAM + 10; x += 3) pts.push([x, hem(x) - bh / 2]);
    loopLogo(ctx, lib.brand.sigLogo, pts, bh * 0.62, contrastOn(colors.base, bandRgb));
  }
  // ---- decal
  const dec = pickDecal(p.decal, lib);
  if (dec) {
    ctx.globalCompositeOperation = 'source-over';
    const mid = (x) => (g.at(g.Top, x) + g.at(g.Bot, x)) / 2;
    const bandH = (x) => g.at(g.Bot, x) - g.at(g.Top, x);
    const spots = [
      { x: CX, y: g.at(g.T, CX), angle: 0, below: true, bow: 1, logo: 0, room: g.at(g.Top, CX) - g.at(g.T, CX) + 30 },   // centre gore
      { x: CX, y: mid(CX), angle: 0, centre: true, bow: 1, logo: 1, room: bandH(CX) * 2.4 },                          // front band
      { x: SEAM, y: mid(SEAM - 2), angle: 0, centre: true, seam: true, bow: 1, logo: 1, room: bandH(SEAM - 2) * 2.4 }, // back band
    ];
    // side panels under the arms (a pair): roomy on most bras, good for wordmarks
    const xs = 1420, hemS = g.Hem[clamp(xs - X0, 0, g.Hem.length - 1)], tS = g.at(g.T, xs);
    spots.push({ x: xs, y: (tS + hemS) / 2, angle: 0, centre: true, pair: true, bow: 0, logo: 1, room: (hemS - tS) * 1.1 });
    if (p.straps.style !== 'none') spots.push({ x: g.xP, y: g.yPeak + 14, angle: 0, below: true, pair: true, bow: 1, logo: 0, room: 80 }); // strap base
    placeDecal(ctx, dec, p.decal, spots, colors);
  }

  // ---- lace (rare): above the neckline and/or below the band
  if (p.lace.on) {
    _lace = _lace || Object.assign(document.createElement('canvas'), { width: TEX, height: TEX });
    const lctx = _lace.getContext('2d');
    lctx.clearRect(0, 0, TEX, TEX);
    const lc = { lace: colors.lace || colors.accent, laceShade: colors.laceShade || colors.seam };
    const half = (arr) => { const pts = []; for (let x = X0; x <= SEAM + 12; x++) pts.push([x, arr[x - X0]]); return pts; };
    if (p.lace.neckline) drawLace(lctx, half(g.T), -1, p.lace, lc, true);
    if (p.lace.band) drawLace(lctx, half(g.Hem), 1, p.lace, lc, true);
    ctx.globalCompositeOperation = 'destination-over';
    ctx.drawImage(_lace, 0, 0);
  }

  // ---- keep inside the torso island (+gutter)
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(uv.allowed, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  return { canvas, geometry: g };
}

/** Style name from the finished parameters, in the references' naming. */
export function braName(p) {
  let n;
  if (p.length > 0.6) n = 'Camisole';
  else if (p.length > 0.15) n = 'Longline Bra';
  else if (p.straps.style === 'none') n = p.coverage < 0.2 ? 'Adhesive Bra' : 'Strapless Bra';
  else if (p.straps.style === 'racer') n = p.band > 0.7 ? 'Sports Bra' : 'Racerback Bra';
  else if (p.band > 0.82) n = 'Sports Bra';
  else if (p.plunge < 0.22) n = 'Plunge Bra';
  else if (p.cupShape < 0.3) n = p.band < 0.2 && !p.seams.underwire ? 'Bikini Bra' : 'Triangle Bra';
  else if (p.coverage < 0.3) n = 'Half Cup Bra';
  else if (p.coverage < 0.5 && p.plunge > 0.55) n = 'Balconette Bra';
  else if (p.coverage > 0.78) n = 'Full Cup Bra';
  else n = p.seams.underwire ? 'T-Shirt Bra' : 'Wireless Bra';
  const pre = p.lace.on ? 'Lace-Trim ' : p.trim.on ? 'Trimmed ' : '';
  return pre + n;
}
