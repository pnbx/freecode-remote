"""Icons for the freecode remote phone app: a prompt chevron with a signal arc."""
from PIL import Image, ImageDraw, ImageFilter
from pathlib import Path

OUT = Path(__file__).parent / "web"
OUT.mkdir(exist_ok=True)

BG = (19, 19, 19, 255)
LIME = (214, 249, 169, 255)


def build(size, maskable=False):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    if maskable:
        d.rectangle([0, 0, size, size], fill=BG)
    else:
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.235), fill=BG)

    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    r = int(size * 0.55)
    gd.ellipse([size * 0.5 - r, -r * 0.8, size * 0.5 + r, r * 0.85], fill=(214, 249, 169, 52))
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(size * 0.09)))

    s = 0.74 if maskable else 0.92
    cx, cy = size / 2, size / 2
    w = max(2, int(size * 0.075 * s))

    # prompt chevron
    span = size * 0.16 * s
    reach = size * 0.13 * s
    d.line([(cx - span, cy - reach), (cx - span * 0.25, cy), (cx - span, cy + reach)],
           fill=LIME, width=w, joint="curve")

    # signal arcs to the right (the "remote")
    lw = max(2, int(w * 0.82))
    for i, rad in enumerate((0.10, 0.175, 0.25)):
        box = [cx - size * rad * 0.05, cy - size * rad, cx + size * rad * 1.9, cy + size * rad]
        d.arc(box, start=-58, end=58, fill=LIME, width=lw)

    if not maskable:
        inset = max(1, int(size * 0.006))
        d.rounded_rectangle([inset, inset, size - 1 - inset, size - 1 - inset],
                            radius=int(size * 0.235), outline=(255, 255, 255, 24),
                            width=max(1, int(size * 0.004)))
    return img


build(192).save(OUT / "icon-192.png")
build(512).save(OUT / "icon-512.png")
build(512, maskable=True).save(OUT / "icon-maskable-512.png")
build(180).save(OUT / "icon-180.png")

for f in sorted(OUT.glob("*.png")):
    print(f.name, f.stat().st_size)
