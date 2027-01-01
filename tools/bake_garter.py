"""Bake how the left leg island continues into the hip island, for garter straps.

A garter strap runs up the thigh, crosses the UV seam at the top of the leg island
and continues on the hip island.  To make it flow, the painter needs, for every
point along the top of the leg island:

  * where the same 3D point lies on the hip island (the other side of the seam),
  * the path that goes straight up the body from there, in hip-island UVs,
  * the texel density along that path (so the strap keeps its real width).

For leg x = 8, 12, ... 484 this writes one column to assets/garter_seam.json:
  { x, legY, legDen, pts: [[u, v, den], ...] }   (pts every 1 cm of height)
where den = texels per metre across the strap.  The right leg / right hip are the
mirror image (x -> 2047 - x on the leg, u -> 2048 - u on the hip).
"""
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from prepare_assets import load, S
from build_remap import islands

STEP = 4
DH = 0.01
TOP = 1.12          # trace up to (metres); the belt is well below this


def main(vrm, out):
    j, acc = load(vrm)
    for mesh in j['meshes']:
        for p in mesh['primitives']:
            if 'Body_00_SKIN' in j['materials'][p['material']]['name']:
                body = p
    uv = acc(body['attributes']['TEXCOORD_0']).astype(np.float64) * S
    pos = acc(body['attributes']['POSITION']).astype(np.float64)
    idx = acc(body['indices']).reshape(-1, 3).astype(np.int64)
    isl = islands(uv, idx)
    tri_isl = isl
    # islands: hip = the one holding the front of the waist, leg = left leg tube
    cen = uv[idx].mean(1)
    hip_id = tri_isl[np.argmin(np.hypot(cen[:, 0] - 1024, cen[:, 1] - 900))]
    leg_id = tri_isl[np.argmin(np.hypot(cen[:, 0] - 250, cen[:, 1] - 1300))]
    hip_t = idx[tri_isl == hip_id]
    leg_t = idx[tri_isl == leg_id]
    hip_v = np.unique(hip_t.ravel())
    leg_v = np.unique(leg_t.ravel())

    # seam: leg vertices on the island top whose 3D position is also a hip vertex
    top = leg_v[uv[leg_v, 1] < uv[leg_v, 1].min() + 30]
    pairs = []
    for v in top:
        d = np.linalg.norm(pos[hip_v] - pos[v], axis=1)
        k = np.argmin(d)
        if d[k] < 1e-5:
            pairs.append((uv[v, 0], uv[v, 1], pos[v], uv[hip_v[k]]))
    pairs.sort(key=lambda q: q[0])
    px = np.array([q[0] for q in pairs])
    print('seam vertices', len(pairs), 'leg x', px.min(), px.max())

    # dense samples of the hip surface (3D + UV), left side only, around the hips
    bary = []
    n = 20
    for a in range(n + 1):
        for b in range(n + 1 - a):
            bary.append((a / n, b / n, 1 - a / n - b / n))
    bary = np.array(bary)
    P = pos[hip_t]                         # (T, 3, 3)
    U = uv[hip_t]
    keep = (P[:, :, 0].mean(1) < 0.02) & (P[:, :, 1].mean(1) > 0.6) & (P[:, :, 1].mean(1) < 1.2)
    P, U = P[keep], U[keep]
    SP = np.einsum('kj,tjc->tkc', bary, P).reshape(-1, 3)
    SU = np.einsum('kj,tjc->tkc', bary, U).reshape(-1, 2)
    print('surface samples', len(SP))

    def nearest(q):                        # q (N, 3) -> uv (N, 2), surface point (N, 3)
        out_u = np.zeros((len(q), 2)); out_p = np.zeros((len(q), 3))
        for s in range(0, len(q), 16):
            d = ((SP[None, :, :] - q[s:s + 16, None, :]) ** 2).sum(-1)
            k = d.argmin(1)
            out_u[s:s + 16] = SU[k]; out_p[s:s + 16] = SP[k]
        return out_u, out_p

    xs = np.arange(8, 488, STEP)
    seam3 = np.stack([np.interp(xs, px, [q[2][c] for q in pairs]) for c in range(3)], 1)
    legY = np.interp(xs, px, [q[1] for q in pairs])
    # leg texel density across the strap (around the thigh)
    legDen = STEP / np.maximum(1e-6, np.linalg.norm(np.diff(seam3, axis=0, append=seam3[-1:] * 2 - seam3[-2:-1]), axis=1))

    # trace straight up from every seam point, projected onto the hip surface
    hmax = int(np.ceil((TOP - seam3[:, 1].min()) / DH)) + 1
    cols_u = np.full((len(xs), hmax, 2), np.nan)
    cols_p = np.full((len(xs), hmax, 3), np.nan)
    for k in range(hmax):
        q = seam3.copy()
        q[:, 1] = seam3[:, 1] + k * DH
        ok = q[:, 1] <= TOP
        if k == 0:
            # the seam point itself: exact hip UV from the vertex pairs
            cols_u[:, 0, 0] = np.interp(xs, px, [q_[3][0] for q_ in pairs])
            cols_u[:, 0, 1] = np.interp(xs, px, [q_[3][1] for q_ in pairs])
            cols_p[:, 0] = seam3
            continue
        # follow the surface: start from the previous surface point, step up
        q = cols_p[:, k - 1].copy()
        q[:, 1] += DH
        u_, p_ = nearest(q[ok])
        cols_u[ok, k] = u_
        cols_p[ok, k] = p_
    # smooth the traced paths (surface sampling is discrete): a cubic fit per path,
    # pinned to the exact seam point with a correction that fades out over ~3 cm,
    # then a light average across neighbouring paths
    for i in range(len(xs)):
        m = ~np.isnan(cols_u[i, :, 0])
        n_ = int(m.sum())
        if n_ < 6:
            continue
        k = np.arange(n_)
        for c in range(2):
            v = cols_u[i, :n_, c]
            co = np.polyfit(k[1:], v[1:], 3)
            fit = np.polyval(co, k)
            fit += (v[0] - fit[0]) * np.exp(-k / 3.0)
            cols_u[i, :n_, c] = fit
    sm = cols_u.copy()
    for i in range(1, len(xs) - 1):
        sm[i, 1:] = (cols_u[i - 1, 1:] + 2 * cols_u[i, 1:] + cols_u[i + 1, 1:]) / 4
    # neighbours may be shorter (nan): keep the path's own values there
    cols_u = np.where(np.isnan(sm), cols_u, sm)
    cols = []
    for i, x in enumerate(xs):
        pts = []
        for k in range(hmax):
            if np.isnan(cols_u[i, k, 0]):
                break
            j2 = min(i + 1, len(xs) - 1); j1 = j2 - 1
            du = np.linalg.norm(cols_u[j2, k] - cols_u[j1, k]) if not np.isnan(cols_u[j2, k, 0]) and not np.isnan(cols_u[j1, k, 0]) else np.nan
            dp = np.linalg.norm(cols_p[j2, k] - cols_p[j1, k]) if not np.isnan(cols_p[j2, k, 0]) and not np.isnan(cols_p[j1, k, 0]) else np.nan
            den = du / dp if dp and dp > 1e-6 and not np.isnan(du) else (pts[-1][2] if pts else 1000)
            if den > 6000 or den < 200:          # jumps across other seams
                den = pts[-1][2] if pts else 1000
            pts.append([round(float(cols_u[i, k, 0]), 1), round(float(cols_u[i, k, 1]), 1), round(float(den))])
        cols.append({'x': int(x), 'legY': round(float(legY[i]), 1), 'legDen': round(float(legDen[i])), 'h': round(float(seam3[i, 1]), 3), 'pts': pts})
    json.dump({'step': STEP, 'dh': DH, 'cols': cols}, open(out, 'w'), separators=(',', ':'))
    print('wrote', out, len(cols), 'columns')
    for c in cols[::15]:
        print(c['x'], c['legY'], c['legDen'], c['h'], c['pts'][0], c['pts'][len(c['pts']) // 2], len(c['pts']))


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'assets/model.vrm', sys.argv[2] if len(sys.argv) > 2 else 'assets/garter_seam.json')
