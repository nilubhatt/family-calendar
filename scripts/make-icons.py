"""Draws the app icons (a calendar page with two dots) with Pillow."""
import sys
from PIL import Image, ImageDraw

GREEN = (31, 111, 92, 255)
WHITE = (255, 255, 255, 255)
out = sys.argv[1] if len(sys.argv) > 1 else 'web/icons'

def icon(size, pad_ratio=0.0, bg=True, mono=False):
    s = size * 4  # draw large, then shrink for smooth edges
    img = Image.new('RGBA', (s, s), GREEN if bg else (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = s * (0.2 + pad_ratio)
    x0, y0, x1, y1 = pad, pad * 1.05, s - pad, s - pad * 0.95
    fg = WHITE
    r = s * 0.06
    d.rounded_rectangle([x0, y0, x1, y1], radius=r, fill=fg)
    band = y0 + (y1 - y0) * 0.24
    d.rounded_rectangle([x0, y0, x1, band], radius=r, fill=(220, 239, 232, 255) if not mono else fg)
    d.rectangle([x0, band - r, x1, band], fill=(220, 239, 232, 255) if not mono else fg)
    ring_w = s * 0.035
    for fx in (0.32, 0.68):
        cx = x0 + (x1 - x0) * fx
        d.rounded_rectangle([cx - ring_w / 2, y0 - s * 0.05, cx + ring_w / 2, y0 + s * 0.06], radius=ring_w / 2, fill=GREEN if not mono else fg)
    dot = (x1 - x0) * 0.09
    cols = [(37, 99, 235, 255), (22, 163, 74, 255), (234, 88, 12, 255)]
    for i, fx in enumerate((0.3, 0.5, 0.7)):
        cx = x0 + (x1 - x0) * fx
        cy = band + (y1 - band) * 0.52
        d.ellipse([cx - dot, cy - dot, cx + dot, cy + dot], fill=cols[i] if not mono else (0, 0, 0, 0))
    return img.resize((size, size), Image.LANCZOS)

icon(192).save(f'{out}/icon-192.png')
icon(512).save(f'{out}/icon-512.png')
icon(512, pad_ratio=0.08).save(f'{out}/maskable-512.png')
icon(180).convert('RGB').save(f'{out}/apple-touch-icon.png')
icon(96, bg=False, mono=True).save(f'{out}/badge-96.png')
