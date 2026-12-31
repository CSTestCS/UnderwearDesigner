"""Bake the hip island's 3D shape into a cavity map for the wrinkle painter.

For every vertex, cavity = how far the surrounding body surface rises above its
tangent plane (within RADIUS metres): ~0 on convex areas (cheek apexes, belly,
hip bones) where fabric lies taut, high in hollows the fabric bridges over (the
crack between the buttocks, the crease under them, the groin, the small of the
back).  Rasterised into the UV layout at 1/4 resolution.

Writes assets/shape_map.png (512x512, R = cavity, G = bulge, alpha = island).
"""
import os, sys
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from prepare_assets import load, S
from build_remap import islands

RADIUS = 0.055
RES = 512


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
    hip = next(i for t, i in zip(idx, isl)
               if uv[t][:, 0].min() <= 1024 <= uv[t][:, 0].max() and uv[t][:, 1].min() <= 1000 <= uv[t][:, 1].max())
    hipT = idx[isl == hip]

    # vertex normals (area weighted), welded by position so UV seams don't break them
    key = np.round(pos, 5)
    _, weld = np.unique(key, axis=0, return_inverse=True)
    weld = weld.ravel()
    fn = np.cross(pos[idx[:, 1]] - pos[idx[:, 0]], pos[idx[:, 2]] - pos[idx[:, 0]])
    nw = np.zeros((weld.max() + 1, 3))
    for k in range(3):
        np.add.at(nw, weld[idx[:, k]], fn)
    nrm = nw[weld]
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12

    # neighbours: torso / hip / upper legs only (no arms or hands)
    cand = np.unique(np.concatenate([hipT.ravel(), np.nonzero((uv[:, 1] > 1040) & ((uv[:, 0] < 488) | (uv[:, 0] > 1559)))[0]]))
    cand = cand[(pos[cand, 1] > 0.55) & (pos[cand, 1] < 1.35)]
    C = pos[cand]
    verts = np.unique(hipT.ravel())
    cav = np.zeros(len(pos)); conv = np.zeros(len(pos))
    for s in range(0, len(verts), 512):
        v = verts[s:s + 512]
        d = C[None, :, :] - pos[v][:, None, :]
        dist = np.linalg.norm(d, axis=2)
        h = np.einsum('vcx,vx->vc', d, nrm[v])
        w = np.clip(1 - dist / RADIUS, 0, None)
        cav[v] = np.max(h * w, axis=1)
        # bulge: height above the Gaussian-weighted mean surface around it (~10 cm),
        # large on the cheek domes, belly and hips
        gw = np.exp(-0.5 * (dist / 0.07) ** 2) * (dist < 0.18)
        conv[v] = np.nan_to_num(((pos[v] - (gw @ C) / np.maximum(gw.sum(1, keepdims=True), 1e-9)) * nrm[v]).sum(1) * (gw.sum(1) > 1e-6))
    # 3D-smooth a little (welded neighbours share values)
    for arr in (cav, conv):
        acc_ = np.zeros(weld.max() + 1); cnt = np.zeros(weld.max() + 1)
        np.add.at(acc_, weld[verts], arr[verts]); np.add.at(cnt, weld[verts], 1)
        arr[verts] = acc_[weld[verts]] / np.maximum(cnt[weld[verts]], 1)
    hi = np.percentile(cav[verts], 99.5)
    conv[verts] = np.clip(conv[verts], 0, None)
    hiC = np.percentile(conv[verts][pos[verts, 1] < 1.1], 99)
    print('cavity p50 %.4f p90 %.4f p99.5 %.4f' % tuple(np.percentile(cav[verts], [50, 90, 99.5])))

    # rasterise into UV at RES
    img = np.zeros((RES, RES)); img2 = np.zeros((RES, RES)); al = np.zeros((RES, RES))
    sc = RES / S
    for t in hipT:
        P = uv[t] * sc
        x0, y0 = np.floor(P.min(0)).astype(int); x1, y1 = np.ceil(P.max(0)).astype(int)
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        a, b, c = P
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9:
            continue
        l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / den
        l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den
        l3 = 1 - l1 - l2
        m = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
        val = l1 * cav[t[0]] + l2 * cav[t[1]] + l3 * cav[t[2]]
        yy, xx = (ys[m] - 0.5).astype(int), (xs[m] - 0.5).astype(int)
        ok = (yy >= 0) & (yy < RES) & (xx >= 0) & (xx < RES)
        img[yy[ok], xx[ok]] = val[m][ok]
        img2[yy[ok], xx[ok]] = (l1 * conv[t[0]] + l2 * conv[t[1]] + l3 * conv[t[2]])[m][ok]
        al[yy[ok], xx[ok]] = 1
    # dilate into the gutter so sampling at the island edge stays valid
    for _ in range(6):
        nb = np.zeros_like(img); nc = np.zeros_like(img)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nb += np.roll(np.roll(img * al, dy, 0), dx, 1); nc += np.roll(np.roll(al, dy, 0), dx, 1)
        nb2 = np.zeros_like(img)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nb2 += np.roll(np.roll(img2 * al, dy, 0), dx, 1)
        fill = (al == 0) & (nc > 0)
        img[fill] = nb[fill] / nc[fill]; img2[fill] = nb2[fill] / nc[fill]; al[fill] = 1
    # blur away the mesh faceting (normalised by the island mask)
    k = np.exp(-0.5 * (np.arange(-8, 9) / 3.0) ** 2); k /= k.sum()
    def blur(a):
        a = np.apply_along_axis(lambda r: np.convolve(r, k, 'same'), 0, a)
        return np.apply_along_axis(lambda r: np.convolve(r, k, 'same'), 1, a)
    nrm_ = np.maximum(blur(al), 1e-6)
    img = blur(img * al) / nrm_ * (al > 0)
    img2 = blur(img2 * al) / nrm_ * (al > 0)
    g = np.clip(img / hi, 0, 1) * 255
    c2 = np.clip(img2 / hiC, 0, 1) * 255
    # R = cavity (hollows), G = bulge (domes the fabric is taut over)
    Image.fromarray(np.dstack([g, c2, np.zeros_like(g), al * 255]).astype(np.uint8), 'RGBA').save(out)
    print('wrote', out)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'assets/model.vrm', sys.argv[2] if len(sys.argv) > 2 else 'assets/shape_map.png')
