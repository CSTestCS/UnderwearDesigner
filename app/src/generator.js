// Procedural underwear-bottom generator for the VRoid body UV layout.
//
// Texture space (2048 x 2048): the hip part of the torso UV island is a wide
// band.  Front-centre is x = 1024; the island's left/right edges (x ~495 and
// ~1552) are the two halves of the back-centre ("butt") seam.  The narrow
// strip hanging down at the centre is the crotch, which in 3D continues to
// the bottom of the back seam.
//
// Every design is mirror-symmetric about x = 1024, so both sides of the back
// seam always meet with identical heights and slopes.  The outline is built
// from smooth analytic curves on one half:
//   u in [0, 1]   0 = front centre, 1 = back seam (x = CX + u * HW)
//   T(u)          top edge / waist line
//   H(u)          leg-opening curve (the leg hole is everything below it)
// and everything is finally clipped to the island (+ small gutter) so it can
// never bleed into the arms or legs.

export const TEX = 2048;
export const CX = 1024;           // mirror axis (between pixel 1023 and 1024)
export const HW = 529;            // pixels from front centre to the back seam
const UMAX = 1.08;                // draw a little past the seam (gutter, clipped)
const N = 700;                    // curve samples over [0, UMAX]
const DU = UMAX / (N - 1);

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
// quarter superellipse: 0 at s=0 (vertical tangent), 1 at s=1 (horizontal tangent)
function superArc(s, n) {
  s = clamp(s, 0, 1);
  return Math.pow(1 - Math.pow(1 - s, n), 1 / n);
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

/** UV information derived from the island mask images. */
export class UVLayout {
  /**
   * @param {ImageData} island  white where the hip/torso island is
   * @param {HTMLCanvasElement|OffscreenCanvas} allowed  alpha/white = may paint
   */
  constructor(island, allowed) {
    this.allowed = allowed;
    const d = island.data, W = island.width;
    this.bottom = new Float32Array(TEX);
    let last = 1185;
    for (let x = CX; x < TEX; x++) {
      let b = -1;
      for (let y = 1330; y > 700; y--) {
        if (d[(y * W + x) * 4] > 127) { b = y + 1; break; }
      }
      if (b < 0) b = last;
      this.bottom[x] = b;
      last = b;
    }
    // right edge of the crotch strip per row (below the hip band)
    this.strip = new Float32Array(TEX);
    for (let y = 0; y < TEX; y++) {
      let e = CX;
      for (let x = CX; x < CX + 140; x++) if (d[(y * W + x) * 4] > 127) e = x + 1; else if (x > CX + 4) break;
      this.strip[y] = e;
    }
    // seam edge pixel column
    let edge = CX;
    for (let x = CX; x < TEX; x++) if (d[(1000 * W + x) * 4] > 127) edge = x;
    this.edgeX = edge + 1;
  }
  /** island bottom (y) at half-coordinate u */
  B(u) {
    const x = clamp(xOf(Math.min(u, 0.999)), CX, this.edgeX - 1);
    const i = Math.floor(x), f = x - i;
    return lerp(this.bottom[i], this.bottom[Math.min(i + 1, TEX - 1)], f);
  }
}

/* ------------------------------------------------------------------ */
/* Parameters                                                          */
/* ------------------------------------------------------------------ */

export const SHAPE_KEYS = ['crotch', 'rear', 'rise', 'legShape', 'legShift', 'straightness'];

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
    // hidden shape character, so equal sliders still vary a little
    flavor: { arc: rnd(), frontRound: rnd(), vDepth: rnd() },
  };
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

export function buildGeometry(p, uv) {
  // ---- leg opening: two cubic Beziers (front + back) meeting at the apex with a
  // horizontal tangent.  Control points are kept ordered in u so the curve is a
  // function of u (monotonic) and can never fold over.
  const uR = lerp(0.978, 0.9, p.rear);                 // where the cut meets the bottom near the seam
  // join point on the crotch strip: just below where the hip band narrows into the strip
  let yJ = 1100;
  while (yJ < 1250 && uv.strip[yJ] - CX > 46) yJ++;
  yJ += 6;
  const xJ = uv.strip[yJ] + 3;
  // local taper of the strip edge (px outward per px upward)
  const taper = clamp((uv.strip[yJ] - uv.strip[yJ + 30]) / 30, 0.1, 0.6);
  const uS = (xJ - CX) / HW;
  const uC = uS;
  const uF = uS;
  const uP = lerp(uS + 0.12, uR - 0.1, lerp(0.15, 0.85, p.legShift)); // apex of the arch

  let bMin = Infinity;
  for (let u = uS + 0.05; u <= uR; u += 0.01) bMin = Math.min(bMin, uv.B(u));
  const yPeak = Math.min(lerp(bMin - 18, 800, p.legShape ** 0.85), yJ - 40);
  const yEF = yJ;
  const yEB = uv.B(uR) + 26;
  const round = p.flavor.frontRound;

  // front side: ONE convex cubic from the strip (tangent = strip taper) to the apex
  // (horizontal tangent).  Narrow crotch: rises along the strip before turning;
  // wide crotch: turns out early and sweeps wide.
  const rise = yJ - yPeak;
  const dl = Math.hypot(taper, 1);
  const L1 = rise * lerp(0.75, 0.18, p.crotch);
  const S0 = [uS, yJ];
  const S1 = [uS + (taper / dl) * L1 / HW, yJ - L1 / dl];
  const S2u = lerp(S1[0] + 0.01, uP - 0.01, clamp(lerp(0.55, 0.15, p.crotch) + (round - 0.5) * 0.3, 0.05, 0.95));
  const S2 = [Math.max(S1[0], S2u), yPeak];
  const S3 = [uP, yPeak];
  // back side: cheeky = steep near the seam, full = long gentle diagonal
  const Q0 = [uR, yEB];
  const Q1 = [uR - lerp(0.0, 0.55, p.rear ** 1.2) * (uR - uP), yEB - (yEB - yPeak) * lerp(0.7, 0.2, p.rear)];
  Q1[0] = Math.max(Q1[0], uP + 0.02);
  const Q2 = [uP + (Q1[0] - uP) * lerp(0.3, 0.6, 1 - round), yPeak];
  const Q3 = [uP, yPeak];

  const leg = [];
  const STEPS = 240;
  for (let k = 0; k <= STEPS; k++) leg.push(bez(S0, S1, S2, S3, k / STEPS));
  for (let k = STEPS - 1; k >= 0; k--) leg.push(bez(Q0, Q1, Q2, Q3, k / STEPS));
  // monotonic safety
  for (let k = 1; k < leg.length; k++) if (leg[k][0] < leg[k - 1][0]) leg[k][0] = leg[k - 1][0];

  const Hf = (u) => {
    if (u < uC || u > uR) return Infinity;
    let a = 0, b = leg.length - 1;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      leg[m][0] <= u ? (a = m) : (b = m);
    }
    const [x0, y0] = leg[a], [x1, y1] = leg[b];
    return x1 > x0 ? lerp(y0, y1, (u - x0) / (x1 - x0)) : Math.min(y0, y1);
  };

  // ---- waist line
  const minBand = 24;
  const yRise = lerp(985, 765, p.rise);
  const band = Math.max(minBand, yPeak - yRise);
  const base = yPeak - band;
  const vDepth = clamp(0.55 * (1160 - yPeak), 40, 200) * lerp(0.6, 1.1, p.flavor.vDepth);
  const vC = Math.min(base + vDepth, 1080);
  const arc = lerp(3, 20, p.flavor.arc);

  const T = new Float32Array(N);
  const H = new Float32Array(N);
  const B = new Float32Array(N);
  const C = new Float32Array(N);          // highest allowed waist position (clearance)
  for (let i = 0; i < N; i++) {
    const u = i * DU;
    const um = u > 1 ? 2 - u : u;       // mirror across the seam => zero slope there
    const h = Hf(um);
    H[i] = h;
    B[i] = uv.B(um);
    // "follow" waist: a V from the front centre easing (zero slope) into the rear level,
    // softly kept a band's width above the leg arch
    const q = um < uP ? Math.pow(1 - um / uP, 1.7) : 0;
    const line = base + (vC - base) * q;
    const follow = smin(line, isFinite(h) ? h - band : Infinity, 70);
    const flat = yRise + arc * Math.cos(Math.PI * um) ** 2;
    T[i] = lerp(follow, flat, p.straightness);
    C[i] = Math.min(isFinite(h) ? h - minBand : Infinity, B[i] - minBand - 14);
  }
  // constrain-then-smooth: converges to a smooth curve that respects the clearance
  for (let it = 0; it < 10; it++) {
    for (let i = 0; i < N; i++) T[i] = Math.max(742, smin(T[i], C[i] - 6, 45));
    smoothSym(T, 10, 2);
  }
  for (let i = 0; i < N; i++) T[i] = Math.max(742, smin(T[i], C[i] - 2, 20));
  smoothSym(T, 8, 3);

  return { uC, uF, uR, uP, yPeak, yEF, yEB, T, H, B, Hf, leg, minBand, stripEdge: uv.strip };
}

// box-blur passes with mirrored boundaries at u=0 (front centre) and u=1 (seam)
function smoothSym(arr, r, passes) {
  const iSeam = Math.round(1 / DU);
  const get = (i) => {
    if (i < 0) i = -i;
    if (i > iSeam) i = 2 * iSeam - i;
    return arr[clamp(i, 0, N - 1)];
  };
  for (let p = 0; p < passes; p++) {
    const src = Float32Array.from({ length: N }, (_, i) => get(i));
    const tmp = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let k = -r; k <= r; k++) {
        let j = i + k;
        if (j < 0) j = -j;
        if (j > iSeam) j = 2 * iSeam - j;
        s += src[clamp(j, 0, N - 1)];
      }
      tmp[i] = s / (2 * r + 1);
    }
    arr.set(tmp);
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
  // left (mirrored) from the far gutter to the centre, then out to the right
  for (let i = N - 1; i >= 0; i--) {
    const x = mirrorX(xOf(i * DU));
    i === N - 1 ? ctx.moveTo(x, g.T[i]) : ctx.lineTo(x, g.T[i]);
  }
  for (let i = 1; i < N; i++) ctx.lineTo(xOf(i * DU), g.T[i]);
}

const pts0u = (g) => xOf(g.leg[0][0]);

function legPath(ctx, g, side, closed) {
  const sx = side > 0 ? (x) => x : mirrorX;
  const pts = g.leg.map(([u, y]) => [sx(xOf(u)), y]);
  const last = pts[pts.length - 1];
  if (closed) {
    // go up along the crotch strip edge (+3px gutter) so the strip keeps its taper
    const y0 = Math.round(pts[0][1]);
    ctx.moveTo(sx(CX), 1500);
    for (let y = 1500; y > y0; y -= 4) {
      const se = g.stripEdge[Math.min(y, TEX - 1)] || CX;
      const ex = se <= CX ? CX : Math.max(CX, Math.min(pts0u(g), se + 3));
      ctx.lineTo(sx(ex), y);
    }
    for (const [x, y] of pts) ctx.lineTo(x, y);
    ctx.lineTo(last[0], 1500);
    ctx.closePath();
  } else {
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts) ctx.lineTo(x, y);
    ctx.lineTo(last[0], last[1] + 40);
  }
}

// u on the front side of the leg arch where H(u) == y
function uOnFront(g, y) {
  let a = g.uC, b = g.uP;
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    g.Hf(m) > y ? (a = m) : (b = m);
  }
  return (a + b) / 2;
}

/** Compute faux-seam curves (in right-half coordinates, mirrored when drawn). */
export function seamCurves(g, s) {
  const curves = [];
  const room = (u) => (isFinite(g.Hf(u)) ? g.Hf(u) - Tat(g, u) : g.B[0] - Tat(g, u));
  if (s.front) {
    const uTop = lerp(Math.max(0.03, g.uC * 0.55), Math.max(g.uC + 0.04, g.uP * 0.85), s.frontPos);
    const uBot = clamp(uTop + lerp(-0.12, 0.07, s.frontLean), g.uC + 0.012, g.uP);
    const y0 = Tat(g, uTop) - 8;
    const y1 = g.Hf(uBot) + 10;
    if (y1 - y0 > 55) {
      const mx = (xOf(uTop) + xOf(uBot)) / 2 + lerp(-14, 14, s.frontLean);
      curves.push({ mirror: true, p0: [xOf(uTop), y0], c: [mx, (y0 + y1) / 2], p1: [xOf(uBot), y1] });
    }
  }
  if (s.gusset) {
    const y = lerp(g.yEF - 25, g.yEF - (g.yEF - g.yPeak) * 0.45, s.gussetPos);
    const u = uOnFront(g, y);
    if (y - Tat(g, 0) > 40 && u > 0.02) {
      curves.push({ mirror: false, p0: [mirrorX(xOf(u)) - 10, y], c: [CX, y + 18 + 14 * s.gussetPos], p1: [xOf(u) + 10, y] });
    }
  }
  if (s.rear && g.uR - g.uP > 0.06) {
    const u0 = lerp(g.uR - 0.02, g.uP + 0.02, lerp(0.15, 0.75, s.rearPos));
    const yStart = g.Hf(u0);
    const top1 = Tat(g, 1), bot1 = g.B[Math.round(1 / DU)];
    const yEnd = clamp(yStart + lerp(-10, 80, s.rearDrop), top1 + 28, bot1 - 14);
    if (bot1 - top1 > 60 && yStart - Tat(g, u0) > 20) {
      const x0 = xOf(u0) - 6, x1 = xOf(1.06);
      curves.push({ mirror: true, p0: [x0, yStart + 8], c: [(x0 + x1) / 2, Math.min(yStart, yEnd) - 12], p1: [x1, yEnd + (yEnd - yStart) * 0.06] });
    }
  }
  if (s.side) {
    const u = lerp(g.uP, Math.max(g.uP, g.uR - 0.03), lerp(0.2, 0.8, s.sidePos));
    if (isFinite(g.Hf(u)) && room(u) > 50) {
      const y0 = Tat(g, u) - 8, y1 = g.Hf(u) + 10;
      curves.push({ mirror: true, p0: [xOf(u), y0], c: [xOf(u) + 8, (y0 + y1) / 2], p1: [xOf(u) + 4, y1] });
    }
  }
  return curves;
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

/**
 * Render a design into a 2048x2048 canvas (transparent outside the garment).
 * @returns {{canvas, geometry}}
 */
export function renderDesign(p, colors, uv, canvas) {
  canvas.width = TEX;
  canvas.height = TEX;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.clearRect(0, 0, TEX, TEX);
  const g = buildGeometry(p, uv);
  const thin = minThickness(g);

  // body of the garment: everything below the waist line...
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = css(colors.base);
  ctx.beginPath();
  topPath(ctx, g);
  ctx.lineTo(xOf(UMAX), 1500);
  ctx.lineTo(mirrorX(xOf(UMAX)), 1500);
  ctx.closePath();
  ctx.fill();
  // ...minus both leg openings
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  for (const side of [1, -1]) {
    ctx.beginPath();
    legPath(ctx, g, side, true);
    ctx.fill();
  }
  // clip to the hip island (+ gutter) before details, so details see the true edge
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(uv.allowed, 0, 0);

  // details only paint on existing fabric
  ctx.globalCompositeOperation = 'source-atop';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (p.seams.front || p.seams.gusset || p.seams.rear || p.seams.side) {
    ctx.strokeStyle = css(colors.seam);
    ctx.lineWidth = p.seams.width;
    for (const c of seamCurves(g, p.seams)) strokeCurve(ctx, c);
  }

  if (p.trim.on) {
    const w = Math.min(p.trim.width, Math.max(3, thin * 0.4));
    ctx.strokeStyle = css(colors.accent);
    ctx.lineWidth = 2 * w;
    ctx.lineCap = 'butt';
    for (const side of [1, -1]) {
      ctx.beginPath();
      legPath(ctx, g, side, false);
      ctx.stroke();
    }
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
    // a thin darker line under a wide band reads as stitching
    if (w > 14) {
      ctx.strokeStyle = css(colors.seam);
      ctx.lineWidth = 2;
      ctx.save();
      ctx.translate(0, 0);
      ctx.beginPath();
      offsetTop(ctx, g, w);
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  return { canvas, geometry: g };
}

// path parallel to the waist line, `d` pixels inside the fabric
function offsetTop(ctx, g, d) {
  const pts = [];
  for (let i = N - 1; i >= 1; i--) pts.push([mirrorX(xOf(i * DU)), g.T[i], -1, i]);
  for (let i = 0; i < N; i++) pts.push([xOf(i * DU), g.T[i], 1, i]);
  let first = true;
  for (let k = 0; k < pts.length; k++) {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    // normal pointing down (into the fabric)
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
export function coverageMask(source) {
  const { x, y, w, h, scale } = MATCH_RECT;
  const cw = w / scale, ch = h / scale;
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(cw, ch) : Object.assign(document.createElement('canvas'), { width: cw, height: ch });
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
