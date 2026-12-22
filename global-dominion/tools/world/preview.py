"""Anteprima diagnostica delle province (PNG)."""
import pickle, sys
from PIL import Image, ImageDraw
from common import *
d = pickle.load(open(WORK / 'provinces.pkl', 'rb'))
x0, y0, x1, y1, W = [float(v) for v in sys.argv[1:6]]
W = int(W); k = W / (x1 - x0); H = int((y1 - y0) * k * 1.3)
im = Image.new('RGB', (W, H), '#1d3442'); dr = ImageDraw.Draw(im)
import colorsys
nats = sorted({p['nation'] for p in d['provs']})
for i, p in enumerate(d['provs']):
    h = (nats.index(p['nation']) * 0.381966) % 1
    c = tuple(int(v * 255) for v in colorsys.hls_to_rgb(h, 0.45 + 0.12 * ((i * 0.618) % 1), 0.35))
    for g in p['geom'].geoms:
        b = g.bounds
        if b[2] < x0 or b[0] > x1 or b[3] < y0 or b[1] > y1: continue
        pts = [((x - x0) * k, (y1 - y) * k * 1.3) for x, y in g.exterior.coords]
        dr.polygon(pts, fill=c, outline='#e8e0c8')
for p in d['provs']:
    c = p['geom'].representative_point()
    if x0 < c.x < x1 and y0 < c.y < y1: dr.text(((c.x - x0) * k - 20, (y1 - c.y) * k * 1.3), p['name'][:18].encode('latin1', 'replace').decode('latin1'), fill='white')
im.save(sys.argv[6])
