"""Glifi SDF (formato PBF di MapLibre) da Barlow Condensed, licenza SIL OFL 1.1."""
import unicodedata
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont
from scipy import ndimage as ndi
from common import *

FONTS = {'gd-bold': 'BarlowCondensed-SemiBold', 'gd-medium': 'BarlowCondensed-Medium', 'gd-italic': 'BarlowCondensed-MediumItalic'}
BASE = 'https://raw.githubusercontent.com/google/fonts/main/ofl/barlowcondensed'
RANGES = [0, 256, 512, 768, 7680, 7936, 8192]
SIZE, BUF, RAD, CUT, SS = 24, 3, 8, .25, 8


def fetch():
    for f in [*(v + '.ttf' for v in FONTS.values()), 'OFL.txt']: curl(f'{BASE}/{f}', CACHE / 'fonts' / f)


def cmap(): fetch(); return set(TTFont(CACHE / 'fonts' / 'BarlowCondensed-Medium.ttf').getBestCmap())


_cm = None


def san(s):
    """Sostituisce i caratteri assenti dal font con l'equivalente senza segni diacritici."""
    global _cm
    if _cm is None: _cm = cmap()
    if not s: return s
    s = s.replace('ʿ', "'").replace('ʾ', "'").replace('ʼ', "'").replace('ʻ', "'").replace('’', "'")
    o = ''
    for ch in unicodedata.normalize('NFC', s):
        if ord(ch) in _cm: o += ch; continue
        for q in unicodedata.normalize('NFKD', ch):
            if ord(q) in _cm and not unicodedata.combining(q): o += q
    return o


def vi(n):
    o = b''
    while True:
        b = n & 127; n >>= 7
        o += bytes([b | (128 if n else 0)])
        if not n: return o


def fld(i, v):
    if isinstance(v, bytes): return vi(i << 3 | 2) + vi(len(v)) + v
    return vi(i << 3) + vi(v)


def zz(n): return (n << 1) ^ (n >> 31) if n >= 0 else ((-n) << 1) - 1


def build():
    fetch()
    shutil_ok = OUT / 'fonts'; shutil_ok.mkdir(parents=True, exist_ok=True)
    (shutil_ok / 'OFL.txt').write_bytes((CACHE / 'fonts' / 'OFL.txt').read_bytes())
    for name, file in FONTS.items():
        path = CACHE / 'fonts' / f'{file}.ttf'
        cm = TTFont(path).getBestCmap(); font = ImageFont.truetype(str(path), SIZE * SS, layout_engine=ImageFont.Layout.BASIC); asc = round(font.getmetrics()[0] / SS)
        for r0 in RANGES:
            gl = b''
            for cp in range(r0, r0 + 256):
                if cp not in cm: continue
                ch = chr(cp); adv = round(font.getlength(ch) / SS)
                x0, y0, x1, y1 = font.getbbox(ch, anchor='ls')
                m = fld(1, cp)
                if x1 > x0 and y1 > y0:
                    L, T = int(np.floor(x0 / SS)), int(np.floor(y0 / SS)); w, h = int(np.ceil(x1 / SS)) - L, int(np.ceil(y1 / SS)) - T
                    W, H = (w + 2 * BUF) * SS, (h + 2 * BUF) * SS
                    im = Image.new('L', (W, H), 0); ImageDraw.Draw(im).text(((BUF - L) * SS, (BUF - T) * SS), ch, 255, font=font, anchor='ls')
                    a = np.asarray(im) > 127
                    d = np.where(a, -ndi.distance_transform_edt(a) + .5, ndi.distance_transform_edt(~a) - .5) / SS
                    d = d.reshape(h + 2 * BUF, SS, w + 2 * BUF, SS)[:, SS // 2 - 1:SS // 2 + 1, :, SS // 2 - 1:SS // 2 + 1].mean((1, 3))
                    b = np.clip(np.round(255 - 255 * (d / RAD + CUT)), 0, 255).astype(np.uint8)
                    m += fld(2, b.tobytes()) + fld(3, w) + fld(4, h) + fld(5, zz(L)) + fld(6, zz(-T - asc)) + fld(7, adv)
                else: m += fld(3, 0) + fld(4, 0) + fld(5, 0) + fld(6, 0) + fld(7, adv)
                gl += fld(3, m)
            p = OUT / 'fonts' / name; p.mkdir(exist_ok=True)
            (p / f'{r0}-{r0 + 255}.pbf').write_bytes(fld(1, fld(1, name.encode()) + fld(2, f'{r0}-{r0 + 255}'.encode()) + gl))
    print('glifi', sum(f.stat().st_size for f in (OUT / 'fonts').rglob('*.pbf')) // 1000, 'kB')


if __name__ == '__main__': build()
