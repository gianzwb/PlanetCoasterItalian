"""Mappa di base dipinta: copertura del suolo NE2 + rilievo ombreggiato dal DEM, batimetria, bagliore costiero → tessere WebP 512 px."""
import io, os, shutil, sys
from concurrent.futures import ProcessPoolExecutor
import cv2
import numpy as np
import rasterio
from PIL import Image
from shapely.geometry import shape, box
from shapely.strtree import STRtree
from common import *

MAXZ = 6
TILE = 512
M = 72  # margine per i filtri
cv2.setNumThreads(1)


def dem_level(z):
    """DEM alla risoluzione del livello z (512·2^z px sul globo)."""
    p = WORK / (f'dem_l{z}.npy' if z < 6 else 'dem_merc.npy')
    if not p.exists():
        a = np.load(dem_level(z + 1), mmap_mode='r'); h, w = a.shape[0] // 2 * 2, a.shape[1]
        o = np.empty((h // 2, w // 2), np.float32)
        for r in range(0, h // 2, 256):
            b = np.asarray(a[r * 2:min(h, (r + 256) * 2)]); o[r:r + b.shape[0] // 2] = b.reshape(b.shape[0] // 2, 2, w // 2, 2).mean((1, 3))
        np.save(p, o)
    return p


def smooth_caspian():
    """Il DEM ha per il Caspio una batimetria a blocchi di circa 0,7°: la si leviga (una volta sola), senza toccare le rive."""
    done = WORK / 'caspian.ok'
    if done.exists(): return
    a = np.load(WORK / 'dem_merc.npy', mmap_mode='r+'); n = a.shape[1]
    X = lambda lo: int((lo + 180) / 360 * n); Y = lambda la: int((.5 - math.log(math.tan(math.pi / 4 + math.radians(la) / 2)) / (2 * math.pi)) * n)
    v = (slice(Y(47.6), Y(36.2)), slice(X(46), X(55))); b = np.array(a[v]); w = (b < -26).astype(np.float32)
    f = cv2.GaussianBlur(b * w, (0, 0), 46) / np.maximum(cv2.GaussianBlur(w, (0, 0), 46), 1e-3)
    near = np.minimum(1, cv2.distanceTransform((w > 0).astype(np.uint8), cv2.DIST_L2, 5) / 40)
    a[v] = np.where(w > 0, np.minimum(-27, -27 + (f + 27) * near * 1.15), b); a.flush()
    for z in range(6): (WORK / f'dem_l{z}.npy').unlink(missing_ok=True)
    done.touch()


def noise_tex():
    p = WORK / 'noise.npy'
    if not p.exists():
        rng = np.random.default_rng(3); n = 1024; out = []
        fy, fx = np.meshgrid(np.fft.fftfreq(n), np.fft.fftfreq(n), indexing='ij'); f = np.hypot(fx, fy) + 1e-6
        def mk(filt):
            t = np.fft.ifft2(np.fft.fft2(rng.standard_normal((n, n))) * filt).real; return ((t - t.mean()) / t.std()).astype(np.float32)
        out.append(mk(np.exp(-((f - .22) / .09) ** 2)))            # 0 chioma: grumi di 3-6 px
        out.append(mk(f ** -1.1 * (f > .004)))                       # 1 frattale largo
        out.append(mk(np.exp(-(((fx * .9 + fy * .45)) / .035) ** 2 - ((fy * .9 - fx * .45 - .09) / .035) ** 2) + np.exp(-(((fx * .9 + fy * .45)) / .035) ** 2 - ((fy * .9 - fx * .45 + .09) / .035) ** 2)))  # 2 dune
        out.append(mk(np.exp(-(f / .35) ** 2) * (f > .08)))          # 3 grana fine
        np.save(p, np.stack(out))
    return p


S = {}


def init():
    S['ne'] = rasterio.open(next((RASTER / 'lc').glob('*.tif')))
    S['noise'] = np.load(noise_tex())
    land = [g for n in ('ne_10m_land', 'ne_10m_minor_islands') for f in load_ne(n) for g in getattr(shape(f['geometry']), 'geoms', [shape(f['geometry'])])]
    lakes = [g for f in load_ne('ne_10m_lakes') if f['geometry'] for g in getattr(shape(f['geometry']), 'geoms', [shape(f['geometry'])])]
    ice = [g for f in load_ne('ne_10m_glaciated_areas') if f['geometry'] for g in getattr(shape(f['geometry']), 'geoms', [shape(f['geometry'])])]
    for k, v in (('land', land), ('lakes', lakes), ('ice', ice)): S[k] = (v, STRtree(v))


def px2ll(x, y, n):
    return x / n * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * y / n))))


def mask(kind, x0, y0, w, h, n, ss=3):
    """Rasterizzazione antialias dei poligoni in pixel Mercatore."""
    geoms, tree = S[kind]
    im = np.zeros((h * ss, w * ss), np.uint8)
    for off in (-360, 0, 360):
        lo0, la1 = px2ll(x0, y0, n); lo1, la0 = px2ll(x0 + w, y0 + h, n)
        for i in tree.query(box(lo0 - off, la0, lo1 - off, la1)):
            g = geoms[i]
            rings = []
            for r in [g.exterior, *g.interiors]:
                c = np.asarray(r.coords)[:, :2]
                la = np.radians(np.clip(c[:, 1], -85.05, 85.05))
                X = ((c[:, 0] + off + 180) / 360 * n - x0) * ss; Y = ((.5 - np.log(np.tan(np.pi / 4 + la / 2)) / (2 * np.pi)) * n - y0) * ss
                rings.append(np.round(np.column_stack([X, Y]) * 16).astype(np.int32))
            t = np.zeros_like(im) if len(rings) > 1 else im
            cv2.fillPoly(t, rings, 255, cv2.LINE_8, 4)
            if t is not im: np.maximum(im, t, out=im)
    return cv2.resize(im, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def C(h): return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255


def mix(a, b, t): return a + (b - a) * t[..., None]


def shade(d, px, ex):
    """Ombreggiatura multidirezionale; px = metri per pixel (per riga)."""
    gx = cv2.Sobel(d, cv2.CV_32F, 1, 0, ksize=3) / 8 / px * ex; gy = cv2.Sobel(d, cv2.CV_32F, 0, 1, ksize=3) / 8 / px * ex
    nz = 1 / np.sqrt(1 + gx * gx + gy * gy)
    out = 0
    for az, alt, wt in ((315, 42, .58), (285, 38, .16), (350, 38, .18), (45, 50, .08)):
        a, e = np.radians(az), np.radians(alt)
        lx, ly, lz = np.sin(a) * np.cos(e), -np.cos(a) * np.cos(e), np.sin(e)
        out = out + wt * np.clip((-gx * lx - gy * ly + lz) * nz, 0, 1) / lz
    return out  # 1 = piano


def render(z, x0, y0, w, h):
    n = TILE << z
    X0, Y0, W, H = x0 - M, y0 - M, w + 2 * M, h + 2 * M
    ys = np.arange(Y0, Y0 + H) + .5; xs = np.arange(X0, X0 + W) + .5
    dm = np.load(dem_level(z), mmap_mode='r')
    yi = np.clip(np.arange(Y0, Y0 + H), 0, dm.shape[0] - 1)
    e = np.asarray(dm[yi[0]:yi[-1] + 1])[yi - yi[0]][:, np.arange(X0, X0 + W) % n].astype(np.float32)
    e[np.arange(Y0, Y0 + H) >= dm.shape[0]] = 0
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * np.clip(ys, 0, n) / n)))).astype(np.float32)
    al = np.abs(lat)[:, None]
    # colori NE2 riproiettati
    ds = S['ne']; k = ds.width / n
    sy = (90 - lat) / 180 * ds.height; r0, r1 = max(0, int(sy.min()) - 4), min(ds.height, int(sy.max()) + 5)
    c0, c1 = int(np.floor(X0 * k)) - 4, int(np.ceil((X0 + W) * k)) + 4
    dec = max(1, int(k / 1.5))
    def rd(a, b): return ds.read(window=((r0, r1), (a, b)), out_shape=(3, max(1, (r1 - r0) // dec), max(1, (b - a) // dec)), resampling=rasterio.enums.Resampling.average)
    parts = [rd(a % ds.width if a >= 0 else a + ds.width, (a % ds.width if a >= 0 else a + ds.width) + (b - a)) for a, b in split(c0, c1, ds.width)]
    src = np.moveaxis(np.concatenate(parts, 2), 0, -1).astype(np.float32)
    fx, fy = src.shape[1] / (c1 - c0), src.shape[0] / (r1 - r0)
    mx = np.broadcast_to(((xs * k - c0) * fx - .5).astype(np.float32), (H, W)); my = np.broadcast_to(((sy - r0) * fy - .5).astype(np.float32)[:, None], (H, W))
    land = mask('land', X0, Y0, W, H, n); lake = mask('lakes', X0, Y0, W, H, n) if z >= 3 else mask('lakes', X0, Y0, W, H, n) ** 1.3
    # NE2 è bianco sul mare: riempie sotto costa col colore di terra più vicino
    wht = (src.min(2) > 252).astype(np.float32); ok = 1 - cv2.dilate(wht, np.ones((3, 3)))
    if 0 < ok.sum():
        num, den = cv2.GaussianBlur(src * ok[..., None], (0, 0), 3), cv2.GaussianBlur(ok, (0, 0), 3)
        num2, den2 = cv2.GaussianBlur(src * ok[..., None], (0, 0), 14), cv2.GaussianBlur(ok, (0, 0), 14)
        fill = np.where(den[..., None] > .02, num / np.maximum(den, 1e-4)[..., None], num2 / np.maximum(den2, 1e-6)[..., None])
        src = np.where(ok[..., None] > 0, src, np.clip(fill, 90, 255)).astype(np.float32)
    ne = cv2.remap(src, mx, my, cv2.INTER_CUBIC if dec == 1 else cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    nz = S['noise'][:, np.arange(Y0, Y0 + H) % 1024][:, :, np.arange(X0, X0 + W) % 1024]
    r, g, b = ne[..., 0], ne[..., 1], ne[..., 2]; lum = ne.mean(2)
    grn = g - r + nz[1] * 2.2
    # ── pesi delle classi ──
    m_px = (40075016 / n * np.cos(np.radians(np.clip(lat, -84, 84))))[:, None].astype(np.float32)
    gx = cv2.Sobel(e, cv2.CV_32F, 1, 0, ksize=3) / 8 / m_px; gy = cv2.Sobel(e, cv2.CV_32F, 0, 1, ksize=3) / 8 / m_px
    slope = np.hypot(gx, gy) * [6, 5, 4, 3, 2.2, 1.5, 1][z]
    forest = ss(11, 32, grn); trop = ss(24, 14, al)
    dry = np.maximum(ss(1, 15, -grn + ss(30, 50, r - b) * 4), ss(218, 232, lum) * ss(9, 1, grn)) * ss(54, 44, al)
    tund = ss(9, 2, np.abs(g - r)) * ss(55, 63, al) * ss(188, 204, b)
    ice = np.maximum(ss(232, 244, b) * ss(-1, 6, b - r) * ss(54, 62, al), mask('ice', X0, Y0, W, H, n) if z >= 2 else 0)
    plateau = ss(3300, 4600, e) * ss(8, 0, np.abs(grn)) * ss(-6, 4, b - r + 4)
    # ── tavolozza ──
    big = nz[1] * .5
    grass = mix(np.broadcast_to(C('#8d9560'), (H, W, 3)), C('#aaa06c'), ss(-4, 14, -grn + 12 + big * 3))
    steppe = mix(np.broadcast_to(C('#ada271'), (H, W, 3)), C('#b9a67b'), ss(208, 232, lum + big * 4))
    fcol = mix(mix(np.broadcast_to(C('#4d6544'), (H, W, 3)), C('#3c5a49'), ss(50, 60, al)), C('#3a5f38'), trop)
    sand = mix(mix(np.broadcast_to(C('#b3936a'), (H, W, 3)), C('#c9ad80'), ss(205, 226, lum + big * 3)), C('#dac79c'), ss(226, 242, lum + big * 3))
    base = mix(grass, steppe, ss(2, -9, grn))
    base = mix(base, fcol, forest * (.9 + .1 * np.clip(nz[1], -1, 1)))
    base = mix(base, sand, dry)
    base = mix(base, C('#a3a18f') * (1 + .03 * big[..., None]), tund * .92)
    base = mix(base, C('#a89b86'), plateau * .75)
    # variazione tonale naturale di NE2
    loc = lum - cv2.GaussianBlur(lum, (0, 0), 14)
    base = base * (1 + np.clip(loc / 150, -.16, .16))[..., None]
    # roccia sui pendii, neve in quota
    rock = ss(.10, .34, slope) * ss(500, 1700, e) * (1 - ice)
    base = mix(base, C('#85786a'), rock * .62)
    snow = ss(0, 750, e - np.interp(al, [0, 20, 30, 36, 42, 48, 60, 72], [5000, 5600, 5750, 5350, 3900, 2700, 1500, 850]).astype(np.float32) + nz[3] * 90 - dry * 700)
    base = mix(base, C('#e4e9ec'), np.maximum(ice, snow * .85))
    # ── grana dei terreni ──
    fs = [.3, .5, .7, .9, 1, 1, 1][z]
    base = base * (1 + fs * (nz[0] * [.02, .03, .045, .065, .085, .085, .085][z] * forest * (1 - ice) + nz[2] * .028 * dry * ss(.05, .01, slope) + nz[3] * .022 + nz[1] * .022))[..., None]
    # ── rilievo: massa larga + dettaglio ──
    dl = np.where(land > .3, np.maximum(e, 0), 0)
    k1 = [30, 22, 16, 12, 9, 7, 5.5][z]
    s1 = shade(dl, m_px, k1); s2 = shade(cv2.GaussianBlur(dl, (0, 0), 2.2), m_px, k1 * 1.5); s3 = shade(cv2.GaussianBlur(dl, (0, 0), 7), m_px, k1 * 2.0)
    sh = np.clip(.46 * s1 + .32 * s2 + .22 * s3, .18, 1.7)
    dark, lite = np.clip(1 - sh, 0, 1), np.clip(sh - 1, 0, .7)
    soft = 1 - .35 * ice
    base = base * (1 - dark * 1.02 * soft)[..., None] + C('#2a3350') * (dark * .16 * soft)[..., None]
    base = base + (C('#fff0cf') - base) * (lite * .62)[..., None]
    # occlusione dei fondovalle
    tpi = e - cv2.GaussianBlur(e, (0, 0), 6); base = base * (1 + np.clip(tpi / 900, -.13, .10) * land)[..., None]
    base = base * 1.05
    # ── mare ──
    dep = np.where(land > .9, 0, np.maximum(-e, 0)); dep = cv2.GaussianBlur(dep, (0, 0), 1.2)
    sea = np.empty((H, W, 3), np.float32)
    st = np.array([0, 40, 130, 400, 1500, 3200, 4600, 6200, 9000], np.float32)
    cl = np.stack([C(c) for c in ('#4a7a86', '#3d6d7c', '#315f70', '#274f61', '#204455', '#1b3b4c', '#163343', '#112a39', '#0d2230')])
    for i in range(3): sea[..., i] = np.interp(dep, st, cl[:, i])
    db = cv2.GaussianBlur(np.minimum(e, 0), (0, 0), 1.6)
    bs = shade(db, m_px, k1 * .9); sea = sea * (1 + np.clip(bs - 1, -.30, .26) * .75)[..., None]
    sea = sea * (1 + nz[1] * .016 + nz[3] * .010)[..., None]
    D = cv2.distanceTransform((land < .5).astype(np.uint8), cv2.DIST_L2, 5)
    q = [.45, .55, .7, .85, 1, 1.25, 1.6][z]
    glow = np.exp(-D / (7 * q)) * .34 + np.exp(-D / (22 * q)) * .16
    sea = mix(sea, C('#7fb0b2'), glow)
    for ring, wt in ((5.5 * q, .10), (11 * q, .065), (17.5 * q, .04)):  # linee di costa da carta nautica
        sea = sea + (C('#a9cfcd') - sea) * (np.exp(-((D - ring) / .75) ** 2) * wt * ss(30, 74, 90 - al * .8))[..., None]
    # laghi
    lk = np.clip(lake, 0, 1) * (1 - ice * .5)
    Dl = cv2.distanceTransform((lake > .5).astype(np.uint8), cv2.DIST_L2, 5)
    lcol = mix(np.broadcast_to(C('#2d5a6b'), (H, W, 3)), C('#6a9ea3'), np.exp(-Dl / 4) * .5)
    # ── composizione ──
    inner = cv2.distanceTransform((land > .5).astype(np.uint8), cv2.DIST_L2, 5)
    base = base * (1 - np.exp(-inner / 1.6) * .20)[..., None]
    img = mix(sea, base, land)
    img = mix(img, lcol, lk * land)
    img = np.clip(img, 0, 1)
    # leggera desaturazione complessiva e curva
    gy_ = img @ np.array([.299, .587, .114], np.float32)
    img = gy_[..., None] + (img - gy_[..., None]) * .92
    out = (np.clip(img, 0, 1) * 255 + .5).astype(np.uint8)[M:-M, M:-M]
    return out, land[M:-M, M:-M]


def split(a, b, w):
    """Intervallo di colonne con ritorno a capo."""
    out = []
    while a < b:
        q = (a // w + 1) * w; e = min(b, q); out.append((a, e)); a = e
    return out


def job(a):
    z, tx, ty, nt, q, root = a
    img, land = render(z, tx * TILE, ty * TILE, nt * TILE, nt * TILE)
    tot = 0; res = []
    for j in range(nt):
        for i in range(nt):
            X, Y = tx + i, ty + j
            t = img[j * TILE:(j + 1) * TILE, i * TILE:(i + 1) * TILE]
            if z == MAXZ and (X, Y) not in S['z6']: continue
            p = Path(root) / str(z) / str(X); p.mkdir(parents=True, exist_ok=True)
            lf = land[j * TILE:(j + 1) * TILE, i * TILE:(i + 1) * TILE].mean()
            Image.fromarray(t).save(p / f'{Y}.webp', quality=q if lf > .02 else q - 12, method=6)
            s = (p / f'{Y}.webp').stat().st_size; tot += s; res.append((X, Y, s))
    return z, tot, res


def pick_z6(limit):
    """Tessere z6: terre popolate o strategiche, le più utili entro il limite."""
    w = json.load(open(OUT / 'world.json')); land = np.load(WORK / 'land.npy', mmap_mode='r')
    n = 64; score = {}
    for y in range(8, 44):
        for x in range(n):
            lo0, la1 = px2ll(x, y, n); lo1, la0 = px2ll(x + 1, y + 1, n)
            r0, c0 = cell(lo0 + 1e-6, la1); r1 = cell(0, la0)[0]
            f = float(np.asarray(land[r0:max(r1, r0 + 1), c0:c0 + int(360 / n * RES)]).mean())
            if f > .004: score[(x, y)] = [f, 0, (la0 + la1) / 2]
    for p in w['provinces']:
        lo, la = p['center']; y = (.5 - math.log(math.tan(math.pi / 4 + math.radians(la) / 2)) / (2 * math.pi)) * n; k = (int((lo + 180) / 360 * n), int(y))
        if k in score: score[k][1] += 1 + p['cityTier']
    val = {k: f + min(c, 4) * .8 - max(0, abs(l) - 60) * .12 for k, (f, c, l) in score.items()}
    best = sorted(val, key=val.get, reverse=True)
    return set(best[:limit])


def init2(z6): init(); S['z6'] = z6


def build(limit=1080, q=(80, 80, 80, 80, 78, 74, 66), only=None):
    """only=(ovest, sud, est, nord): ridipinge solo le tessere che toccano il riquadro."""
    smooth_caspian()
    for z in range(5, -1, -1): dem_level(z)
    noise_tex()
    z6 = pick_z6(limit)
    root = OUT / 'tiles'
    if not only: shutil.rmtree(root, ignore_errors=True)
    jobs = []
    for z in range(MAXZ + 1):
        nt = min(2, 1 << z)
        for tx in range(0, 1 << z, nt):
            for ty in range(0, 1 << z, nt):
                if z == MAXZ and not any((tx + i, ty + j) in z6 for i in range(nt) for j in range(nt)): continue
                if z >= 3 and px2ll(0, ty, 1 << z)[1] < -66: continue
                if only:
                    lo0, la1 = px2ll(tx, ty, 1 << z); lo1, la0 = px2ll(tx + nt, ty + nt, 1 << z)
                    if lo1 < only[0] or lo0 > only[2] or la1 < only[1] or la0 > only[3]: continue
                jobs.append((z, tx, ty, nt, q[z], str(root)))
    tot = {}; cnt = {}
    with ProcessPoolExecutor(3, initializer=init2, initargs=(z6,)) as ex:
        for z, t, r in ex.map(job, jobs): tot[z] = tot.get(z, 0) + t; cnt[z] = cnt.get(z, 0) + len(r)
    (OUT / 'tiles' / 'index.json').write_text(json.dumps({'maxBase': MAXZ - 1, 'detail': MAXZ, 'tiles': sorted(f'{x}/{y}' for x, y in z6)}, separators=(',', ':')))
    print({z: (cnt[z], round(tot[z] / 1e6, 2)) for z in tot}, 'totale MB', round(sum(tot.values()) / 1e6, 1), 'file', sum(cnt.values()))


if __name__ == '__main__':
    if len(sys.argv) == 6 and sys.argv[1] == 'solo': build(only=tuple(map(float, sys.argv[2:])))
    elif len(sys.argv) > 2:  # prova: tiles.py z lng lat w h file
        z, lo, la, w, h = int(sys.argv[1]), *map(float, sys.argv[2:4]), *map(int, sys.argv[4:6])
        for k in range(5, z - 1, -1): dem_level(k)
        init(); n = TILE << z
        x = int((lo + 180) / 360 * n - w / 2); y = int((.5 - math.log(math.tan(math.pi / 4 + math.radians(la) / 2)) / (2 * math.pi)) * n - h / 2)
        Image.fromarray(render(z, x, y, w, h)[0]).save(sys.argv[6])
    else: build()
