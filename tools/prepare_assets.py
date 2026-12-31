"""Builds the UV masks used by the generator from the VRoid model.

Usage: python3 tools/prepare_assets.py path/to/model.vrm assets/
Writes:
  uv_island.png  - white where the torso/hip UV island of the body skin is
  uv_allowed.png - island grown by a small gutter, never touching other islands
"""
import json, struct, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

S = 2048
CT = {5126: 'f4', 5123: 'u2', 5125: 'u4', 5121: 'u1'}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def load(path):
    b = open(path, 'rb').read()
    L = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + L])
    bin0 = 20 + L + 8

    def acc(i):
        a = j['accessors'][i]
        bv = j['bufferViews'][a['bufferView']]
        off = bin0 + bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        n = NC[a['type']]
        dt = np.dtype(CT[a['componentType']])
        stride = bv.get('byteStride', 0)
        if stride and stride != n * dt.itemsize:
            raw = np.frombuffer(b, np.uint8, stride * a['count'], off).reshape(a['count'], stride)
            return raw[:, :n * dt.itemsize].copy().view(dt).reshape(a['count'], n)
        return np.frombuffer(b, dt, a['count'] * n, off).reshape(a['count'], n)
    return j, acc


def main(vrm, out):
    j, acc = load(vrm)
    body = None
    for mesh in j['meshes']:
        for p in mesh['primitives']:
            if 'Body_00_SKIN' in j['materials'][p['material']]['name']:
                body = p
    uv = acc(body['attributes']['TEXCOORD_0']) * S
    pos = acc(body['attributes']['POSITION'])
    idx = acc(body['indices']).reshape(-1, 3)

    # connected UV islands (shared vertex index or identical UV)
    par = list(range(len(uv)))

    def f(x):
        while par[x] != x:
            par[x] = par[par[x]]
            x = par[x]
        return x

    def union(a, b):
        ra, rb = f(a), f(b)
        if ra != rb:
            par[ra] = rb
    for t in idx:
        union(t[0], t[1]); union(t[0], t[2])
    seen = {}
    for i, u in enumerate(np.round(uv, 2)):
        k = tuple(u)
        if k in seen:
            union(seen[k], i)
        else:
            seen[k] = i
    isl = np.array([f(t[0]) for t in idx])

    # torso/hip island = island containing the UV point at the front hip (1024, 1000)
    target = None
    for t, i in zip(idx, isl):
        p = uv[t]
        if p[:, 0].min() <= 1024 <= p[:, 0].max() and p[:, 1].min() <= 1000 <= p[:, 1].max():
            target = i
            break
    own = Image.new('L', (S, S), 0)
    other = Image.new('L', (S, S), 0)
    do, dx = ImageDraw.Draw(own), ImageDraw.Draw(other)
    for t, i in zip(idx, isl):
        poly = [tuple(uv[k]) for k in t]
        (do if i == target else dx).polygon(poly, fill=255)
    own.save(f'{out}/uv_island.png')
    grown = own.filter(ImageFilter.MaxFilter(21))          # ~10px gutter
    keep_out = other.filter(ImageFilter.MaxFilter(5))      # never touch other islands
    allowed = np.array(grown) & ~np.array(keep_out)
    allowed = np.where(np.array(own) > 0, 255, allowed).astype(np.uint8)
    rgba = np.zeros((S, S, 4), np.uint8)
    rgba[..., :3] = 255
    rgba[..., 3] = allowed
    Image.fromarray(rgba, 'RGBA').save(f'{out}/uv_allowed.png')
    print('ok', np.array(own).astype(bool).sum(), allowed.astype(bool).sum())


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
