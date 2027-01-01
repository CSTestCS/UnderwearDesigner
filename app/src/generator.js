// Procedural underwear-bottom generator for the VRoid body UV layout.
//
// Texture space (2048 x 2048): the hip part of the torso UV island is a wide
// band.  Front-centre is x = 1024; the island's left/right edges (x ~495 and
// ~1552) are the two halves of the back-centre ("butt") seam.  The narrow
// strip hanging down at the centre is the crotch; its tip is stitched in 3D to
// the bottom of the butt seam.
//
// Designs are drawn in an *extended* copy of the hip island's UV chart (the
// "virtual plane"), then
//   * hip-island texels copy the virtual plane directly, and
//   * leg texels near the hip look up the virtual plane through a precomputed
//     3D remap (tools/build_remap.py), so coverage and lace can continue onto the
//     legs with no seam, offset or change of scale.
//
// Every design is mirror-symmetric about x = 1024, so both halves of the back
// seam always meet with identical heights and slopes.  One half is described by
//   u in [0, 1]   0 = front centre, 1 = back seam (x = CX + u * HW)
//   T(u)          waist line
//   H(u)          leg-opening curve (the leg hole is everything below it)
//   floor         the hip island's bottom (+4px), except where the rear coverage
//                 deliberately extends onto the legs

export const TEX = 2048;
export const CX = 1024;           // mirror axis (between pixel 1023 and 1024)
export const HW = 529;            // pixels from front centre to the back seam
const UMAX = 1.25;                // virtual plane extends past the seam (legs, gutter)
const N = 1000;                   // curve samples over [0, UMAX]
const DU = UMAX / (N - 1);
const I_SEAM = Math.round(1 / DU);

import { drawPrint } from './prints.js';
import { contrastOn } from './color.js';
import { drawDecal, loopLogo } from './decals.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
export const xOf = (u) => CX + u * HW;
const mirrorX = (x) => 2 * CX - x;

// polynomial smooth-min (k = blend radius in pixels)
function smin(a, b, k) {
  if (!isFinite(a)) return b;
  if (!isFinite(b)) return a;
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return lerp(b, a, h) - k * h * (1 - h);
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w, h) {
  if (typeof document !== 'undefined') return Object.assign(document.createElement('canvas'), { width: w, height: h });
  return new OffscreenCanvas(w, h);
}

/* ------------------------------------------------------------------ */
/* UV layout                                                           */
/* ------------------------------------------------------------------ */

export class UVLayout {
  /**
   * @param {ImageData} island   white where the hip/torso island is
   * @param {CanvasImageSource} allowed  alpha = may paint (island + gutter)
   * @param {ArrayBuffer} [remap] leg_remap.bin
   */
  constructor(island, allowed, remap) {
    this.allowed = allowed;
    const d = island.data, W = island.width;
    // lowest island pixel per column (right half)
    this.bottom = new Float32Array(TEX);
    let last = 1185;
    for (let x = CX; x < TEX; x++) {
      let b = -1;
      for (let y = 1330; y > 700; y--) if (d[(y * W + x) * 4] > 127) { b = y + 1; break; }
      if (b < 0) b = last;
      this.bottom[x] = b;
      last = b;
    }
    let edge = CX;
    for (let x = CX; x < TEX; x++) if (d[(1000 * W + x) * 4] > 127) edge = x;
    this.edgeX = edge + 1;
    this.islandA = new Uint8Array(TEX * TEX);
    for (let i = 0; i < this.islandA.length; i++) this.islandA[i] = d[i * 4] > 127 ? 1 : 0;
    // right edge of the crotch strip per row (smoothed: raster edges are stair-stepped)
    const raw = new Float32Array(TEX);
    this.tipY = 0;
    for (let y = 0; y < TEX; y++) {
      let e = CX;
      for (let x = CX; x < CX + 200; x++) {
        if (d[(y * W + x) * 4] > 127) e = x + 1; else if (x > CX + 2) break;
      }
      raw[y] = e;
      if (y > 1150 && e > CX) this.tipY = y + 1;
    }
    this.strip = new Float32Array(TEX);
    for (let y = 0; y < TEX; y++) {
      let s = 0, n = 0;
      for (let k = -4; k <= 4; k++) {
        const yy = clamp(y + k, 0, TEX - 1);
        if (raw[yy] > CX || y > this.tipY) { s += raw[yy]; n++; }
      }
      this.strip[y] = n ? s / n : CX;
    }
    // allowed-mask alpha as bytes
    const ac = makeCanvas(TEX, TEX);
    const actx = ac.getContext('2d', { willReadFrequently: true });
    actx.drawImage(allowed, 0, 0);
    const ad = actx.getImageData(0, 0, TEX, TEX).data;
    this.allowedA = new Uint8Array(TEX * TEX);
    for (let i = 0; i < this.allowedA.length; i++) this.allowedA[i] = ad[i * 4 + 3];

    if (remap) {
      const dv = new DataView(remap);
      const n = dv.getUint32(0, true);
      this.remapIdx = new Uint32Array(n);
      this.remapX = new Float32Array(n);
      this.remapY = new Float32Array(n);
      let o = 4;
      for (let i = 0; i < n; i++, o += 12) {
        this.remapIdx[i] = dv.getUint32(o, true);
        this.remapX[i] = dv.getFloat32(o + 4, true);
        this.remapY[i] = dv.getFloat32(o + 8, true);
      }
      const g = dv.getUint32(o, true);
      o += 4;
      this.gutIdx = new Uint32Array(g);
      this.gutSrc = new Uint32Array(g);
      for (let i = 0; i < g; i++, o += 8) {
        this.gutIdx[i] = dv.getUint32(o, true);
        this.gutSrc[i] = dv.getUint32(o + 4, true);
      }
    }
  }
  /** shape_map.png (512x512): cavity of the body under the fabric, 0..1 */
  setShape(img) {
    const n = img.width, d = img.data;
    this.cavN = n;
    this.cavS = n / TEX;
    this.cavMap = new Float32Array(n * n);
    this.bulgeMap = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) {
      this.cavMap[i] = d[i * 4] / 255;
      this.bulgeMap[i] = d[i * 4 + 1] / 255;
    }
    const sample = (m) => (x, y) => {
      const fx = clamp(x * this.cavS - 0.5, 0, n - 1.001), fy = clamp(y * this.cavS - 0.5, 0, n - 1.001);
      const ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy, k = iy * n + ix;
      return lerp(lerp(m[k], m[k + 1], tx), lerp(m[k + n], m[k + n + 1], tx), ty);
    };
    this.cav = sample(this.cavMap);       // hollows the fabric bridges (crack, crotch, groin)
    this.bulge = sample(this.bulgeMap);   // domes the fabric is taut over (cheeks, belly, hips)
  }
  /** island bottom (y) at half-coordinate u (mirrored past the seam) */
  B(u) {
    if (u > 1) u = 2 - u;
    const x = clamp(xOf(Math.max(0, u)), CX, this.edgeX - 1);
    const i = Math.floor(x), f = x - i;
    return lerp(this.bottom[i], this.bottom[Math.min(i + 1, TEX - 1)], f);
  }
}

/* ------------------------------------------------------------------ */
/* Parameters                                                          */
/* ------------------------------------------------------------------ */

export const BRAND_IDS = ['simplicity', 'regency', 'allure', 'crosscut', 'party', 'regalia', 'signature', 'thatcher'];
export const SHAPE_KEYS = ['crotch', 'rear', 'rise', 'legShape', 'legShift', 'straightness'];
export const LACE_STYLES = ['Scallop', 'Floral', 'Picot', 'Ruffle', 'Eyelash', 'Zigzag'];

/** Random parameters.  `keep` holds values for locked controls. */
export function randomDesign(seed, keep = {}) {
  const rnd = mulberry32(seed);
  const p = {
    seed,
    crotch: rnd(),
    rear: rnd(),
    rise: rnd(),
    legShape: rnd(),
    legShift: rnd(),
    straightness: rnd(),
    trim: { on: rnd() < 0.45, width: lerp(3, 11, rnd() ** 1.3) },
    waistband: { on: rnd() < 0.4, width: lerp(8, 34, rnd()) },
    seams: {
      front: rnd() < 0.28,
      gusset: rnd() < 0.25,
      rear: rnd() < 0.25,
      side: rnd() < 0.12,
      width: lerp(2.5, 5.5, rnd()),
      frontPos: rnd(),
      frontLean: rnd(),
      gussetPos: rnd(),
      rearPos: rnd(),
      rearDrop: rnd(),
      sidePos: rnd(),
    },
    lace: {
      on: rnd() < 0.07,
      style: Math.floor(rnd() * LACE_STYLES.length),
      width: lerp(10, 28, rnd()),
      scale: lerp(0.75, 1.4, rnd()),
      legs: true,
      waist: rnd() < 0.75,
    },
    // hidden shape character, so equal sliders still vary a little
    flavor: { arc: rnd(), frontRound: rnd(), vDepth: rnd() },
  };
  const r = rnd();
  if (r < 0.15) p.lace.legs = false;
  if (!p.lace.legs) p.lace.waist = true;
  p.wrinkles = rnd() < 0.45 ? 0 : 0.15 + 0.6 * rnd();
  p.wrinkleSeed = (rnd() * 2 ** 31) >>> 0;
  p.wrinkleOpacity = 0.55 + 0.45 * rnd();
  p.print = {
    on: rnd() < 0.3,
    pick: rnd(),                 // which print (index into the print library)
    scale: lerp(0.3, 1.0, rnd()),
    ox: rnd(),
    oy: rnd(),
    swap: rnd() < 0.4,           // swap which palette colours the print layers take
    tonal: rnd() < 0.3,          // print in lighter/darker shades of the fabric colour
    strength: rnd(),             // textures (heather): how visible
  };
  p.decal = { on: rnd() < 0.12, pick: rnd(), anchor: rnd(), scale: lerp(0.8, 1.3, rnd()), tint: true };
  p.brand = BRAND_IDS[Math.floor(rnd() * BRAND_IDS.length)];
  for (const k of Object.keys(keep)) if (keep[k] !== undefined) p[k] = structuredClone(keep[k]);
  return p;
}

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

function bez(p0, p1, p2, p3, t) {
  const m = 1 - t;
  return [
    m * m * m * p0[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t * t * t * p3[0],
    m * m * m * p0[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t * t * t * p3[1],
  ];
}

/** Lower envelope of `src` offset upward by a disc of radius r (true normal offset). */
function discOffset(src, r) {
  const out = new Float32Array(N);
  const k = Math.ceil(r / (DU * HW));
  for (let i = 0; i < N; i++) {
    let m = Infinity;
    for (let j = Math.max(0, i - k); j <= Math.min(N - 1, i + k); j++) {
      const v = src[j];
      if (!isFinite(v)) continue;
      const dx = (j - i) * DU * HW;
      const h = r * r - dx * dx;
      if (h < 0) continue;
      m = Math.min(m, v - Math.sqrt(h));
    }
    out[i] = m;
  }
  return out;
}

export function buildGeometry(p, uv) {
  const round = p.flavor.frontRound;
  const c = clamp(p.crotch, 0, 1);
  const r = clamp(p.rear, 0, 1);

  // ---- crotch join: narrow designs leave the strip low and run up inside it
  // (like the Nier Thong), wide designs leave it where the hip band starts.
  let yWide = 1100;
  while (yWide < 1250 && uv.strip[yWide] - CX > 46) yWide++;
  yWide += 4;
  const yNarrow = Math.min(uv.tipY - 70, 1212);
  const yJ = Math.round(lerp(yNarrow, yWide, c ** 0.85));
  const xJ = uv.strip[yJ] + lerp(0.5, 2.5, c);
  const uJ = (xJ - CX) / HW;
  const taper = clamp((uv.strip[yJ - 6] - uv.strip[yJ + 24]) / 30, 0.08, 0.6);

  // ---- rear end of the leg opening.  Like the Brazilian Briefs reference, the
  // opening stops ~12px short of the butt seam, leaving a constant-width strip of
  // fabric down the seam so the rear joins the crotch instead of tapering to a point.
  const U_END = 1 - 12 / HW;
  let uE, yE, thE;
  if (r <= 0.5) {
    const t = r / 0.5;
    uE = U_END;
    yE = uv.B(U_END) + 4;
    thE = lerp(90, 42, t);
  } else {
    const t = (r - 0.5) / 0.5;
    uE = U_END;
    yE = uv.B(U_END) + 4;
    thE = lerp(42, 4, t);                         // full: runs along the island bottom
  }

  // ---- arch apex, kept proportionate so extremes stay smooth
  let bMin = Infinity;
  for (let u = uJ + 0.05; u <= Math.min(uE, 1); u += 0.01) bMin = Math.min(bMin, uv.B(u));
  let yPeak = lerp(bMin - 18, 800, p.legShape ** 0.85);
  const fF = lerp(0.5, 0.85, c), fB = 0.34;                      // min side width / side height
  const Wpx = (uE - uJ) * HW;
  const need = fF * (yJ - yPeak) + fB * (yE - yPeak);
  if (need > Wpx) yPeak = (fF * yJ + fB * yE - Wpx) / (fF + fB);
  yPeak = Math.min(yPeak, yJ - 30, yE - 20);
  const uPmin = uJ + (fF * (yJ - yPeak)) / HW;
  const uPmax = uE - (fB * (yE - yPeak)) / HW;
  const uP = lerp(uPmin, Math.max(uPmin, uPmax), lerp(0.08, 0.92, p.legShift));

  // ---- front side: Lame (superellipse) quarter from the strip to the apex.
  // Starts tangent to the strip edge, ends horizontal.  Exponent = crotch width:
  // high n hugs the strip then turns (narrow), low n sweeps out early (wide).
  const nF = lerp(3.1, 1.55, c) + (round - 0.5) * 0.3;
  const rise = yJ - yPeak;
  const leg = [];
  const STEPS = 260;
  for (let k = 0; k <= STEPS; k++) {
    const th = (k / STEPS) * (Math.PI / 2);
    const X = 1 - Math.pow(Math.cos(th), 2 / nF);
    const Y = Math.pow(Math.sin(th), 2 / nF);
    const y = yJ - rise * Y;
    const dd = yJ - y;
    const shear = (taper * dd * Math.exp(-dd / 28)) / HW;   // tangent continuity with the strip
    leg.push([uJ + (uP - uJ) * X + shear, y]);
  }
  // ---- back side: cubic from the apex to the rear end
  const E = [uE, yE];
  const backW = (uE - uP) * HW, backH = yE - yPeak;
  const lenB = Math.hypot(backW, backH) * 0.45;
  // cramped back side (tall drop in little width): let it end steeper and keep a
  // minimum handle at the apex so it turns smoothly instead of folding.  Roomy
  // shapes (ratio >= 0.8) are unchanged.
  const cramp = clamp(1 - backW / (0.8 * backH), 0, 1);
  const th = (Math.max(thE, lerp(thE, 76, cramp)) * Math.PI) / 180;
  const Q1 = [clamp(uE - (Math.cos(th) * lenB) / HW, uP + 0.01, uE), yE - Math.sin(th) * lenB];
  const q2 = (Q1[0] - uP) * lerp(0.3, 0.65, 1 - round);
  const Q2 = [uP + Math.max(q2, (cramp * 0.6 * backW) / HW), yPeak];
  const A = [uP, yPeak];
  for (let k = 1; k <= STEPS; k++) leg.push(bez(A, Q2, Q1, E, k / STEPS));
  for (let k = 1; k < leg.length; k++) if (leg[k][0] < leg[k - 1][0]) leg[k][0] = leg[k - 1][0];
  // the fabric never extends past the hip island onto the legs (only lace does):
  // softly clamp the opening to the island bottom (+4px gutter)
  // Behind the arch the opening keeps a minimum band of fabric above the island
  // bottom, so the rear never tapers to a sliver where it meets the crotch.
  const MIN_REAR = 15;
  for (const q of leg) {
    if (q[0] <= uJ + 0.02) continue;
    const behind = clamp((q[0] - uP) / 0.06, 0, 1);         // fades in behind the apex
    q[1] = smin(q[1], uv.B(q[0]) + 4 - MIN_REAR * behind, 10);
  }
  // CrossCut: facet the opening into straight runs between points of the curve
  // itself, so corners turn sharp while the cut keeps its proportions
  const sharp = clamp(p.sharp || 0, 0, 1);
  if (sharp) {
    const nodes = [0, 0.45, 0.8, 1, 1.35, 2].map((f) => Math.round(f * STEPS));
    const ref = leg.map((q) => q.slice());
    for (let n = 0; n < nodes.length - 1; n++) {
      const k0 = nodes[n], k1 = nodes[n + 1];
      for (let k = k0 + 1; k < k1; k++) {
        const t = (k - k0) / (k1 - k0);
        leg[k][0] = lerp(ref[k][0], lerp(ref[k0][0], ref[k1][0], t), sharp);
        leg[k][1] = lerp(ref[k][1], lerp(ref[k0][1], ref[k1][1], t), sharp);
      }
    }
    for (let k = 1; k < leg.length; k++) if (leg[k][0] < leg[k - 1][0]) leg[k][0] = leg[k - 1][0];
  }
  roundTurns(leg, uJ, uE, lerp(55, 6, sharp));

  const Hf = (u) => {
    if (u < uJ || u > uE) return Infinity;
    let a = 0, b = leg.length - 1;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      leg[m][0] <= u ? (a = m) : (b = m);
    }
    const [x0, y0] = leg[a], [x1, y1] = leg[b];
    return x1 > x0 ? lerp(y0, y1, (u - x0) / (x1 - x0)) : Math.min(y0, y1);
  };

  // ---- sampled curves
  const H = new Float32Array(N), B = new Float32Array(N), F = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const u = i * DU;
    const um = u > 1 ? 2 - u : u;
    H[i] = Hf(um);
    B[i] = uv.B(um);
    F[i] = B[i] + 4;                                               // garment floor = island bottom
  }

  // ---- waist line
  const minBand = 24;
  const yRise = lerp(985, 765, p.rise);
  const band = Math.max(minBand, yPeak - yRise);
  const base = yPeak - band;
  const vDepth = clamp(0.55 * (1160 - yPeak), 40, 200) * lerp(0.6, 1.1, p.flavor.vDepth);
  const vC = Math.min(base + vDepth, 1080);
  const arc = lerp(3, 20, p.flavor.arc);
  const follow0 = discOffset(H, band);            // leg curve offset by the band, along its normal
  const clear = discOffset(H, minBand);
  const T = new Float32Array(N), C = new Float32Array(N);
  const soft = lerp(0.035, 0.003, sharp);        // rounds the V at the front centre
  for (let i = 0; i < N; i++) {
    const u = i * DU;
    const um = u > 1 ? 2 - u : u;
    const us = Math.sqrt(um * um + soft * soft) - soft;
    const q = us < uP ? Math.pow(1 - us / uP, 1.7) : 0;
    const line = base + (vC - base) * q;
    const follow = smin(line, follow0[i], 70);
    const flat = yRise + arc * Math.cos(Math.PI * um) ** 2;
    T[i] = lerp(follow, flat, p.straightness);
    C[i] = Math.min(clear[i], B[i] - minBand - 14);
  }
  // Lipschitz limit: the waist may only fall gently away from the leg arch, so any
  // height the arch forces upward flows on smoothly toward the seam (no steps)
  const slopeLimit = () => {
    const dx = DU * HW;
    for (let i = 1; i <= I_SEAM; i++) T[i] = Math.min(T[i], T[i - 1] + 0.42 * dx);
    for (let i = I_SEAM - 1; i >= 0; i--) T[i] = Math.min(T[i], T[i + 1] + 1.1 * dx);
    for (let i = I_SEAM + 1; i < N; i++) T[i] = T[2 * I_SEAM - i] ?? T[i];
  };
  for (let it = 0; it < 10; it++) {
    for (let i = 0; i < N; i++) T[i] = Math.max(742, smin(T[i], C[i] - 6, 45));
    slopeLimit();
    smoothSym(T, Math.round(lerp(10, 3, sharp)), 2);
  }
  smoothSym(T, Math.round(lerp(26, 4, sharp)), 3);
  for (let i = 0; i < N; i++) T[i] = Math.max(742, smin(T[i], C[i] - 2, 20));
  smoothSym(T, 8, 3);

  // ---- full leg-opening edge (right side), for trims and lace:
  // crotch-strip tip -> up the strip edge -> leg curve -> along the floor to the seam
  const edge = [];
  for (let y = uv.tipY - 2; y > yJ; y -= 2) edge.push([uv.strip[y] + 0.5, y]);
  for (const [u, y] of leg) edge.push([xOf(u), y]);
  if (uE < 1) {
    for (let u = uE + 0.004; u <= 1.0001; u += 0.004) edge.push([xOf(u), uv.B(u) + 4]);
  }
  const legEdge = smoothPolyline(edge, 3);

  return { uJ, uE, uP, yJ, yE, yPeak, T, H, B, F, Hf, leg, legEdge, minBand };
}

/**
 * Round turns of the leg opening that are tighter than radius R (px): a disc of
 * radius R is rolled along the inside of the opening (morphological opening of the
 * hole).  Curves already gentler than R are left exactly as they are.
 */
function roundTurns(leg, uJ, uE, R) {
  const M = Math.max(2, Math.ceil((uE - uJ) * HW));
  const H = new Float32Array(M + 1);
  let k = 0;
  for (let i = 0; i <= M; i++) {
    const u = uJ + ((uE - uJ) * i) / M;
    while (k < leg.length - 2 && leg[k + 1][0] < u) k++;
    const [x0, y0] = leg[k], [x1, y1] = leg[k + 1];
    H[i] = x1 > x0 ? lerp(y0, y1, clamp((u - x0) / (x1 - x0), 0, 1)) : Math.min(y0, y1);
  }
  const step = ((uE - uJ) * HW) / M;                 // px per sample
  const r = Math.ceil(R / step);
  const disc = Float32Array.from({ length: 2 * r + 1 }, (_, j) => {
    const d = (j - r) * step;
    return Math.sqrt(Math.max(0, R * R - d * d));
  });
  const yc = new Float32Array(M + 1);
  for (let v = 0; v <= M; v++) {
    let m = -Infinity;
    for (let j = -r; j <= r; j++) {
      const w = v + j;
      if (w < 0 || w > M) continue;                  // past the ends: no constraint
      m = Math.max(m, H[w] + disc[j + r]);
    }
    yc[v] = m;
  }
  const out = new Float32Array(M + 1);
  for (let u = 0; u <= M; u++) {
    let m = Infinity;
    for (let j = -r; j <= r; j++) {
      const v = u + j;
      if (v < 0 || v > M) continue;
      m = Math.min(m, yc[v] - disc[j + r]);
    }
    out[u] = Math.max(H[u], m);
  }
  out[0] = H[0];
  out[M] = H[M];
  leg.length = 0;
  for (let i = 0; i <= M; i++) leg.push([uJ + ((uE - uJ) * i) / M, out[i]]);
}

function smoothPolyline(pts, r) {
  const out = pts.map((p) => p.slice());
  for (let pass = 0; pass < 2; pass++) {
    const src = out.map((p) => p.slice());
    for (let i = 1; i < src.length - 1; i++) {
      let sx = 0, sy = 0, n = 0;
      for (let k = -r; k <= r; k++) {
        const j = clamp(i + k, 0, src.length - 1);
        sx += src[j][0]; sy += src[j][1]; n++;
      }
      out[i] = [sx / n, sy / n];
    }
  }
  return out;
}

// box-blur passes with mirrored boundaries at u=0 (front centre) and u=1 (seam)
function smoothSym(arr, r, passes) {
  const idx = (j) => {
    if (j < 0) j = -j;
    if (j > I_SEAM) j = 2 * I_SEAM - j;
    return clamp(j, 0, N - 1);
  };
  for (let p = 0; p < passes; p++) {
    const src = Float32Array.from(arr);
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += src[idx(i + k)];
      arr[i] = s / (2 * r + 1);
    }
  }
}

const Tat = (g, u) => {
  const f = clamp(u / DU, 0, N - 1), i = Math.floor(f), t = f - i;
  return lerp(g.T[i], g.T[Math.min(i + 1, N - 1)], t);
};

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

const css = ([r, g, b]) => `rgb(${r},${g},${b})`;

function topPath(ctx, g) {
  for (let i = N - 1; i >= 0; i--) {
    const x = mirrorX(xOf(i * DU));
    i === N - 1 ? ctx.moveTo(x, g.T[i]) : ctx.lineTo(x, g.T[i]);
  }
  for (let i = 1; i < N; i++) ctx.lineTo(xOf(i * DU), g.T[i]);
}

function holePath(ctx, g, side) {
  const sx = side > 0 ? (x) => x : mirrorX;
  const first = g.leg[0], last = g.leg[g.leg.length - 1];
  ctx.moveTo(sx(xOf(first[0])), 1600);
  for (const [u, y] of g.leg) ctx.lineTo(sx(xOf(u)), y);
  ctx.lineTo(sx(xOf(last[0])), 1600);
  ctx.closePath();
}

function floorPath(ctx, g) {
  ctx.moveTo(mirrorX(xOf(UMAX)), 1700);
  for (let i = N - 1; i >= 0; i--) ctx.lineTo(mirrorX(xOf(i * DU)), g.F[i]);
  for (let i = 1; i < N; i++) ctx.lineTo(xOf(i * DU), g.F[i]);
  ctx.lineTo(xOf(UMAX), 1700);
  ctx.closePath();
}

function strokePolyline(ctx, pts, mirror) {
  const run = (fx) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(fx(x), y) : ctx.moveTo(fx(x), y)));
    ctx.stroke();
  };
  run((x) => x);
  if (mirror) run(mirrorX);
}

// u on the front side of the leg arch where H(u) == y
function uOnFront(g, y) {
  let a = g.uJ, b = g.uP;
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    g.Hf(m) > y ? (a = m) : (b = m);
  }
  return (a + b) / 2;
}

/** Faux-seam curves (right-half coordinates, mirrored when drawn). */
export function seamCurves(g, s) {
  const curves = [];
  const room = (u) => (isFinite(g.Hf(u)) ? g.Hf(u) - Tat(g, u) : g.B[0] - Tat(g, u));
  if (s.front) {
    const uTop = lerp(Math.max(0.03, g.uJ * 0.55), Math.max(g.uJ + 0.04, g.uP * 0.85), s.frontPos);
    const uBot = clamp(uTop + lerp(-0.12, 0.07, s.frontLean), g.uJ + 0.012, g.uP);
    const y0 = Tat(g, uTop) - 8;
    const y1 = g.Hf(uBot) + 10;
    if (y1 - y0 > 55) {
      const mx = (xOf(uTop) + xOf(uBot)) / 2 + lerp(-14, 14, s.frontLean);
      curves.push({ mirror: true, p0: [xOf(uTop), y0], c: [mx, (y0 + y1) / 2], p1: [xOf(uBot), y1] });
    }
  }
  if (s.gusset) {
    const y = lerp(g.yJ - 20, g.yJ - (g.yJ - g.yPeak) * 0.45, s.gussetPos);
    const u = uOnFront(g, y);
    if (y - Tat(g, 0) > 40 && u > 0.02) {
      curves.push({ mirror: false, p0: [mirrorX(xOf(u)) - 10, y], c: [CX, y + 18 + 14 * s.gussetPos], p1: [xOf(u) + 10, y] });
    }
  }
  if (s.rear && g.uE - g.uP > 0.06) {
    const u0 = lerp(g.uE - 0.02, g.uP + 0.02, lerp(0.15, 0.75, s.rearPos));
    const yStart = g.Hf(u0);
    const top1 = Tat(g, 1), bot1 = g.F[I_SEAM];
    const yEnd = clamp(yStart + lerp(-10, 80, s.rearDrop), top1 + 28, bot1 - 14);
    if (bot1 - top1 > 60 && yStart - Tat(g, u0) > 20) {
      const x0 = xOf(u0) - 6, x1 = xOf(1.06);
      curves.push({ mirror: true, p0: [x0, yStart + 8], c: [(x0 + x1) / 2, Math.min(yStart, yEnd) - 12], p1: [x1, yEnd + (yEnd - yStart) * 0.06] });
    }
  }
  if (s.side) {
    const u = lerp(g.uP, Math.max(g.uP, g.uE - 0.03), lerp(0.2, 0.8, s.sidePos));
    if (isFinite(g.Hf(u)) && room(u) > 50) {
      const y0 = Tat(g, u) - 8, y1 = g.Hf(u) + 10;
      curves.push({ mirror: true, p0: [xOf(u), y0], c: [xOf(u) + 8, (y0 + y1) / 2], p1: [xOf(u) + 4, y1] });
    }
  }
  return curves;
}

/* ------------------------------------------------------------------ */
/* Wrinkles (paint only: never changes the cut)                         */
/* ------------------------------------------------------------------ */
// Worn briefs crease where the body's 3D shape lets the fabric bridge a hollow and
// stay taut over convex areas.  A cavity map baked from the model (shape_map.png)
// says how deep each spot of the hip island sits under the fabric bridging it: the
// crack between the buttocks, the crotch and the groin are hollows, while the cheek
// apexes, belly and hip bones are convex.  Folds start in the hollows and follow
// the shape out of them, fading as the surface turns convex, so they wrap around
// the buttocks instead of crossing them.  On top of that:
//  - tension lines from the gusset to the hip bones (front)
//  - sag folds along the lower rear edge (under the cheeks)
//  - short gathers along the waist and leg elastic
//  - soft compression folds across the front (higher rises)
// The wrinkle seed picks a style (density, length, curl, waviness, forking, the mix
// of families), so designs crease differently.  Every fold has a fixed rank, so
// raising the slider only adds folds and deepens them.

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

function ribbonPts(ctx, pts, W, profile, fx) {
  const n = pts.length;
  if (n < 2) return;
  const L = [], R = [];
  for (let k = 0; k < n; k++) {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(n - 1, k + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    const w = (W * profile(k / (n - 1))) / 2;
    L.push([pts[k][0] - dy * w, pts[k][1] + dx * w]);
    R.push([pts[k][0] + dy * w, pts[k][1] - dx * w]);
  }
  ctx.beginPath();
  L.forEach(([x, y], i) => (i ? ctx.lineTo(fx(x), y) : ctx.moveTo(fx(x), y)));
  for (let i = n - 1; i >= 0; i--) ctx.lineTo(fx(R[i][0]), R[i][1]);
  ctx.closePath();
  ctx.fill();
}

const lens = (t) => Math.pow(Math.sin(Math.PI * t), 0.75);              // tapered both ends
const hang = (t) => Math.pow(1 - t, 1.1) * Math.min(1, 0.35 + 4 * t);   // widest where it starts
const quadPts = (A, C, B, n = 16) => {
  const out = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, m = 1 - t;
    out.push([m * m * A[0] + 2 * m * t * C[0] + t * t * B[0], m * m * A[1] + 2 * m * t * C[1] + t * t * B[1]]);
  }
  return out;
};

function wrinkleStyle(seed) {
  const r = mulberry32((seed ^ 0x51ed270b) >>> 0);
  const on = (pOff) => (r() < pOff ? 0 : lerp(0.5, 1.25, r()));
  return {
    density: lerp(0.7, 1.4, r()),
    len: lerp(0.65, 1.45, r()),
    width: lerp(0.75, 1.35, r()),
    lift: lerp(0.2, 1.1, r()),            // how much hollow folds climb as they leave
    curl: lerp(-0.35, 0.35, r()),         // swirl around the hollow
    inertia: lerp(0.45, 0.85, r()),       // stiff fabric keeps straighter folds
    wave: r() < 0.4 ? lerp(0.5, 2.5, r()) : 0,
    branch: r() < 0.5 ? lerp(0.1, 0.45, r()) : 0,
    stop: lerp(0.05, 0.16, r()),
    hollow: lerp(0.75, 1.3, r()),
    tension: on(0.3),
    sag: on(0.35),
    gather: on(0.15),
    pucker: on(0.25),
    belly: on(0.6),
    crack: on(0.3),
    wrap: r(),                            // how hard folds bend around the domes
    taut: lerp(0.62, 0.9, r()),           // bulge above which fabric lies smooth
    crackN: Math.round(lerp(3, 7, r())),
  };
}

function drawWrinkles(ctx, p, g, uv, colors, topInset, legInset) {
  const amt = clamp(p.wrinkles, 0, 1);
  const op = clamp(p.wrinkleOpacity ?? 1, 0, 1);
  if (!amt || !op) return;
  const S = wrinkleStyle(p.wrinkleSeed >>> 0);
  const base = colors.base;
  const luma = 0.3 * base[0] + 0.59 * base[1] + 0.11 * base[2];
  const shade = mix(base, [0, 0, 0], luma < 70 ? 0.45 : 0.2);
  const light = mix(base, [255, 255, 255], luma < 70 ? 0.16 : luma > 200 ? 0.5 : 0.22);
  const uOf = (x) => (x - CX) / HW;
  const waist = (x) => Tat(g, uOf(x));
  const lower = (x) => {
    const u = uOf(x), h = g.Hf(u);
    if (isFinite(h)) return h;
    return u < g.uJ ? uv.tipY : uv.B(u) + 4;
  };
  const inFabric = (x, y, m) => x >= CX && x <= xOf(1.002) && y > waist(x) + m + topInset && y < lower(x) - m;
  const vis = (rank) => op * clamp((amt * 1.1 - rank) / 0.25, 0, 1);
  const folds = [];
  const add = (pts, W, prof, rank, k = 1) => {
    const s = vis(rank);
    if (s > 0 && pts.length > 1) folds.push({ pts, W, prof, a: s * lerp(0.35, 0.85, amt) * k });
  };
  const shrinkTo = (A, B) => {
    for (let k = 0; k < 12 && !inFabric(B[0], B[1], 6); k++) B = [lerp(A[0], B[0], 0.85), lerp(A[1], B[1], 0.85)];
    return inFabric(B[0], B[1], 6) ? B : null;
  };
  const shared = mulberry32(((p.wrinkleSeed >>> 0) ^ 0x2c1b3c6d) >>> 0);
  const crackSeeds = [];
  for (let k = 0; k < 40; k++) crackSeeds.push([shared(), shared(), shared()]);

  for (const side of [1, -1]) {
    const fx = side > 0 ? (x) => x : mirrorX;
    // the same stream for both halves: the folds mirror, like a garment pulled evenly
    const R = mulberry32(((p.wrinkleSeed >>> 0) ^ 0x9e3779b9) >>> 0);
    const j = (a) => (R() * 2 - 1) * a;
    const cav = (x, y) => (uv.cav ? uv.cav(x, y) : 0);          // right half for both: exact mirror
    const grad = (x, y) => [(cav(x + 6, y) - cav(x - 6, y)) / 12, (cav(x, y + 6) - cav(x, y - 6)) / 12];
    // occupancy grid keeps hollow folds from piling onto each other
    const CELL = 14, occ = new Set();
    let nHollow = 0;
    const maxHollow = Math.round(lerp(3, 7, (S.density - 0.7) / 0.7));
    const cell = (x, y) => ((x / CELL) | 0) * 4096 + ((y / CELL) | 0);
    const mark = (pts) => pts.forEach(([x, y]) => occ.add(cell(x, y)));

    const bulge = (x, y) => (uv.bulge ? uv.bulge(x, y) : 0);
    const bgrad = (x, y) => [(bulge(x + 8, y) - bulge(x - 8, y)) / 16, (bulge(x, y + 8) - bulge(x, y - 8)) / 16];
    // -- hollow folds: traced out of the body's hollows along the 3D shape; they
    // leave the hollow, climb a little (the fabric is pulled down into it) and bend
    // around the domes of the cheeks instead of running over them
    const trace = (x, y, c0, dir0, maxLen) => {
      const pts = [[x, y]];
      let d = dir0, len = 0, ph = R() * 6.28;
      const own = new Set([cell(x, y)]);
      while (len < maxLen) {
        const gr = grad(x, y);
        let vx = -gr[0], vy = -gr[1];
        const gl = Math.hypot(vx, vy);
        if (gl > 2e-3) { vx /= gl; vy /= gl; } else { vx = d[0]; vy = d[1]; }
        vy -= S.lift;
        vx += -vy * S.curl; vy += vx * S.curl;
        let n = Math.hypot(vx, vy) || 1;
        vx /= n; vy /= n;
        vx = lerp(vx, d[0], S.inertia); vy = lerp(vy, d[1], S.inertia);
        // deflect around domes: remove (and slightly reverse) the uphill part
        const bg = bgrad(x, y), bl = Math.hypot(bg[0], bg[1]);
        if (bl > 1e-4) {
          const ux = bg[0] / bl, uy = bg[1] / bl, up = vx * ux + vy * uy;
          if (up > 0) { const k = up * lerp(1, 1.6, S.wrap); vx -= k * ux; vy -= k * uy; }
        }
        n = Math.hypot(vx, vy) || 1;
        d = [vx / n, vy / n];
        const w = S.wave ? Math.sin(ph + len / 14) * S.wave * 0.35 : 0;
        const nx = x + d[0] * 3 - d[1] * w, ny = y + d[1] * 3 + d[0] * w;
        if (!inFabric(nx, ny, 3)) break;
        const ce = cell(nx, ny);
        if (len > 12 && occ.has(ce) && !own.has(ce)) break;
        own.add(ce);
        x = nx; y = ny; len += 3;
        pts.push([x, y]);
        if (len > 15 && (bulge(x, y) > S.taut || cav(x, y) < S.stop * (len > maxLen * 0.5 ? 1 : 0.3))) break;
      }
      return { pts, len, d };
    };
    const hollow = (x, y, c0, rankBias) => {
      if (nHollow >= maxHollow || occ.has(cell(x, y))) return;
      const gr = grad(x, y), gl = Math.hypot(gr[0], gr[1]);
      if (gl < 1e-3) return;
      const maxLen = lerp(60, 190, c0) * S.len * lerp(0.6, 1.3, R());
      let dx = -gr[0] / gl, dy = -gr[1] / gl - S.lift;
      const dn = Math.hypot(dx, dy) || 1;
      const t = trace(x, y, c0, [dx / dn, dy / dn], maxLen);
      // short stubs don't read as fabric folds: keep only real runs
      if (t.len < Math.max(48, maxLen * 0.45)) return;
      nHollow++;
      const W = lerp(2.8, 7.5, amt) * S.width * (0.55 + 0.6 * c0) * lerp(0.75, 1.25, R());
      const rank = (1 - c0) * 0.5 + R() * 0.45 + rankBias;
      add(t.pts, W, hang, rank);
      mark(t.pts);
      if (S.branch && R() < S.branch && t.pts.length > 12) {
        const at = t.pts[Math.floor(t.pts.length * lerp(0.35, 0.6, R()))];
        const a = (R() < 0.5 ? -1 : 1) * lerp(0.3, 0.6, R());
        const d = [Math.cos(a) * t.d[0] - Math.sin(a) * t.d[1], Math.sin(a) * t.d[0] + Math.cos(a) * t.d[1]];
        const b = trace(at[0], at[1], c0 * 0.6, d, t.len * 0.5);
        if (b.len > 36) { add(b.pts, W * 0.6, lens, rank + 0.1); mark(b.pts); }
      }
    };
    if (uv.cav) {
      // along the crack (shared by both halves so creases meet across it)
      const nC = Math.round(S.crackN * S.density);
      for (const [a, b] of crackSeeds.slice(0, nC)) {
        const y = lerp(waist(xOf(1)) + 20, lower(xOf(0.99)) - 6, Math.sqrt(a));   // more toward the bottom
        const x = xOf(lerp(0.965, 0.995, b));
        const c0 = cav(x, y);
        if (c0 > 0.2) hollow(x, y, Math.min(1, c0 * 1.1), -0.05);
      }
      // anywhere else the body is hollow under the fabric
      const step = 22 / S.density;
      const cands = [];
      for (let y = 760; y < 1300; y += step) {
        for (let x = CX + 2; x < xOf(0.96); x += step) {
          const px = x + j(step * 0.45), py = y + j(step * 0.45);
          if (!inFabric(px, py, 4)) continue;
          const c0 = cav(px, py);
          if (c0 > 0.3 && R() < c0 * S.hollow) cands.push([px, py, Math.min(1, c0)]);
        }
      }
      cands.sort((a, b) => b[2] - a[2]);
      for (const [x, y, c0] of cands) hollow(x, y, c0, 0);
    }

    // -- tension lines from the gusset toward the hip bone
    const yO = g.yJ - 6;
    if (S.tension && yO - waist(CX) > 70) {
      const n = 2 + Math.floor(R() * 3);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        const uEnd = lerp(g.uJ + 0.04, Math.max(g.uJ + 0.1, g.uP * 0.95), t) + j(0.03);
        const xe = xOf(uEnd), room = lower(xe) - waist(xe);
        const A = [xOf(g.uJ * 0.55 + j(0.01) + 0.02 * t), yO - lerp(8, 40, t) + j(6)];
        let B = [xe, waist(xe) + topInset + room * lerp(0.15, 0.5, R())];
        if (!(B = shrinkTo(A, B)) || Math.hypot(B[0] - A[0], B[1] - A[1]) < 40) continue;
        const C = [lerp(A[0], B[0], 0.5) + j(8), lerp(A[1], B[1], 0.5) + lerp(4, 20, R())];
        add(quadPts(A, C, B), lerp(3, 7, amt) * S.width * lerp(0.8, 1.2, R()), lens, 0.08 + 0.75 * t + j(0.05), S.tension);
      }
    }

    // -- sag folds following the lower rear edge (under the cheeks)
    if (S.sag) {
      const n = 1 + Math.floor(R() * 3);
      for (let k = 0; k < n; k++) {
        const u0 = Math.min(0.985, Math.max(g.uP + 0.08, lerp(0.97, 0.75, k / 2.5) + j(0.03)));
        const u1 = Math.max(g.uP + 0.03, u0 - lerp(0.1, 0.24, R()));
        const d0 = lerp(14, 40, R());
        const pts = [];
        for (let i = 0; i <= 16; i++) {
          const u = lerp(u0, u1, i / 16), x = xOf(u);
          pts.push([x, lower(x) - d0 - Math.sin((Math.PI * i) / 16) * lerp(4, 16, R() * 0 + 0.5)]);
        }
        if (!pts.every(([x, y]) => inFabric(x, y, 3))) continue;
        add(pts, lerp(2.5, 5.5, amt) * S.width, lens, 0.35 + 0.2 * k + j(0.08), S.sag);
      }
    }

    // -- soft compression folds across the front (only where there is room)
    if (S.belly) {
      const n = 1 + Math.floor(R() * 3);
      for (let k = 0; k < n; k++) {
        const u0 = lerp(0.02, 0.25, R()), u1 = u0 + lerp(0.08, 0.16, R());
        const xa = xOf(u0), xb = xOf(u1);
        const top = Math.max(waist(xa), waist(xb)) + topInset + 24, bot = Math.min(lower(xa), lower(xb), g.yJ) - 40;
        if (bot - top < 30) continue;
        const y = lerp(top, bot, R());
        const A = [xa, y + j(5)], B = [xb, y + j(8)];
        add(quadPts(A, [(xa + xb) / 2, y + lerp(-8, 8, R())], B), lerp(2, 4.5, amt) * S.width, lens, 0.5 + R() * 0.45, S.belly);
      }
    }

    // -- waist elastic gathers
    if (S.gather) {
      for (let u = 0.04 + R() * 0.04; u < 1.0; u += (lerp(28, 15, amt) / S.density + j(6)) / HW) {
        const sideBias = Math.min(1, u / 0.45);
        const rank = 0.15 + 0.75 * (1 - sideBias) + R() * 0.35;
        const x = xOf(u);
        const y0 = waist(x) + topInset + 1;
        const len = lerp(8, 26, R()) * lerp(0.7, 1.2, amt) * S.len;
        if (lower(x) - y0 < len + 14) continue;
        const slope = (waist(x + 5) - waist(x - 5)) / 10;
        const lean = -slope * len + j(4);
        add(quadPts([x, y0], [x + lean * 0.4 + j(2), y0 + len * 0.5], [x + lean, y0 + len], 6), lerp(2.5, 4.5, amt) * S.width, hang, rank, S.gather);
      }
    }

    // -- leg elastic puckers (along the opening, pointing into the fabric)
    if (S.pucker) {
      const E = g.legEdge;
      let acc = R() * 20;
      for (let i = 2; i < E.length - 2; i++) {
        const [x, y] = E[i];
        acc += Math.hypot(x - E[i - 1][0], y - E[i - 1][1]);
        if (acc < lerp(30, 18, amt) / S.density) continue;
        acc = j(5);
        const u = uOf(x);
        if (u > 1.01) continue;
        const rank = (u > g.uP ? 0.25 : 0.6) + R() * 0.4;
        let tx = E[i + 2][0] - E[i - 2][0], ty = E[i + 2][1] - E[i - 2][1];
        const d = Math.hypot(tx, ty) || 1;
        tx /= d; ty /= d;
        let nx = -ty, ny = tx;
        if (Math.abs(ty) > 0.8 ? nx > 0 : ny > 0) { nx = -nx; ny = -ny; }
        const len = lerp(7, 18, R()) * lerp(0.7, 1.15, amt);
        const A = [x + nx * (legInset + 1), y + ny * (legInset + 1)], B = [A[0] + nx * len, A[1] + ny * len];
        if (!inFabric(B[0], B[1], 2)) continue;
        add(quadPts(A, [(A[0] + B[0]) / 2 + j(1.5), (A[1] + B[1]) / 2], B, 6), lerp(2.2, 4, amt) * S.width, hang, rank, S.pucker);
      }
    }

    // -- paint: a thin highlight on the upper side, then the fold's shade
    for (const f of folds) {
      const P0 = f.pts[0], P1 = f.pts[f.pts.length - 1];
      const dx = P1[0] - P0[0], dy = P1[1] - P0[1], dl = Math.hypot(dx, dy) || 1;
      let nx = -dy / dl, ny = dx / dl;
      if (ny > 0) { nx = -nx; ny = -ny; }
      const o = f.W * 0.95;
      const a = Math.min(1, f.a);
      ctx.fillStyle = `rgba(${light[0]},${light[1]},${light[2]},${(0.75 * a).toFixed(3)})`;
      ribbonPts(ctx, f.pts.map(([x, y]) => [x + nx * o, y + ny * o]), f.W * 0.55, f.prof, fx);
      ctx.fillStyle = `rgba(${shade[0]},${shade[1]},${shade[2]},${a.toFixed(3)})`;
      ribbonPts(ctx, f.pts, f.W, f.prof, fx);
    }
    folds.length = 0;
  }
}

function strokeCurve(ctx, c) {
  const draw = (fx) => {
    ctx.beginPath();
    ctx.moveTo(fx(c.p0[0]), c.p0[1]);
    ctx.quadraticCurveTo(fx(c.c[0]), c.c[1], fx(c.p1[0]), c.p1[1]);
    ctx.stroke();
  };
  draw((x) => x);
  if (c.mirror) draw(mirrorX);
}

/** Thinnest garment thickness between waist and leg opening. */
function minThickness(g) {
  let m = Infinity;
  for (let i = 0; i < N; i++) if (isFinite(g.H[i]) && i * DU <= 1) m = Math.min(m, g.H[i] - g.T[i]);
  return m;
}

/* ------------------------------------------------------------------ */
/* Outer trim (lace)                                                   */
/* ------------------------------------------------------------------ */

// outer-edge profile (0..1 of the lace depth) at phase f in [0,1)
const PROFILES = {
  Scallop: (f) => 0.5 + 0.5 * Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2)),
  Floral: (f) => {
    // big scallop with a small notch at its crown
    const big = Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2));
    const notch = Math.exp(-(((f - 0.5) / 0.06) ** 2)) * 0.12;
    return 0.42 + 0.58 * big - notch;
  },
  Picot: (f) => {
    const d = Math.abs(f - 0.5) / 0.22;
    return 0.38 + (d < 1 ? 0.62 * Math.sqrt(1 - d * d) : 0);
  },
  Ruffle: (f) => 0.74 + 0.26 * Math.cos(2 * Math.PI * f),
  Eyelash: (f) => {
    const d = Math.abs(f - 0.5) / 0.14;
    const spike = d < 1 ? (1 - d) ** 1.6 : 0;
    return 0.3 + 0.12 * Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2)) + 0.58 * spike;
  },
  Zigzag: (f) => 0.45 + 0.55 * (1 - Math.abs(2 * f - 1)),
};
const PERIOD = { Scallop: 1.25, Floral: 1.6, Picot: 0.85, Ruffle: 1.0, Eyelash: 0.75, Zigzag: 1.0 };

/** resample a polyline at ~step px with arc length, tangents and left normals */
function resample(pts, step) {
  const out = [];
  let acc = 0;
  out.push({ x: pts[0][0], y: pts[0][1], s: 0 });
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const L = Math.hypot(x1 - x0, y1 - y0);
    if (L < 1e-6) continue;
    let t = step - carry;
    while (t <= L) {
      out.push({ x: x0 + ((x1 - x0) * t) / L, y: y0 + ((y1 - y0) * t) / L, s: acc + t });
      t += step;
    }
    carry = L - (t - step);
    acc += L;
  }
  const last = pts[pts.length - 1];
  out.push({ x: last[0], y: last[1], s: acc });
  for (let i = 0; i < out.length; i++) {
    const a = out[Math.max(0, i - 3)], b = out[Math.min(out.length - 1, i + 3)];
    const tx = b.x - a.x, ty = b.y - a.y, l = Math.hypot(tx, ty) || 1;
    out[i].nx = -ty / l; // right-hand normal (screen coords, y down)
    out[i].ny = tx / l;
  }
  return { pts: out, length: acc };
}

/**
 * Draw lace outward from a path.
 * @param side  +1: lace on the right-hand side of travel, -1: left-hand side
 * @param phase0  'start' (pattern anchored at the path start) — periods are fitted
 *                so a whole number fits the path, which keeps mirrored/closed loops seamless
 */
export function drawLace(lctx, pts, side, lace, colors, mirror) {
  const style = LACE_STYLES[lace.style] || 'Scallop';
  const W = lace.width;
  const prof = PROFILES[style];
  const { pts: P, length } = resample(pts, 1.5);
  if (length < 10) return;
  const target = W * PERIOD[style] * lace.scale;
  const count = Math.max(1, Math.round(length / target));
  const per = length / count;
  const inset = 5;
  const run = (fx) => {
    lctx.fillStyle = css(colors.lace);
    lctx.beginPath();
    for (let i = 0; i < P.length; i++) {
      const q = P[i];
      const f = (q.s / per) % 1;
      const d = W * prof(f);
      const x = q.x + side * q.nx * d, y = q.y + side * q.ny * d;
      i ? lctx.lineTo(fx(x), y) : lctx.moveTo(fx(x), y);
    }
    for (let i = P.length - 1; i >= 0; i--) {
      const q = P[i];
      lctx.lineTo(fx(q.x - side * q.nx * inset), q.y - side * q.ny * inset);
    }
    lctx.closePath();
    lctx.fill('nonzero');

    // openwork (holes) and details, placed per repeat at its centre
    const at = (s, depth) => {
      // nearest resampled point to arc length s
      const i = clamp(Math.round((s / length) * (P.length - 1)), 0, P.length - 1);
      const q = P[i];
      return [fx(q.x + side * q.nx * depth), q.y + side * q.ny * depth, q];
    };
    const hole = (x, y, rr) => {
      lctx.moveTo(x + rr, y);
      lctx.arc(x, y, rr, 0, Math.PI * 2);
    };
    lctx.save();
    lctx.globalCompositeOperation = 'destination-out';
    lctx.beginPath();
    for (let k = 0; k < count; k++) {
      const sc = (k + 0.5) * per;
      if (style === 'Scallop') {
        const [x, y] = at(sc, W * 0.55); hole(x, y, W * 0.13);
        const [x2, y2] = at(k * per, W * 0.28); hole(x2, y2, W * 0.07);
      } else if (style === 'Floral') {
        const [x, y, q] = at(sc, W * 0.56);
        const pr = W * 0.17;
        for (let a = 0; a < 5; a++) {
          const ang = (a / 5) * Math.PI * 2 + Math.PI / 2;
          const ox = Math.cos(ang) * pr, oy = Math.sin(ang) * pr;
          // rotate petals with the path normal so the flower follows the edge
          const rx = ox * q.ny * side + oy * q.nx * side, ry = -ox * q.nx * side + oy * q.ny * side;
          hole(x + (fx === mirrorX ? -rx : rx), y + ry, W * 0.085);
        }
        const [x2, y2] = at(k * per, W * 0.3); hole(x2, y2, W * 0.06);
      } else if (style === 'Picot') {
        for (let m = 0; m < 2; m++) { const [x, y] = at(k * per + (m + 0.25) * per / 2, W * 0.19); hole(x, y, W * 0.06); }
      } else if (style === 'Eyelash') {
        const [x, y] = at(k * per, W * 0.17); hole(x, y, W * 0.055);
      } else if (style === 'Zigzag') {
        const [x, y] = at(sc, W * 0.42); hole(x, y, W * 0.1);
      }
    }
    lctx.fill();
    lctx.restore();

    if (style === 'Ruffle') {
      // pleat lines in a darker shade
      lctx.strokeStyle = css(colors.laceShade);
      lctx.lineWidth = Math.max(1.2, W * 0.07);
      lctx.lineCap = 'round';
      lctx.beginPath();
      for (let k = 0; k < count * 2; k++) {
        const [x0, y0] = at((k + 0.5) * per / 2, W * 0.12);
        const [x1, y1] = at((k + 0.5) * per / 2, W * 0.62);
        lctx.moveTo(x0, y0);
        lctx.lineTo(x1, y1);
      }
      lctx.stroke();
    }
  };
  run((x) => x);
  if (mirror) run(mirrorX);
}

/* ------------------------------------------------------------------ */
/* Main render                                                         */
/* ------------------------------------------------------------------ */

let _ext = null, _lace = null;

/**
 * Render a design into a 2048x2048 canvas (transparent outside the garment).
 * Paints the hip island directly and continues onto the legs via the remap.
 * @returns {{canvas, geometry, virtual}}
 */
export function renderDesign(p, colors, uv, canvas, lib = {}) {
  if (canvas.width !== TEX) canvas.width = TEX;      // resizing reallocates: only when needed
  if (canvas.height !== TEX) canvas.height = TEX;
  _ext = _ext || makeCanvas(TEX, TEX);
  _lace = _lace || makeCanvas(TEX, TEX);
  // GPU-backed: nothing reads these back except the lace remap (lace only)
  const ctx = _ext.getContext('2d');
  const lctx = _lace.getContext('2d', { willReadFrequently: true });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, TEX, TEX);
  lctx.clearRect(0, 0, TEX, TEX);
  const g = buildGeometry(p, uv);
  const thin = minThickness(g);
  const lace = p.lace || { on: false };
  const laceColors = { lace: colors.lace || colors.accent, laceShade: colors.laceShade || colors.seam };

  // ---- garment body: below the waist, above the floor, minus the leg holes
  ctx.fillStyle = css(colors.base);
  ctx.beginPath();
  topPath(ctx, g);
  ctx.lineTo(xOf(UMAX), 1700);
  ctx.lineTo(mirrorX(xOf(UMAX)), 1700);
  ctx.closePath();
  ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  for (const side of [1, -1]) {
    ctx.beginPath();
    holePath(ctx, g, side);
    ctx.fill();
  }
  ctx.beginPath();
  floorPath(ctx, g);
  ctx.fill();

  // ---- print: under everything else, so wrinkles, seams and trims cover it
  const pr = pickPrint(p.print, lib);
  if (pr) drawPrint(ctx, pr, pr.fixed ? { ...p.print, fixed: true } : p.print, colors, CX, TEX, HW);

  // ---- details only paint on existing fabric
  ctx.globalCompositeOperation = 'source-atop';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (p.wrinkles > 0) {
    const top = p.waistband.on ? Math.min(p.waistband.width, Math.max(6, thin * 0.6)) : p.trim.on ? 3 : 0;
    const legIn = p.trim.on ? Math.min(p.trim.width, Math.max(3, thin * 0.4)) : 0;
    drawWrinkles(ctx, p, g, uv, colors, top, legIn);
  }
  if (p.seams.front || p.seams.gusset || p.seams.rear || p.seams.side) {
    ctx.strokeStyle = css(colors.seam);
    ctx.lineWidth = p.seams.width;
    for (const cv of seamCurves(g, p.seams)) strokeCurve(ctx, cv);
  }
  if (p.trim.on) {
    const w = Math.min(p.trim.width, Math.max(3, thin * 0.4));
    ctx.strokeStyle = css(colors.accent);
    ctx.lineWidth = 2 * w;
    strokePolyline(ctx, g.legEdge, true);
    if (!p.waistband.on) {
      ctx.beginPath();
      topPath(ctx, g);
      ctx.stroke();
    }
  }
  if (p.waistband.on) {
    const w = Math.min(p.waistband.width, Math.max(6, thin * 0.6));
    ctx.strokeStyle = css(colors.accent);
    ctx.lineWidth = 2 * w;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    topPath(ctx, g);
    ctx.stroke();
    if (w > 14) {
      ctx.strokeStyle = css(colors.seam);
      ctx.lineWidth = 2;
      ctx.beginPath();
      offsetTop(ctx, g, w);
      ctx.stroke();
    }
  }

  // ---- logo looped around the waistband (Signature)
  ctx.globalCompositeOperation = 'source-atop';
  if (p.bandLogo && p.waistband.on && lib.brand?.sigLogo) {
    const w = Math.min(p.waistband.width, Math.max(6, thin * 0.6));
    const pts = [];
    for (let i = Math.round(1.02 / DU); i >= 0; i -= 2) pts.push([mirrorX(xOf(i * DU)), g.T[i] + w / 2]);
    for (let i = 2; i <= Math.round(1.02 / DU); i += 2) pts.push([xOf(i * DU), g.T[i] + w / 2]);
    loopLogo(ctx, lib.brand.sigLogo, pts, w * 0.62, contrastOn(colors.base, colors.accent));
  }
  // ---- decal (bow, logo) at a spot that makes sense for it
  ctx.globalCompositeOperation = 'source-over';
  const dec = pickDecal(p.decal, lib);
  if (dec) {
    const top = p.waistband.on ? Math.min(p.waistband.width, Math.max(6, thin * 0.6)) : p.trim.on ? 3 : 0;
    const legIn = p.trim.on ? Math.min(p.trim.width, Math.max(3, thin * 0.4)) : 0;
    placeDecal(ctx, dec, p.decal, underwearSpots(g, uv, top, legIn, dec), colors);
  }

  // ---- outer trim (lace): sticks out from the edges onto the skin, under the fabric
  if (lace.on) {
    if (lace.legs) drawLace(lctx, g.legEdge, 1, lace, laceColors, true);
    if (lace.waist) {
      const half = [];
      for (let i = 0; i <= Math.round(1.04 / DU); i++) half.push([xOf(i * DU), g.T[i]]);
      drawLace(lctx, half, -1, lace, laceColors, true);
    }
  }
  if (lace.on) {
    ctx.globalCompositeOperation = 'destination-over';
    ctx.drawImage(_lace, 0, 0);
  }
  ctx.globalCompositeOperation = 'source-over';

  composeOutput(_ext, lace.on ? _lace : null, uv, canvas);
  return { canvas, geometry: g, virtual: _ext };
}

/** hip island: copy the virtual plane; legs: sample the lace through the 3D remap. */
let _legImg, _legC, _legDirty = false;
function composeOutput(ext, laceCanvas, uv, out) {
  // island + gutter: a GPU mask instead of a per-pixel copy
  const octx = out.getContext('2d');
  octx.setTransform(1, 0, 0, 1, 0, 0);
  octx.globalCompositeOperation = 'copy';
  octx.drawImage(ext, 0, 0);
  octx.globalCompositeOperation = 'destination-in';
  octx.drawImage(uv.allowed, 0, 0);
  octx.globalCompositeOperation = 'source-over';
  // legs only ever receive lace (never fabric, trims or seams)
  if (!uv.remapIdx || !laceCanvas) return;
  _legC = _legC || makeCanvas(TEX, TEX);
  const lg = _legC.getContext('2d');
  _legImg = _legImg || lg.createImageData(TEX, TEX);
  const d = _legImg.data;
  if (_legDirty) {
    for (const k of uv.remapIdx) d[k * 4 + 3] = 0;
    for (const k of uv.gutIdx) d[k * 4 + 3] = 0;
  }
  _legDirty = true;
  const s = laceCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, TEX, TEX).data;
  const RI = uv.remapIdx, RX = uv.remapX, RY = uv.remapY;
  for (let k = 0; k < RI.length; k++) {
    const x = RX[k] - 0.5, y = RY[k] - 0.5;
    if (x < 0 || y < 0 || x >= TEX - 1 || y >= TEX - 1) continue;
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
    if (uv.islandA[Math.round(RY[k]) * TEX + Math.round(RX[k])]) continue;   // lace tucked under the fabric
    // premultiplied bilinear
    let r = 0, gg = 0, b = 0, a = 0;
    for (let j = 0; j < 4; j++) {
      const xx = x0 + (j & 1), yy = y0 + (j >> 1);
      const w = ((j & 1) ? fx : 1 - fx) * ((j >> 1) ? fy : 1 - fy);
      const o = (yy * TEX + xx) * 4;
      const aw = s[o + 3] * w;
      r += s[o] * aw; gg += s[o + 1] * aw; b += s[o + 2] * aw; a += aw;
    }
    if (a < 1) continue;
    const o = RI[k] * 4;
    d[o] = r / a; d[o + 1] = gg / a; d[o + 2] = b / a; d[o + 3] = a;
  }
  const GI = uv.gutIdx, GS = uv.gutSrc;
  for (let k = 0; k < GI.length; k++) {
    const o = GI[k] * 4, so = RI[GS[k]] * 4;
    if (d[o + 3]) continue;
    d[o] = d[so]; d[o + 1] = d[so + 1]; d[o + 2] = d[so + 2]; d[o + 3] = d[so + 3];
  }
  lg.putImageData(_legImg, 0, 0);
  octx.globalCompositeOperation = 'destination-over';     // the island keeps priority in the gutter
  octx.drawImage(_legC, 0, 0);
  octx.globalCompositeOperation = 'source-over';
}

// path parallel to the waist line, `d` pixels inside the fabric
function offsetTop(ctx, g, d) {
  const pts = [];
  for (let i = N - 1; i >= 1; i--) pts.push([mirrorX(xOf(i * DU)), g.T[i]]);
  for (let i = 0; i < N; i++) pts.push([xOf(i * DU), g.T[i]]);
  let first = true;
  for (let k = 0; k < pts.length; k++) {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    let nx = -ty / l, ny = tx / l;
    if (ny < 0) { nx = -nx; ny = -ny; }
    const x = pts[k][0] + nx * d, y = pts[k][1] + ny * d;
    first ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    first = false;
  }
}

/* ------------------------------------------------------------------ */
/* Similarity                                                          */
/* ------------------------------------------------------------------ */

// Region of the texture that contains every hip design, sampled at 1/4 res.
export const MATCH_RECT = { x: 456, y: 720, w: 1136, h: 600, scale: 4 };

/** Downsampled alpha coverage (0..1) of a 2048 texture, for shape matching. */
export function coverageMask(source, rect = MATCH_RECT) {
  const { x, y, w, h, scale } = rect;
  const cw = w / scale, ch = h / scale;
  const c = makeCanvas(cw, ch);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, x, y, w, h, 0, 0, cw, ch);
  const d = ctx.getImageData(0, 0, cw, ch).data;
  const m = new Float32Array(cw * ch);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] / 255;
  return m;
}

/** Soft IoU of two coverage masks. */
export function similarity(a, b) {
  let inter = 0, uni = 0;
  for (let i = 0; i < a.length; i++) {
    inter += Math.min(a[i], b[i]);
    uni += Math.max(a[i], b[i]);
  }
  return uni > 0 ? inter / uni : 0;
}

/* ------------------------------------------------------------------ */
/* Naming                                                              */
/* ------------------------------------------------------------------ */

/**
 * Name the cut the way underwear is usually sold, from the finished geometry:
 * rear coverage (thong / tanga / cheeky / brief / full), side height (string),
 * leg cut (high cut / French cut), rise and width of the sides (hipster, boyshort).
 */
export function cutMetrics(p, g, uv) {
  const T = (u) => Tat(g, u);
  const bottom = (u) => Math.min(uv.B(u) + 4, isFinite(g.Hf(u)) ? g.Hf(u) : Infinity);
  // fraction of the back (behind the hip) that is fabric
  let cov = 0, k = 0;
  for (let u = 0.72; u <= 0.99; u += 0.01, k++) {
    const top = T(u), full = uv.B(u) + 4 - top;
    cov += clamp((bottom(u) - top) / Math.max(1, full), 0, 1);
  }
  const rear = cov / k;
  // narrowest fabric height across the hip
  let side = Infinity;
  for (let u = g.uJ + 0.05; u <= Math.min(g.uE, 0.98); u += 0.01) side = Math.min(side, bottom(u) - T(u));
  const rise = clamp((985 - T(0.5)) / 220, 0, 1);
  return { rear, side, rise };
}

export function cutName(p, g, uv) {
  const { rear, side, rise } = cutMetrics(p, g, uv);
  const leg = p.legShape;
  const string = side < 45;
  const hip = side > 115 && leg < 0.4;

  let name;
  // thresholds calibrated on the generator's range (~0.44 thong .. ~0.96 full)
  if (rear < 0.53) {
    name = string ? 'String Thong' : leg > 0.75 ? 'High Cut Thong'
      : p.waistband.on && p.waistband.width > 22 ? 'Band Thong'
        : rise > 0.7 ? 'High Rise Thong' : rise > 0.4 ? 'Mid Rise Thong' : 'Thong';
  } else if (rear < 0.63) {
    name = string ? 'String Tanga' : side > 95 ? 'Thong Brief' : rise < 0.3 ? 'Low Rise Tanga' : 'Tanga';
  } else if (rear < 0.75) {
    name = string ? 'String Bikini' : hip ? 'Cheeky Hipsters' : rise > 0.7 ? 'Cheeky High Rise'
      : rise < 0.3 ? 'Low Rise Cheeky' : leg > 0.6 ? 'Brazilian Briefs' : 'Cheeky Briefs';
  } else if (rear < 0.9) {
    name = string ? 'String Bikini' : leg > 0.75 ? (rise > 0.55 ? 'French Cut' : 'High Cut Briefs')
      : hip ? (rise > 0.65 ? 'High Rise Hipsters' : 'Hipsters')
        : rise < 0.35 ? 'Bikini Brief' : rise > 0.72 ? 'High Rise Briefs' : 'Briefs';
  } else {
    name = leg < 0.12 && side > 150 ? 'Boyshort' : leg > 0.75 ? 'French Cut'
      : hip ? (rise > 0.65 ? 'High Rise Hipsters' : 'Hipsters')
        : rise > 0.65 ? 'Full Coverage Briefs' : 'Full Briefs';
  }
  if (p.lace?.on) name = 'Lace-Trim ' + name;
  else if (p.trim.on) name = 'Trimmed ' + name;
  return name;
}

/* ------------------------------------------------------------------ */
/* Print / decal selection and decal spots (shared with the bra)       */
/* ------------------------------------------------------------------ */

/** The print to use: a brand print when forced, else one from the library. */
export function pickPrint(pp, lib) {
  if (!pp?.on) return null;
  if (pp.force === 'signature') return lib.brand?.sigPrint || null;
  if (pp.force === 'thatcher') return lib.brand?.thatcher || null;
  const prints = lib.prints || [];
  return prints.length ? prints[Math.min(prints.length - 1, Math.floor(pp.pick * prints.length))] : null;
}

export function pickDecal(dp, lib) {
  if (!dp?.on) return null;
  if (dp.force === 'sigLogo') return lib.brand?.sigLogo || null;
  if (dp.force === 'sigS') return lib.brand?.sigS || null;
  const decals = lib.decals || [];
  if (dp.force === 'bow') return decals.find((d) => /bow/i.test(d.name)) || decals[0] || null;
  return decals.length ? decals[Math.min(decals.length - 1, Math.floor(dp.pick * decals.length))] : null;
}

const isLogo = (dec) => dec.w / dec.h > 1.8;      // wide images read as wordmarks

/** Candidate spots on briefs: [{x, y, angle, pair, seam, logo, bow, room}] (right half). */
function underwearSpots(g, uv, top, legIn, dec) {
  const T = (u) => Tat(g, u);
  const bottom = (u) => {
    const h = g.Hf(u);
    return isFinite(h) ? h : u < g.uJ ? uv.tipY : uv.B(u) + 4;
  };
  const slope = (u) => Math.atan2(T(u + 0.01) - T(u - 0.01), 0.02 * HW);
  const spots = [];
  // centre front, just under the waist
  spots.push({ u: 0, y: T(0) + top, angle: 0, below: true, bow: 1, logo: 1, room: bottom(0.01) - T(0) - top });
  // hips, on the waist line (a pair)
  const uh = clamp(g.uP, 0.3, 0.62);
  spots.push({ u: uh, y: T(uh) + top, angle: slope(uh), below: true, pair: true, bow: 1, logo: 1, room: bottom(uh) - T(uh) - top });
  // centre back, under the waist, straddling the butt seam
  spots.push({ u: 1, y: T(1) + top, angle: 0, below: true, seam: true, bow: 1, logo: 1, room: uv.B(1) - T(1) - top });
  // on the leg opening at its highest point (a pair)
  spots.push({ u: g.uP, y: g.yPeak - legIn, angle: 0, above: true, pair: true, bow: 1, logo: 0, room: g.yPeak - T(g.uP) - top });
  // wordmarks: across one cheek, or low on the front panel
  const uc = 0.8;
  spots.push({ u: uc, y: (T(uc) + bottom(uc)) / 2, angle: slope(uc) * 0.5, centre: true, bow: 0, logo: 1, room: bottom(uc) - T(uc) - top });
  spots.push({ u: 0, y: lerp(T(0) + top, g.yJ, 0.5), angle: 0, centre: true, bow: 0, logo: 1, room: g.yJ - T(0) - top });
  return spots;
}

/** Choose a spot the decal fits and draw it (pairs mirrored, seam spots split). */
function placeDecal(ctx, dec, dp, spots, colors, baseH, mir = mirrorX) {
  const logo = isLogo(dec);
  const h0 = baseH || (logo ? 30 : 27) * (dp.scale || 1);
  const ok = spots.filter((s) => (logo ? s.logo : s.bow));
  let fit = ok.filter((s) => s.room > h0 * (s.centre ? 2.2 : 1.6));
  // nowhere it fits at full size: use the roomiest spot (it is drawn smaller) rather
  // than leaving a branded piece without its logo
  if (!fit.length && ok.length) fit = [ok.reduce((a, b) => (b.room > a.room ? b : a))];
  if (!fit.length) return;
  const s = fit[Math.min(fit.length - 1, Math.floor((dp.anchor || 0) * fit.length))];
  const h = Math.min(h0, s.room * 0.42);
  const y = s.below ? s.y + h * 0.62 : s.above ? s.y - h * 0.55 : s.y;
  const x = s.u === undefined ? s.x : xOf(s.u);
  // stand out from what is underneath (sampled from the canvas)
  let rgb = dp.tint === false ? null : colors.accent;
  if (rgb) rgb = contrastOn(rgb, sampleUnder(ctx, x, y, h) || colors.base);
  if (s.seam) {
    drawDecal(ctx, dec, x, y, h, 0, rgb);
    drawDecal(ctx, dec, mir(x), y, h, 0, rgb);   // the other edge of the same seam
  } else {
    drawDecal(ctx, dec, x, y, h, s.angle, rgb);
    if (s.pair) drawDecal(ctx, dec, mir(x), y, h, -s.angle, rgb);
  }
}
export { placeDecal };

/** Average colour of the painted (opaque) pixels in an h x h box at (x, y). */
function sampleUnder(ctx, x, y, h) {
  const r = Math.max(2, Math.round(h / 2));
  const x0 = Math.max(0, Math.round(x - r)), y0 = Math.max(0, Math.round(y - r));
  const d = ctx.getImageData(x0, y0, 2 * r, 2 * r).data;
  let n = 0;
  const sum = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; n++; }
  return n > (d.length / 4) * 0.25 ? sum.map((v) => v / n) : null;
}
