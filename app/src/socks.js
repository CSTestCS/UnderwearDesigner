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
import { rgbToOklch, oklchToRgb } from './color.js';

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
  for (const k of Object.keys(keep)) if (keep[k] !== undefined) p[k] = structuredClone(keep[k]);
  return p;
}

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
  if (p.garter.on) n = 'Gartered Stockings';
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
  return [...pre, n].join(' ');
}

const shade = (c, dL) => { const o = rgbToOklch(c); return oklchToRgb(clamp(o.L + dL, 0.05, 0.98), o.C, o.h); };

let _foot = null, _layer = null, _lace = null;
export function setFootMask(img) {
  _foot = document.createElement('canvas');
  _foot.width = _foot.height = TEX;
  _foot.getContext('2d').drawImage(img, 0, 0, TEX, TEX);
}

/** Top edge y at island x (left leg coordinates). */
function topAt(p, x, y0) {
  if (!p.curve) return y0;
  const th = ((x - FRONT) / 479) * Math.PI * 2;
  return y0 + p.curve * 26 * (1 - Math.cos(th)) * 0.5;    // front highest, back lowest
}

export function renderSocks(p, colors, uv, canvas, lib = {}) {
  if (canvas.width !== TEX) { canvas.width = TEX; canvas.height = TEX; }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, TEX, TEX);
  _layer = _layer || Object.assign(document.createElement('canvas'), { width: TEX, height: TEX });
  const L = _layer.getContext('2d');           // the opaque sock, made sheer when drawn
  L.globalCompositeOperation = 'source-over';
  L.clearRect(0, 0, TEX, TEX);

  let y0 = sockTopY(p.length);
  if (p.garter.on) y0 = Math.max(y0, 1250);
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

  // ---- garters: belt on the hips, straps to the stocking tops
  if (p.garter.on) {
    const gc = p.garter.accent ? acc : base, g = p.garter;
    ctx.fillStyle = css(gc);
    const beltTop = (x) => 858 + 10 * Math.exp(-(((x - 1024) / 260) ** 2));
    const beltBot = (x) => beltTop(x) + g.width + 14 * Math.exp(-(((x - 1024) / 240) ** 2));
    ctx.save();
    if (uv?.allowed) {                              // keep the belt on the hip island
      ctx.beginPath(); ctx.rect(489, 800, 1071, 400); ctx.clip();
    }
    ctx.beginPath();
    for (let x = 489; x <= 1559; x += 4) (x === 489 ? ctx.moveTo(x, beltTop(x)) : ctx.lineTo(x, beltTop(x)));
    for (let x = 1559; x >= 489; x -= 4) ctx.lineTo(x, beltBot(x));
    ctx.closePath(); ctx.fill();
    // hip straps (back pair ~u 0.76, front pair ~u 0.25) down to the island edge
    const w = g.strap;
    for (const xs of [620, 895, 2048 - 895, 2048 - 620]) {
      const yb = beltBot(xs) - 2;
      ctx.beginPath();
      ctx.moveTo(xs - w / 2, yb); ctx.lineTo(xs + w / 2, yb); ctx.lineTo(xs + w / 2, 1140); ctx.lineTo(xs - w / 2, 1140);
      ctx.closePath(); ctx.fill();
      // flare where the strap meets the belt
      ctx.beginPath();
      ctx.moveTo(xs - w / 2 - 14, yb - 1); ctx.quadraticCurveTo(xs - w / 2, yb, xs - w / 2, yb + 18);
      ctx.lineTo(xs + w / 2, yb + 18); ctx.quadraticCurveTo(xs + w / 2, yb, xs + w / 2 + 14, yb - 1);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    // leg straps: from the island top to the stocking band, with a clasp
    for (const fx of [(x) => x, mirrorLeg]) {
      for (const xs of [145, 373]) {
        const yT = topAt(p, xs, y0);
        ctx.fillStyle = css(gc);
        ctx.fillRect(fx(xs) - w / 2, LEG_TOP, w, yT - LEG_TOP + 6);
        ctx.fillStyle = css(shade(gc, gc === acc ? 0.2 : -0.15));
        ctx.fillRect(fx(xs) - w / 2 - 3, yT - 8, w + 6, 14);          // clasp
      }
    }
  }

  // ---- decal: at the front of the band (a pair)
  const dec = pickDecal(p.decal, lib);
  if (dec) {
    ctx.globalCompositeOperation = 'source-over';
    const yT = topAt(p, FRONT, y0);
    const spots = [
      { x: FRONT, y: yT + bandH, angle: 0, below: true, pair: true, legPair: true, bow: 1, logo: 1, room: 120 },
      { x: 246, y: yT + bandH, angle: 0, below: true, pair: true, legPair: true, bow: 1, logo: 1, room: 120 },
    ];
    placeDecal(ctx, dec, p.decal, spots, colors, undefined, mirrorLeg);
  }
  return canvas;
}
