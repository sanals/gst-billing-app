"""Make the smaller copies of the invoice pictures that go into every invoice PDF.

The PDF engine (expo-print / Chromium) re-encodes each picture as raw RGB pixels
plus an alpha mask, so a PDF's size follows pixel count and colour noise, not the
PNG file size. These copies cut a sample invoice PDF from 0.90 MB to 0.28 MB with
no visible change at print size (logo 120 px, QR 120 px, seal 143 px wide):

- qrcode: flattened onto the bank panel's #f9f9f9 and turned to grey levels with a
  contrast clamp (<=70 black, >=190 background). A hard black/white threshold was
  tried and damaged the small "@indianbk" text. The QR still decodes to the same link.
- logo: 300 px wide, 64 colours.
- seal: 358 px wide, 16 colours (keeps transparency; it overlaps the signature).

Originals in assets/ are left untouched (the preview screen shows assets/seal.png).
Run:  python scripts/shrink-invoice-images.py   then   node scripts/convert-images.js
Needs Pillow.
"""
import os
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'assets')
OUT = os.path.join(SRC, 'invoice')
PANEL_GREY = 249  # #f9f9f9, the background of the bank details panel behind the QR


def qr_levels(lo=70, hi=190):
    im = Image.open(os.path.join(SRC, 'qrcode.png')).convert('RGBA')
    bg = Image.new('RGBA', im.size, (PANEL_GREY, PANEL_GREY, PANEL_GREY, 255))
    bg.alpha_composite(im)
    grey = bg.convert('L')
    return grey.point(lambda v: 0 if v <= lo else (PANEL_GREY if v >= hi else round((v - lo) * PANEL_GREY / (hi - lo))))


def shrink(name, width, colours):
    im = Image.open(os.path.join(SRC, name + '.png')).convert('RGBA')
    if width < im.size[0]:
        im = im.resize((width, round(im.size[1] * width / im.size[0])), Image.LANCZOS)
    return im.quantize(colors=colours, method=Image.Quantize.FASTOCTREE).convert('RGBA')


os.makedirs(OUT, exist_ok=True)
qr_levels().save(os.path.join(OUT, 'qrcode.png'), optimize=True)
shrink('logo', 300, 64).save(os.path.join(OUT, 'logo.png'), optimize=True)
shrink('seal', 358, 16).save(os.path.join(OUT, 'seal.png'), optimize=True)
for n in ('logo', 'qrcode', 'seal'):
    print(n, os.path.getsize(os.path.join(OUT, n + '.png')), 'bytes')
