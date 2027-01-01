# Underwear Designer

Windows desktop app that procedurally designs new VRoid underwear-bottom textures
(2048 × 2048, same layout as the body texture) and previews them on the Mika VRM.

* **Randomize** (Space / R) builds a new underwear and bra from smooth analytic
  curves — it does not cut up or combine the reference textures.
* The left viewport shows the new set on the model with a random skin tone; the right
  viewport shows the **nearest of your own textures** (by shape overlap), with the
  top 5 for the open tab listed in the side panel.
* **Export underwear PNG…** and **Export bra PNG…** (Ctrl+S exports the open tab) each
  save one layer as a separate transparent 2048² PNG.

## Design controls

| Control | Meaning |
|---|---|
| Crotch coverage | narrow (leaves the crotch strip low and cuts inside it, like the Nier Thong) → wide (Full Coverage Briefs) |
| Rear coverage | cheeky (steep cut down to the bottom of the butt seam) → full (runs along the bottom of the hip) |
| Rise | waist height |
| Leg opening shape | flat → extremely high arch |
| Leg opening shift | arch apex toward the front ↔ back |
| Waistband straightness | waist follows the leg curve (string styles) ↔ runs straight across |
| Wrinkles | painted-on wear folds that follow the model's 3D shape (`assets/shape_map.png`, baked by `tools/bake_shape.py`): creases leave the hollows (crack, crotch) and wrap around the cheeks, plus gusset tension lines, sag folds and elastic gathers. Mirrored left/right; the seed picks the style. Never changes the cut |
| Wrinkle opacity | blends the folds into the main colour → full strength |
| New wrinkles | rolls only the wrinkle seed (a new fold layout), everything else stays |
| Trim / Waistband | on/off + thickness; trim never runs along the butt seam |
| Outer trim (lace) | Scallop, Floral, Picot, Ruffle, Eyelash or Zigzag lace sticking out of the leg openings and/or waist onto the skin; depth, pattern scale, colour |
| Faux seams | front panel, gusset, rear panel, hip; position + thickness |
| Print | any texture in `assets/prints` or added with **Add prints…**; recoloured with the garment palette (or tonal shades of the fabric), random scale and offset, tiled straight across (scale snapped so it meets itself at the back seam); seams, trims and wrinkles always sit on top |
| Decal | a bow, logo or any image in `assets/decals` / **Add decals…**, placed where it makes sense (centre front or back under the waist, the hips, the leg-opening apex, across a cheek; on the bra: gore, band, strap base; on socks: front or side of the band); takes the garment colours or keeps its own |
| Colors | generated OKLCH palettes and/or your swatches (`assets/swatches`, or **Add swatches…**); accents are picked to stand out from the fabric |

### Brands

Each design is made by one of eight fictional brands (a randomized factor with its own
lock; pick one to see how that brand would make the *same* design):

| Brand | Character |
|---|---|
| Simplicity | default shapes, no prints or outer trims, always a trim and/or waistband |
| Regency | default shapes, never wrinkled, no trims or outer trims |
| Allure | narrower crotch and/or cheekier rear, higher leg openings; always lace or a bow |
| CrossCut | no outer trims; curves sharpened into angular facets |
| Party Goods | simple like Simplicity, always a print, often wrinkly, loud colours |
| Regalia | always a thick trim |
| Signature | never wrinkled; the Signature logo as a print, a decal or looped around the band |
| Thatcher Co | simple, always the Thatcher print at its native size, muted colours, often wrinkly |

Brand rules also apply to the bra (prints, trims, lace, logo) and the socks: Simplicity
plain knits with a band, Regency self-coloured tops without trims, Allure long, sheer
and lace-topped or bowed, CrossCut sharp V tops, Party Goods loud prints or stripes,
Regalia thick bands, Signature the logo around the band or on it, Thatcher Co the
Thatcher print in muted colours. Logos are shifted lighter or darker when they would
blend into the colour under them. Brand artwork lives in `assets/brand`.

The panel names the cut (Thong, Tanga, Cheeky, Brazilian Briefs, Hipsters, French Cut, Boyshort, Full Coverage Briefs…, with Low/High Rise, High Cut, Trimmed or Lace-Trim where they apply), measured from the finished shape, and the underwear PNG is exported under that name, e.g. `CheekyHipsters_1a2b3c4d.png`. Prints and swatches you add are kept in the app's data folder (**Open … folder**).

### Bra tab

| Control | Meaning |
|---|---|
| Cup coverage | minimal (adhesive / half cup) → full cup |
| Neckline | deep plunge → high centre gore |
| Cup shape | triangle → rounded |
| Cup width | narrow → wide |
| Band width | thin underband → wide (T-shirt / sports) band |
| Side / back height | band only → high sides and back |
| Lower length | 0 = band only → 100 = camisole down the whole torso (never onto the legs) |
| Straps | classic, racerback or strapless; width |
| Trim / band colour / lace / faux seams | neckline & band trim, band and straps in the trim colour, rare lace, underwire and cup seams |
| Print / Decal | same print and decal library as the underwear (straps stay plain) |

The bra is named from its finished shape in the references' naming (Plunge, Half Cup,
Balconette, Full Cup, T-Shirt, Wireless, Triangle, Bikini, Racerback, Sports, Strapless,
Adhesive, Longline, Camisole), with Lace-Trim / Trimmed and the brand in front, e.g.
*Signature Trimmed Plunge Bra*, and exported under that name.

The bra can follow the underwear colors or use its own. **Randomize** makes a new
underwear and a new bra (use *Keep this underwear* / *Keep this bra* to hold one);
each has its own export button and is saved as a separate PNG
(named after the cut / style, e.g. `SignatureCheekyHipsters_<seed>.png`, `SignatureTrimmedPlungeBra_<seed>.png`). The right viewport shows the nearest of
your underwear textures together with the nearest of your bra textures.

### Socks tab

Socks and stockings are painted on the leg islands (each leg is one unrolled tube) and
the feet (`assets/foot_mask.png`, baked from the mesh by `tools/bake_feet.py`).

| Control | Meaning |
|---|---|
| Length | ankle → crew → knee-high → over-the-knee → thigh-high |
| Top edge | straight ↔ curved (higher at the front) |
| Top band | welt height, accent colour, ribbed |
| Ribbing / Stripes / Knit pattern | vertical ribs; stripes under the band or all the way down; argyle or polka dots |
| Sheer | denier (skin shows through; band and toes stay denser) |
| Contrast toes | toes in the accent colour |
| Garters | a suspender belt (height, width from string-thin to corset-wide, front V / point, scalloped edge, boning, lace trim) with front, side and back straps, each with its own position, lean, width and flare (kept to their side of the leg so they never cross or run off the hips), plus ( flared / tabbed join, length adjusters, clip / ring / bow clasps, silver / gold / fabric hardware), or a ruffled thigh garter with an optional bow (bows use the bow decal). Garters are painted over the underwear. Straps cross from the leg onto the hip exactly where the mesh does (`assets/garter_seam.json`, baked by `tools/bake_garter.py`), keeping their real width |
| Lace top / Print / Decal | lace above the top edge, library prints, bows or logos on the band |

The style is named (e.g. *Ribbed Knee-High Socks*, *Sheer Lace-Top Thigh-Highs*,
*Gartered Stockings*) and exported as its own PNG. The right viewport adds the nearest
of the sock textures in `assets/sock_references`.

**Load preview model…** (Preview section) swaps Mika for any VRoid `.vrm` you pick, in
both viewports, until the app closes or you load another. Nothing is saved or
adjusted for that model; it is only a preview (it needs VRoid's usual
`Body_00_SKIN` body material, otherwise Mika stays).

**Load pose (.fbx)…** poses both preview models with a Mixamo animation (download it
from Mixamo as *FBX Binary*; "Without Skin" is fine). Pick the moment with **Pose
frame**, or tick **Play animation**; **A-pose** goes back to the default. The pose
stays when you load another preview model, and is not saved.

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
Reference textures live in `assets/references/` (underwear) and `assets/bra_references/` (bras) (any 2048² PNG added there is
indexed on the next build).
