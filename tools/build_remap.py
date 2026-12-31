"""Leg remap: lets designs continue from the hip UV island onto the legs.

For every texel of the OTHER body UV islands (legs) that lies within MAX_DIST
(metres) of the hip island's boundary in 3D, compute a "virtual" coordinate in
the hip island's UV chart by extrapolating the affine UV mapping of the nearest
hip-island triangles.  Painting a leg texel with the design colour found at its
virtual coordinate makes patterns cross the UV seam with no break, offset or
change of scale (at the seam the virtual coordinate equals the true one).

Writes assets/leg_remap.bin:
  uint32 count, then count * (uint32 texelIndex, float32 vx, float32 vy)
  followed by uint32 gutterCount, gutterCount * (uint32 texelIndex, uint32 srcEntry)
"""
import struct, sys
import numpy as np
from PIL import Image, ImageDraw
import os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from prepare_assets import load, S

MAX_DIST = 0.075   # metres of leg surface to cover beyond the hip island
K = 6              # triangles blended per texel


def islands(uv, idx):
    par = list(range(len(uv)))

    def f(x):
        while par[x] != x:
            par[x] = par[par[x]]
            x = par[x]
        return x

    def un(a, b):
        ra, rb = f(a), f(b)
        if ra != rb:
            par[ra] = rb
    for t in idx:
        un(t[0], t[1]); un(t[0], t[2])
    seen = {}
    for i, u in enumerate(np.round(uv, 2)):
        k = tuple(u)
        if k in seen:
            un(seen[k], i)
        else:
            seen[k] = i
    return np.array([f(t[0]) for t in idx])


def main(vrm, out):
    j, acc = load(vrm)
    body = None
    for mesh in j['meshes']:
        for p in mesh['primitives']:
            if 'Body_00_SKIN' in j['materials'][p['material']]['name']:
                body = p
    uv = acc(body['attributes']['TEXCOORD_0']).astype(np.float64) * S
    pos = acc(body['attributes']['POSITION']).astype(np.float64)
    idx = acc(body['indices']).reshape(-1, 3).astype(np.int64)
    isl = islands(uv, idx)
    hip = None
    for t, i in zip(idx, isl):
        p = uv[t]
        if p[:, 0].min() <= 1024 <= p[:, 0].max() and p[:, 1].min() <= 1000 <= p[:, 1].max():
            hip = i
            break
    hipT = idx[isl == hip]
    othT = idx[isl != hip]

    # ---- hip-island boundary edges that border OTHER islands (not internal seams)
    from collections import defaultdict
    ec = defaultdict(list)
    for ti, t in enumerate(hipT):
        for a_, b_, c_ in ((t[0], t[1], t[2]), (t[1], t[2], t[0]), (t[2], t[0], t[1])):
            ec[(min(a_, b_), max(a_, b_))].append((ti, c_))
    bedges = [(k, v[0]) for k, v in ec.items() if len(v) == 1]
    key3 = lambda e: tuple(sorted([tuple(np.round(pos[e[0]], 4)), tuple(np.round(pos[e[1]], 4))]))
    cnt = defaultdict(int)
    for e, _ in bedges:
        cnt[key3(e)] += 1
    edges = [(e, tri) for e, tri in bedges if cnt[key3(e)] == 1]
    print('hip boundary edges', len(bedges), 'bordering legs', len(edges))

    # per boundary vertex: outward UV normal and texel density (px per metre)
    vn = defaultdict(lambda: np.zeros(2)); vk = defaultdict(list)
    for (a_, b_), (ti, c_) in edges:
        d = uv[b_] - uv[a_]
        nrm = np.array([d[1], -d[0]]) / (np.linalg.norm(d) + 1e-12)
        if np.dot(nrm, uv[c_] - uv[a_]) > 0:
            nrm = -nrm
        t = hipT[ti]
        e1_, e2_ = uv[t[1]] - uv[t[0]], uv[t[2]] - uv[t[0]]
        A2 = abs(e1_[0] * e2_[1] - e1_[1] * e2_[0])
        A3 = np.linalg.norm(np.cross(pos[t[1]] - pos[t[0]], pos[t[2]] - pos[t[0]]))
        k = np.sqrt(A2 / (A3 + 1e-12))
        for v in (a_, b_):
            vn[v] += nrm * np.linalg.norm(d)
            vk[v].append(k)
    EA = np.array([e[0] for e, _ in edges]); EB = np.array([e[1] for e, _ in edges])
    NA = np.array([vn[v] / (np.linalg.norm(vn[v]) + 1e-12) for v in EA]); NB = np.array([vn[v] / (np.linalg.norm(vn[v]) + 1e-12) for v in EB])
    KA = np.array([np.mean(vk[v]) for v in EA]); KB = np.array([np.mean(vk[v]) for v in EB])
    PA, PB = pos[EA], pos[EB]
    UA, UB = uv[EA], uv[EB]
    cen = (PA + PB) / 2

    # rasterise the other islands: per-texel 3D position
    texIdx, texPos = [], []
    xs = np.arange(S) + 0.5
    for t in othT:
        p2 = uv[t]
        x0, x1 = int(np.floor(p2[:, 0].min())), int(np.ceil(p2[:, 0].max()))
        y0, y1 = int(np.floor(p2[:, 1].min())), int(np.ceil(p2[:, 1].max()))
        # quick reject: far from the hip in 3D
        if np.min(np.linalg.norm(cen - pos[t].mean(0), axis=1)) > MAX_DIST + 0.06:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        a, b, c = p2
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9:
            continue
        l0 = ((b[1] - c[1]) * (gx - c[0]) + (c[0] - b[0]) * (gy - c[1])) / den
        l1 = ((c[1] - a[1]) * (gx - c[0]) + (a[0] - c[0]) * (gy - c[1])) / den
        l2 = 1 - l0 - l1
        m = (l0 >= -1e-4) & (l1 >= -1e-4) & (l2 >= -1e-4)
        if not m.any():
            continue
        P = l0[m, None] * pos[t[0]] + l1[m, None] * pos[t[1]] + l2[m, None] * pos[t[2]]
        texIdx.append((gy[m].astype(np.int64) * S + gx[m].astype(np.int64)))
        texPos.append(P)
    texIdx = np.concatenate(texIdx)
    texPos = np.concatenate(texPos)
    texIdx, first = np.unique(texIdx, return_index=True)
    texPos = texPos[first]
    print('leg texels considered', len(texIdx))

    # nearest boundary edge -> step outward along the UV normal by the 3D distance
    islandMask = np.array(Image.open(os.path.join(out, 'uv_island.png'))) > 127
    out_idx, out_uv = [], []
    AB = PB - PA
    ab2 = (AB * AB).sum(1) + 1e-18
    CH = 3000
    for s0 in range(0, len(texPos), CH):
        p = texPos[s0:s0 + CH]
        ap = p[:, None, :] - PA[None]
        t = np.clip((ap * AB[None]).sum(2) / ab2[None], 0, 1)
        q = PA[None] + t[..., None] * AB[None]
        dist = np.linalg.norm(p[:, None, :] - q, axis=2)
        r = np.arange(len(p))
        jj = np.argsort(dist, 1)[:, :3]                     # 3 nearest boundary edges
        dd = dist[r[:, None], jj]
        w = np.exp(-(dd - dd[:, :1]) / 0.004)               # soft nearest -> continuous map
        w /= w.sum(1, keepdims=True)
        d = (dd * w).sum(1)
        v = np.zeros((len(p), 2)); kq = np.zeros(len(p))
        for c in range(3):
            j = jj[:, c]; tt = t[r, j]
            uvq = UA[j] + tt[:, None] * (UB[j] - UA[j])
            nq = NA[j] * (1 - tt[:, None]) + NB[j] * tt[:, None]
            nq /= np.linalg.norm(nq, axis=1, keepdims=True) + 1e-12
            kc = KA[j] * (1 - tt) + KB[j] * tt
            v += w[:, c:c+1] * (uvq + nq * (dd[:, c] * kc)[:, None])
            kq += w[:, c] * kc
        ok = dd[:, 0] <= MAX_DIST
        # reject folds (concave boundary corners): the virtual point must sit about as
        # far from the hip boundary in UV as the texel is from it in 3D
        exp_px = d * kq
        vp = v[:, None, :] - UA[None]
        UAB = UB - UA
        tu = np.clip((vp * UAB[None]).sum(2) / ((UAB * UAB).sum(1)[None] + 1e-12), 0, 1)
        duv = np.linalg.norm(v[:, None, :] - (UA[None] + tu[..., None] * UAB[None]), axis=2).min(1)
        ok &= duv >= 0.75 * exp_px - 1.5
        vi = np.clip(np.round(v).astype(int), 0, S - 1)
        ok &= ~islandMask[vi[:, 1], vi[:, 0]] | (exp_px < 1.5)
        out_idx.append(texIdx[s0:s0 + CH][ok]); out_uv.append(v[ok])
    out_idx = np.concatenate(out_idx); out_uv = np.concatenate(out_uv)
    # repair folds: the virtual-UV field must be smooth over neighbouring leg texels.
    # Median-filter it (5x5, present neighbours only), then drop texels that still disagree.
    oi = out_idx.astype(np.int64)
    pos_of = -np.ones(S * S, np.int64); pos_of[oi] = np.arange(len(oi))
    ys, xs_ = oi // S, oi % S
    def neigh(r):
        cols = []
        for dy in range(-r, r + 1):
            for dx in range(-r, r + 1):
                ny, nx = np.clip(ys + dy, 0, S - 1), np.clip(xs_ + dx, 0, S - 1)
                cols.append(pos_of[ny * S + nx])
        return np.stack(cols, 1)
    nb = None; valid = None
    for _ in range(0):
        vx = np.where(valid, out_uv[np.maximum(nb, 0), 0], np.nan)
        vy = np.where(valid, out_uv[np.maximum(nb, 0), 1], np.nan)
        med = np.stack([np.nanmedian(vx, 1), np.nanmedian(vy, 1)], 1)
        out_uv = med
    nb1 = neigh(1); v1 = nb1 >= 0
    vx = np.where(v1, out_uv[np.maximum(nb1, 0), 0], np.nan)
    vy = np.where(v1, out_uv[np.maximum(nb1, 0), 1], np.nan)
    spread = np.nanmax(np.abs(vx - out_uv[:, :1]), 1) + np.nanmax(np.abs(vy - out_uv[:, 1:]), 1)
    keep = spread < 16
    print('fold texels dropped', int((~keep).sum()))
    out_idx = np.array(out_idx[keep], np.uint32)
    out_uv = np.array(out_uv[keep], np.float32)
    print('remapped texels', len(out_idx))

    # gutter: empty texels (no island at all) within 3px of a remapped texel copy it
    occ = np.zeros(S * S, bool)
    allT = Image.new('L', (S, S), 0)
    dr = ImageDraw.Draw(allT)
    for t in idx:
        dr.polygon([tuple(uv[k]) for k in t], fill=255)
    occ = np.array(allT).ravel() > 0
    entry = -np.ones(S * S, np.int64)
    entry[out_idx] = np.arange(len(out_idx))
    g_idx, g_src = [], []
    oi = out_idx.astype(np.int64)
    ys, xs_ = oi // S, oi % S
    for dy in range(-3, 4):
        for dx in range(-3, 4):
            if dx == 0 and dy == 0:
                continue
            ny, nx = ys + dy, xs_ + dx
            ok = (ny >= 0) & (ny < S) & (nx >= 0) & (nx < S)
            ti = ny[ok] * S + nx[ok]
            free = ~occ[ti]
            g_idx.append(ti[free]); g_src.append(np.nonzero(ok)[0][free])
    g_idx = np.concatenate(g_idx); g_src = np.concatenate(g_src)
    g_idx, f = np.unique(g_idx, return_index=True)
    g_src = g_src[f]
    print('gutter texels', len(g_idx))

    with open(f'{out}/leg_remap.bin', 'wb') as fh:
        fh.write(struct.pack('<I', len(out_idx)))
        rec = np.zeros(len(out_idx), dtype=[('i', '<u4'), ('x', '<f4'), ('y', '<f4')])
        rec['i'] = out_idx; rec['x'] = out_uv[:, 0]; rec['y'] = out_uv[:, 1]
        fh.write(rec.tobytes())
        fh.write(struct.pack('<I', len(g_idx)))
        g = np.zeros(len(g_idx), dtype=[('i', '<u4'), ('s', '<u4')])
        g['i'] = g_idx; g['s'] = g_src
        fh.write(g.tobytes())


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
