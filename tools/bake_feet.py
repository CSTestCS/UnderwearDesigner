"""Bake the foot islands of the body UV layout into a mask for the sock painter.

Writes assets/foot_mask.png (2048x2048): alpha = foot skin (feet tops and soles,
every island lying below the ankle), RGB = 0.  Rasterised straight from the
mesh, so it follows the model's own UV layout.
"""
import os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from prepare_assets import load, S
from build_remap import islands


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
    img = Image.new('L', (S, S), 0)
    d = ImageDraw.Draw(img)
    n = 0
    for i in np.unique(isl):
        t = idx[isl == i]
        v = np.unique(t.ravel())
        # feet: below the ankle, big enough to be skin (not toenail caps)
        if pos[v, 1].max() > 0.14 or len(t) < 100:
            continue
        n += 1
        for tri in t:
            d.polygon([tuple(uv[k]) for k in tri], fill=255)
    img = img.filter(ImageFilter.MaxFilter(5))             # 2px gutter against seams
    out_img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    out_img.putalpha(img)
    out_img.save(out, optimize=True)
    print('foot islands', n, 'bbox', img.getbbox())


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'assets/model.vrm', sys.argv[2] if len(sys.argv) > 2 else 'assets/foot_mask.png')
