#!/usr/bin/env python3
"""OffCore logo generator: title, icon and large icon for a service.

Wordmark "<prefix>off" where the first "o" of "off" is a power symbol, with a
gradient arc sweeping over the word and landing in a glow on that power "o".

Usage (from a service repo, needs Pillow and DejaVu Sans Bold):
  python3 core/build/make_logo.py --prefix zee --bg 12,10,31 \
      --arc 130,40,220 190,70,255 255,120,200 255,230,250 [--out assets]
Writes <out>/title.png (260x130), icon.png (80x80), iconLarge.png (130x130)
and <out>/../development/logo_full.png when that folder exists.
"""
import argparse
import math
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
SS = 4  # supersampling factor

WHITE = (255, 255, 255, 255)
ICON_BG = (8, 12, 38, 255)
# Arc gradient stops (position, rgb); replaced by --arc.
RAINBOW = [
    (0.00, (138, 43, 226)),
    (0.22, (40, 110, 255)),
    (0.45, (0, 200, 255)),
    (0.65, (60, 230, 140)),
    (0.82, (255, 220, 60)),
    (1.00, (255, 250, 235)),
]
PREFIX = "hots"


def lerp(a, b, t):
    return a + (b - a) * t


def rainbow(t):
    for (t0, c0), (t1, c1) in zip(RAINBOW, RAINBOW[1:]):
        if t <= t1:
            k = (t - t0) / (t1 - t0) if t1 > t0 else 0
            return tuple(int(lerp(c0[i], c1[i], k)) for i in range(3))
    return RAINBOW[-1][1]


def bezier(p0, c, p1, t):
    x = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * c[0] + t ** 2 * p1[0]
    y = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * c[1] + t ** 2 * p1[1]
    return x, y


def power_symbol(d, cx, cy, r, w, col):
    d.arc([cx - r, cy - r, cx + r, cy + r], start=-58, end=238, fill=col, width=w)
    d.line([cx, cy - r - w * 0.2, cx, cy - r * 0.05], fill=col, width=w)
    for x, y in ((cx, cy - r - w * 0.2), (cx, cy - r * 0.05)):
        d.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=col)


def wordmark(height):
    """Returns an RGBA image of the full logo, height = font size in px."""
    h = height * SS
    font = ImageFont.truetype(FONT, h)
    left, right = PREFIX, "ff"
    probe = ImageDraw.Draw(Image.new("RGBA", (1, 1)))
    w_left = probe.textlength(left, font=font)
    w_right = probe.textlength(right, font=font)
    ascent, descent = font.getmetrics()

    x_height = h * 0.55
    r = int(x_height * 0.5)
    gap = int(h * 0.05)
    stroke = max(2, int(h * 0.115))

    top_pad = int(h * 0.85)  # room for the arc above the letters
    side = int(h * 0.25)
    width = int(side + w_left + gap + 2 * r + gap + w_right + side)
    total_h = top_pad + ascent + descent + int(h * 0.1)
    im = Image.new("RGBA", (width, total_h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)

    base = top_pad + ascent
    x0 = side
    d.text((x0, top_pad), left, font=font, fill=WHITE)
    cx = x0 + w_left + gap + r
    cy = int(base - x_height / 2)
    power_symbol(d, cx, cy, r, stroke, WHITE)
    d.text((x0 + w_left + gap + 2 * r + gap, top_pad), right, font=font, fill=WHITE)

    # Arc: starts low on the left, sweeps over the word, lands on top of the power "o".
    p0 = (x0 - h * 0.12, base - x_height * 0.15)
    p1 = (cx, cy - r - stroke * 1.4)
    c = (lerp(p0[0], p1[0], 0.42), top_pad - h * 0.95)

    arc = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ad = ImageDraw.Draw(arc)
    steps = 400
    prev = bezier(p0, c, p1, 0)
    for i in range(1, steps + 1):
        t = i / steps
        pt = bezier(p0, c, p1, t)
        # thin at the start, fuller towards the end, slight taper right at the tip
        wdt = lerp(h * 0.012, h * 0.06, math.sin(min(t, 0.93) / 0.93 * math.pi / 2))
        col = rainbow(t) + (int(lerp(90, 255, min(1, t * 1.6))),)
        ad.line([prev, pt], fill=col, width=max(1, int(wdt)))
        ad.ellipse([pt[0] - wdt / 2, pt[1] - wdt / 2, pt[0] + wdt / 2, pt[1] + wdt / 2], fill=col)
        prev = pt

    # Soft glow under the arc and a bright flare where it meets the "o".
    glow = arc.filter(ImageFilter.GaussianBlur(h * 0.05))
    flare = Image.new("RGBA", im.size, (0, 0, 0, 0))
    fd = ImageDraw.Draw(flare)
    fr = h * 0.16
    fd.ellipse([p1[0] - fr, p1[1] - fr, p1[0] + fr, p1[1] + fr], fill=(255, 255, 240, 200))
    flare = flare.filter(ImageFilter.GaussianBlur(h * 0.09))
    core = Image.new("RGBA", im.size, (0, 0, 0, 0))
    cd = ImageDraw.Draw(core)
    cr = h * 0.045
    cd.ellipse([p1[0] - cr, p1[1] - cr, p1[0] + cr, p1[1] + cr], fill=(255, 255, 255, 255))
    core = core.filter(ImageFilter.GaussianBlur(h * 0.012))

    out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    for layer in (glow, glow, arc, im, flare, core):
        out.alpha_composite(layer)
    out = out.crop(out.getbbox())
    return out.resize((out.width // SS, out.height // SS), Image.LANCZOS)


def fit(img, w, h, bg, fill=0.86):
    canvas = Image.new("RGBA", (w, h), bg)
    s = min(w * fill / img.width, h * fill / img.height)
    img = img.resize((max(1, int(img.width * s)), max(1, int(img.height * s))), Image.LANCZOS)
    canvas.alpha_composite(img, ((w - img.width) // 2, (h - img.height) // 2))
    return canvas


def rgb(text):
    parts = [int(p) for p in text.split(",")]
    if len(parts) != 3 or not all(0 <= p <= 255 for p in parts):
        raise argparse.ArgumentTypeError("colour must be r,g,b")
    return tuple(parts)


def main():
    global ICON_BG, RAINBOW, PREFIX
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--prefix", required=True, help='text before "off", e.g. zee')
    ap.add_argument("--bg", type=rgb, default=ICON_BG[:3], help="icon background r,g,b")
    ap.add_argument("--arc", type=rgb, nargs="+", help="arc gradient colours r,g,b ...")
    ap.add_argument("--out", default="assets", help="output folder (default: assets)")
    a = ap.parse_args()
    PREFIX = a.prefix.lower()
    ICON_BG = a.bg + (255,)
    if a.arc:
        n = len(a.arc)
        RAINBOW = [(i / (n - 1) if n > 1 else 1.0, c) for i, c in enumerate(a.arc)]
    os.makedirs(a.out, exist_ok=True)
    logo = wordmark(160)
    fit(logo, 260, 130, (0, 0, 0, 0), 0.96).save(os.path.join(a.out, "title.png"))
    fit(logo, 80, 80, ICON_BG, 0.9).save(os.path.join(a.out, "icon.png"))
    fit(logo, 130, 130, ICON_BG, 0.9).save(os.path.join(a.out, "iconLarge.png"))
    dev = os.path.join(a.out, "..", "development")
    if os.path.isdir(dev):
        logo.save(os.path.join(dev, "logo_full.png"))
    print("logo written to " + a.out)


if __name__ == "__main__":
    main()
