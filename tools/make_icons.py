#!/usr/bin/env python3
"""App icons for install-as-app (PWA): a clean "WC" monogram in the World Class logo style
(red lettering, light-blue ring with stars, white). Brand colors: red #BC2028, blue #36C4F2, white.
The site's logo.png is only 188x192, too small for crisp 512 px icons, so the mark is drawn here.
Usage: python3 tools/make_icons.py   (writes site/icons/*.png)"""
import math, os
from PIL import Image, ImageDraw, ImageFont
RED, BLUE, WHITE = (0xBC, 0x20, 0x28), (0x36, 0xC4, 0xF2), (255, 255, 255)
FONT = '/usr/share/fonts/truetype/sand-box/google/Luckiest Guy/LuckiestGuy-Regular.ttf'
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'site', 'icons')

def star(d, cx, cy, r, fill):
    pts = []
    for i in range(10):
        a = -math.pi / 2 + i * math.pi / 5
        rr = r if i % 2 == 0 else r * 0.45
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    d.polygon(pts, fill=fill)

def mark(size, scale):
    """scale = fraction of the canvas the ring spans (maskable icons keep it inside the safe zone)."""
    S = size * 4                                   # draw big, scale down (smooth edges)
    im = Image.new('RGB', (S, S), WHITE); d = ImageDraw.Draw(im)
    c = S / 2; R = S * scale / 2; w = R * 0.13
    d.ellipse([c - R, c - R, c + R, c + R], outline=BLUE, width=int(w))
    d.ellipse([c - R + w * 1.7, c - R + w * 1.7, c + R - w * 1.7, c + R - w * 1.7], outline=BLUE, width=max(2, int(w * 0.28)))
    for ang in (200, 340):                         # two stars on the ring, like the logo
        a = math.radians(ang); star(d, c + (R - w / 2) * math.cos(a), c + (R - w / 2) * math.sin(a), w * 1.05, WHITE)
        star(d, c + (R - w / 2) * math.cos(a), c + (R - w / 2) * math.sin(a), w * 0.8, RED)
    f = ImageFont.truetype(FONT, int(R * 0.88))
    txt = 'WC'; bb = d.textbbox((0, 0), txt, font=f); tw, th = bb[2] - bb[0], bb[3] - bb[1]
    x, y = c - tw / 2 - bb[0], c - th / 2 - bb[1] - R * 0.10
    d.text((x + R * 0.035, y + R * 0.045), txt, font=f, fill=BLUE)               # offset shadow (logo style)
    d.text((x, y), txt, font=f, fill=RED, stroke_width=int(R * 0.02), stroke_fill=RED)
    f2 = ImageFont.truetype(FONT, int(R * 0.27))
    t2 = 'STAFF'; bb2 = d.textbbox((0, 0), t2, font=f2); t2w = bb2[2] - bb2[0]
    d.text((c - t2w / 2 - bb2[0], c + R * 0.42 - bb2[1]), t2, font=f2, fill=BLUE)
    return im.resize((size, size), Image.LANCZOS)

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for name, size, scale in [('icon-192.png', 192, 0.92), ('icon-512.png', 512, 0.92), ('icon-maskable-512.png', 512, 0.74),
                              ('icon-maskable-192.png', 192, 0.74), ('apple-touch-icon.png', 180, 0.86)]:
        mark(size, scale).save(os.path.join(OUT, name), optimize=True)
        print('wrote', name)
