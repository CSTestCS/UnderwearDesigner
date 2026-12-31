# Underwear Designer

Windows desktop app that procedurally designs new VRoid underwear-bottom textures
(2048 × 2048, same layout as the body texture) and previews them on the Mika VRM.

* **Randomize** (Space / R) builds a new design from smooth analytic curves — it does
  not cut up or combine the reference textures.
* The left viewport shows the new design on the model with a random skin tone and the
  supplied bra; the right viewport shows the **nearest of your own textures**
  (by shape overlap), with the top 5 listed in the side panel.
* **Export PNG…** (Ctrl+S) saves only the underwear layer as a transparent 2048² PNG.

## Design controls

| Control | Meaning |
|---|---|
| Crotch coverage | narrow (leaves the crotch strip low and cuts inside it, like the Nier Thong) → wide (Full Coverage Briefs) |
| Rear coverage | cheeky (steep cut down to the bottom of the butt seam) → full (runs along the bottom of the hip) |
| Rise | waist height |
| Leg opening shape | flat → extremely high arch |
| Leg opening shift | arch apex toward the front ↔ back |
| Waistband straightness | waist follows the leg curve (string styles) ↔ runs straight across |
| Trim / Waistband | on/off + thickness; trim never runs along the butt seam |
| Outer trim (lace) | Scallop, Floral, Picot, Ruffle, Eyelash or Zigzag lace sticking out of the leg openings and/or waist onto the skin; depth, pattern scale, colour |
| Faux seams | front panel, gusset, rear panel, hip; position + thickness |
| Colors | curated OKLCH palettes (neutrals black→white, pastels, vivid, deep), muddy hues avoided |

Each slider has a lock: locked values are kept when you randomize.
The export dialog reopens in the folder you last exported to.

## How the textures stay valid

* `tools/prepare_assets.py` reads the body UVs from the VRM and writes
  `assets/uv_island.png` (the hip/torso UV island) and `assets/uv_allowed.png`
  (island + ~10 px gutter, never touching the arm/leg islands). Every design is
  clipped to `uv_allowed.png`, so the fabric never bleeds onto arms or legs.
* Lace is the one thing allowed onto the legs. `tools/build_remap.py` precomputes,
  for every leg texel within 7.5 cm of the hip, where it would sit in the hip
  island's UV chart if that chart continued past its edge (stepping outward from the
  nearest shared hip/leg boundary by the true 3D distance, at the hip's texel
  density). Designs are drawn in that extended chart and leg texels sample it, so
  the lace crosses the UV seam with no break, offset or change of scale.
* Designs are mirror-symmetric about the front centre (x = 1024), so the two
  halves of the back seam always meet at the same height with matching slope.
* The waist line is computed with a constrain-then-smooth pass and the leg opening is
  made of tangent-continuous cubic Béziers, so there are no kinks.

## Build

```bash
npm install
npm start            # run in development (Electron)
npm run dist         # -> release/UnderwearDesigner-1.0.0-portable.exe
```

To use a different model, replace `assets/model.vrm` and rerun
`python3 tools/prepare_assets.py assets/model.vrm assets` and
`python3 tools/build_remap.py assets/model.vrm assets`.
Reference textures live in `assets/references/` (any 2048² PNG added there is
indexed on the next build).
