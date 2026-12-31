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
  roundTurns(leg, uJ, uE, 55);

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
  const soft = 0.035;                             // rounds the V at the front centre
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
    smoothSym(T, 10, 2);
  }
  smoothSym(T, 26, 3);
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
// Worn briefs fold where the fabric is pulled between anchor points and bunch where
// elastic compresses it:
//  - tension folds fanning up and out from the gusset toward the hip bones (front)
//  - folds radiating from the bottom of the back seam over the buttocks, where the
//    fabric is drawn into the cleft, plus soft sag folds above the lower rear edge
//  - short gathers hanging from the waist elastic, mostly at the sides and back
//  - small puckers along the leg elastic, strongest under the buttocks
// Every fold has a fixed rank, so raising the slider only adds folds and deepens them.

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

function ribbon(ctx, P0, P1, P2, W, profile, fx) {
  const n = 18, L = [], R = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, mt = 1 - t;
    const x = mt * mt * P0[0] + 2 * mt * t * P1[0] + t * t * P2[0];
    const y = mt * mt * P0[1] + 2 * mt * t * P1[1] + t * t * P2[1];
    let dx = 2 * mt * (P1[0] - P0[0]) + 2 * t * (P2[0] - P1[0]);
    let dy = 2 * mt * (P1[1] - P0[1]) + 2 * t * (P2[1] - P1[1]);
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    const w = (W * profile(t)) / 2;
    L.push([x - dy * w, y + dx * w]);
    R.push([x + dy * w, y - dx * w]);
  }
  ctx.beginPath();
  L.forEach(([x, y], i) => (i ? ctx.lineTo(fx(x), y) : ctx.moveTo(fx(x), y)));
  for (let i = R.length - 1; i >= 0; i--) ctx.lineTo(fx(R[i][0]), R[i][1]);
  ctx.closePath();
  ctx.fill();
}

const lens = (t) => Math.pow(Math.sin(Math.PI * t), 0.75);              // tapered both ends
const hang = (t) => Math.pow(1 - t, 1.1) * Math.min(1, 0.35 + 4 * t);   // widest at the elastic

function drawWrinkles(ctx, p, g, uv, colors, topInset, legInset) {
  const amt = clamp(p.wrinkles, 0, 1);
  const base = colors.base;
  const luma = 0.3 * base[0] + 0.59 * base[1] + 0.11 * base[2];
  const shade = mix(base, [0, 0, 0], luma < 70 ? 0.45 : 0.2);
  const light = mix(base, [255, 255, 255], luma < 70 ? 0.16 : luma > 200 ? 0.5 : 0.22);
  const waist = (u) => Tat(g, u);
  const lower = (u) => {
    const h = g.Hf(u);
    if (isFinite(h)) return h;
    return u < g.uJ ? uv.tipY : uv.B(u) + 4;
  };
  const inFabric = (u, y, m) => y > waist(u) + m + topInset && y < lower(u) - m;
  // a fold drawn in (u, y): shade ribbon plus a thinner highlight on its upper side
  const fold = (fx, A, C, Bp, W, prof, str) => {
    const P0 = [xOf(A[0]), A[1]], P1 = [xOf(C[0]), C[1]], P2 = [xOf(Bp[0]), Bp[1]];
    const dx = P2[0] - P0[0], dy = P2[1] - P0[1], d = Math.hypot(dx, dy) || 1;
    let nx = -dy / d, ny = dx / d;
    if (ny > 0) { nx = -nx; ny = -ny; }                     // light from above
    const o = W * 0.95;
    const sh = (q) => [q[0] + nx * o, q[1] + ny * o];
    ctx.fillStyle = `rgba(${light[0]},${light[1]},${light[2]},${(0.75 * str).toFixed(3)})`;
    ribbon(ctx, sh(P0), sh(P1), sh(P2), W * 0.55, prof, fx);
    ctx.fillStyle = `rgba(${shade[0]},${shade[1]},${shade[2]},${str.toFixed(3)})`;
    ribbon(ctx, P0, P1, P2, W, prof, fx);
  };
  // a fold is shown once the slider passes its rank, and fades in over 0.25
  // opacity slider: 0 = wrinkles fully blended into the main colour, 1 = full strength
  const op = clamp(p.wrinkleOpacity ?? 1, 0, 1);
  const vis = (rank) => op * clamp((amt * 1.1 - rank) / 0.25, 0, 1);
  const shrink = (A, Bp) => {
    // pull the far end back until it sits inside the fabric
    for (let k = 0; k < 12 && !inFabric(Bp[0], Bp[1], 6); k++) Bp = [lerp(A[0], Bp[0], 0.85), lerp(A[1], Bp[1], 0.85)];
    return inFabric(Bp[0], Bp[1], 6) ? Bp : null;
  };

  for (const side of [1, -1]) {
    const fx = side > 0 ? (x) => x : mirrorX;
    const rnd = mulberry32((p.wrinkleSeed ^ (side > 0 ? 0x9e3779b9 : 0x7f4a7c15)) >>> 0);
    const j = (a) => (rnd() * 2 - 1) * a;

    // -- front: tension folds fanning from the gusset toward the hip bone
    const yO = g.yJ - 6;
    if (yO - waist(0) > 70) {
      const uO = g.uJ * 0.55;
      const n = 4;
      for (let k = 0; k < n; k++) {
        const rank = [0.05, 0.3, 0.55, 0.8][k] + j(0.05);
        const s = vis(rank);
        const t = (k + 0.5) / n;
        const uEnd = lerp(g.uJ + 0.04, Math.max(g.uJ + 0.1, g.uP * 0.95), t) + j(0.03);
        const room = lower(uEnd) - waist(uEnd);
        let Bp = [uEnd, waist(uEnd) + topInset + room * lerp(0.2, 0.5, rnd())];
        const A = [uO + j(0.01) + 0.02 * t, yO - lerp(8, 40, t) + j(6)];
        if (!s || !(Bp = shrink(A, Bp)) || Math.hypot((Bp[0] - A[0]) * HW, Bp[1] - A[1]) < 40) continue;
        const C = [lerp(A[0], Bp[0], 0.5) + j(0.02), lerp(A[1], Bp[1], 0.5) + lerp(6, 18, rnd())];
        fold(fx, A, C, Bp, lerp(3, 7, amt) * lerp(0.8, 1.2, rnd()), lens, s * lerp(0.35, 0.8, amt));
      }
    }

    // -- back: folds radiating from the bottom of the back seam over the buttock
    const rearRoom = (u) => lower(u) - waist(u);
    if (rearRoom(0.97) > 50) {
      const A0 = [0.985, uv.B(1) - 10];
      const n = 5;
      for (let k = 0; k < n; k++) {
        const rank = [0.0, 0.2, 0.42, 0.62, 0.85][k] + j(0.05);
        const s = vis(rank);
        if (!s) continue;
        const t = k / (n - 1);
        const uEnd = lerp(0.93, Math.max(0.62, g.uP + 0.08), t) + j(0.02);
        let Bp = [uEnd, waist(uEnd) + topInset + rearRoom(uEnd) * lerp(0.12, 0.45, rnd())];
        const A = [A0[0] - 0.01 * t, A0[1] - lerp(4, 30, t) + j(4)];
        if (!inFabric(A[0], A[1], 4) || !(Bp = shrink(A, Bp))) continue;
        if (Math.hypot((Bp[0] - A[0]) * HW, Bp[1] - A[1]) < 45) continue;
        // folds wrap around the curve of the buttock: bow outward and downward
        const C = [lerp(A[0], Bp[0], 0.45) - 0.03, lerp(A[1], Bp[1], 0.5) + lerp(10, 26, rnd())];
        fold(fx, A, C, Bp, lerp(3.5, 8, amt) * lerp(0.8, 1.2, rnd()), lens, s * lerp(0.35, 0.85, amt));
      }
      // sag folds above the lower rear edge (full-coverage backs)
      for (let k = 0; k < 2; k++) {
        const s = vis(0.5 + 0.25 * k + j(0.05));
        if (!s) continue;
        const u0 = lerp(0.97, 0.8, k * 0.6) + j(0.02), u1 = u0 - lerp(0.12, 0.2, rnd());
        const y0 = lower(u0) - lerp(18, 34, rnd()), y1 = lower(u1) - lerp(22, 40, rnd());
        if (!inFabric(u0, y0, 4) || !inFabric(u1, y1, 4)) continue;
        fold(fx, [u0, y0], [(u0 + u1) / 2, (y0 + y1) / 2 - 8], [u1, y1], lerp(2.5, 5, amt), lens, s * lerp(0.3, 0.65, amt));
      }
    }

    // -- waist elastic gathers
    for (let u = 0.06 + rnd() * 0.03; u < 1.02; u += (lerp(26, 16, amt) + j(6)) / HW) {
      const sideBias = Math.min(1, u / 0.45);                   // more at the sides and back
      const rank = 0.15 + 0.75 * (1 - sideBias) + rnd() * 0.35;
      const s = vis(rank);
      if (!s) continue;
      const y0 = waist(u) + topInset + 1;
      const len = lerp(8, 26, rnd()) * lerp(0.7, 1.2, amt);
      if (lower(u) - y0 < len + 14) continue;
      const slope = (waist(u + 0.01) - waist(u - 0.01)) / (0.02 * HW);
      const lean = -slope * len / HW + j(4) / HW;
      const A = [u, y0], Bp = [u + lean, y0 + len];
      fold(fx, A, [u + lean * 0.4 + j(2) / HW, y0 + len * 0.5], Bp, lerp(2.5, 4.5, amt), hang, s * lerp(0.3, 0.7, amt));
    }

    // -- leg elastic puckers (along the opening, pointing into the fabric)
    const E = g.legEdge;
    let acc = rnd() * 20;
    for (let i = 2; i < E.length - 2; i++) {
      const [x, y] = E[i];
      acc += Math.hypot(x - E[i - 1][0], y - E[i - 1][1]);
      const step = lerp(30, 18, amt);
      if (acc < step) continue;
      acc = j(5);
      const u = (x - CX) / HW;
      if (u > 1.01) continue;
      const rear = u > g.uP ? 1 : 0;
      const rank = (rear ? 0.25 : 0.6) + rnd() * 0.4;
      const s = vis(rank);
      if (!s) continue;
      let tx = E[i + 2][0] - E[i - 2][0], ty = E[i + 2][1] - E[i - 2][1];
      const d = Math.hypot(tx, ty) || 1;
      tx /= d; ty /= d;
      let nx = -ty, ny = tx;
      if (Math.abs(ty) > 0.8 ? nx > 0 : ny > 0) { nx = -nx; ny = -ny; }   // into the fabric
      const len = lerp(7, 18, rnd()) * lerp(0.7, 1.15, amt);
      const x0 = x + nx * (legInset + 1), y0 = y + ny * (legInset + 1);
      const A = [(x0 - CX) / HW, y0], Bp = [(x0 + nx * len - CX) / HW, y0 + ny * len];
      if (!inFabric(Bp[0], Bp[1], 2)) continue;
      fold(fx, A, [(A[0] + Bp[0]) / 2 + j(1.5) / HW, (A[1] + Bp[1]) / 2], Bp, lerp(2.2, 4, amt), hang, s * lerp(0.28, 0.65, amt));
    }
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
export function renderDesign(p, colors, uv, canvas) {
  canvas.width = TEX;
  canvas.height = TEX;
  _ext = _ext || makeCanvas(TEX, TEX);
  _lace = _lace || makeCanvas(TEX, TEX);
  const ctx = _ext.getContext('2d', { willReadFrequently: true });
  const lctx = _lace.getContext('2d');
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

  // ---- outer trim (lace): sticks out from the edges onto the skin, under the fabric
  if (lace.on) {
    if (lace.legs) drawLace(lctx, g.legEdge, 1, lace, laceColors, true);
    if (lace.waist) {
      const half = [];
      for (let i = 0; i <= Math.round(1.04 / DU); i++) half.push([xOf(i * DU), g.T[i]]);
      drawLace(lctx, half, -1, lace, laceColors, true);
    }
  }
  ctx.globalCompositeOperation = 'destination-over';
  ctx.drawImage(_lace, 0, 0);
  ctx.globalCompositeOperation = 'source-over';

  composeOutput(_ext, _lace, uv, canvas);
  return { canvas, geometry: g, virtual: _ext };
}

/** hip island: copy the virtual plane; legs: sample it through the 3D remap. */
function composeOutput(ext, laceCanvas, uv, out) {
  const ectx = ext.getContext('2d', { willReadFrequently: true });
  const s = ectx.getImageData(0, 0, TEX, TEX).data;
  const octx = out.getContext('2d', { willReadFrequently: true });
  const dst = octx.createImageData(TEX, TEX);
  const d = dst.data;
  const A = uv.allowedA;
  for (let i = 0, n = TEX * TEX; i < n; i++) {
    const a = A[i];
    if (!a) continue;
    const o = i * 4;
    d[o] = s[o]; d[o + 1] = s[o + 1]; d[o + 2] = s[o + 2]; d[o + 3] = s[o + 3];
  }
  // legs only ever receive lace (never fabric, trims or seams)
  if (uv.remapIdx && laceCanvas) {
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
  }
  octx.putImageData(dst, 0, 0);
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
