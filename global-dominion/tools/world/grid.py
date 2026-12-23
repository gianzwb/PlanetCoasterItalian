"""Griglia di navigazione (packages/shared/src/navgrid.ts): terra e mare, terreno, strade, fiumi invalicabili con ponti, provincia di ogni cella.

`base` lavora con gli indici provvisori di nav.py; `write` riordina le province e scrive world/navgrid.json.
"""
import base64, gzip
from heapq import heappush as heapq_push, heappop as heapq_pop
from collections import defaultdict
import numpy as np
import numba as nb
import rasterio.features, rasterio.transform
import shapely
from shapely.ops import linemerge
from shapely.geometry import shape, LineString, Point, box
from common import *
from config import *

NRES, NORTH, SOUTH = 24, 84, -57
NW, NH = 360 * NRES, (NORTH - SOUTH) * NRES
SUB = 4  # sottocelle per lato nella misura della copertura
SEA, LAKE, VOID = 0, 10, 11
EAST, DOWN = 64, 128
KM = 111.2 / NRES


def gcell(lng, lat): return min(NH - 1, max(0, int((NORTH - lat) * NRES))), int(math.floor((lng + 180) * NRES)) % NW
def gcell_ll(r, c): return (c + .5) / NRES - 180, NORTH - (r + .5) / NRES


@nb.njit(cache=True)
def _reduce(fine, mass, lake, s, kind, prov, comp, eb, sb, below, belowm):
    """Riduce le sottocelle: copertura di maggioranza, provincia e massa terrestre prevalenti, separazione d'acqua fra celle vicine."""
    H, W = kind.shape
    vals = np.zeros(s * s, np.int64); cnt = np.zeros(s * s, np.int64)
    for r in range(H):
        for c in range(W):
            for which in range(2):
                n = 0; land = 0; lk = 0
                src = fine if which == 0 else mass
                for a in range(s):
                    for b in range(s):
                        v = src[r * s + a, c * s + b]
                        if lake[r * s + a, c * s + b]: lk += 1
                        if v == -1: continue
                        land += 1
                        for k in range(n):
                            if vals[k] == v: cnt[k] += 1; break
                        else: vals[n] = v; cnt[n] = 1; n += 1
                if land * 2 < s * s:
                    if which == 0: kind[r, c] = 0; prov[r, c] = -1
                    comp[r, c] = -1; continue
                best = 0
                for k in range(1, n):
                    if cnt[k] > cnt[best]: best = k
                if which == 0: kind[r, c] = 10 if lk * 2 > s * s else 1; prov[r, c] = vals[best]
                else: comp[r, c] = vals[best]
            # contatto a est e a sud attraverso le sottocelle di confine
            ok = False
            c2 = (c + 1) % W * s
            for a in range(s):
                if fine[r * s + a, c * s + s - 1] != -1 and fine[r * s + a, c2] != -1: ok = True; break
            eb[r, c] = not ok
            ok = False
            for b in range(s):
                v = fine[r * s + s, c * s + b] if r < H - 1 else below[c * s + b]
                if fine[r * s + s - 1, c * s + b] != -1 and v != -1: ok = True; break
            sb[r, c] = not ok


def _cover(geoms, void):
    """Copertura di ogni cella con sottocampionamento SUB×SUB, a strisce."""
    allg = list(geoms) + list(void); N = len(geoms)
    tree = shapely.STRtree(allg)
    masses = [p for g in [shapely.coverage_union_all(list(geoms))] for p in g.geoms] + [p for g in void for p in getattr(g, 'geoms', [g])]
    mtree = shapely.STRtree(masses)
    lakes = [shape(f['geometry']) for f in load_ne('ne_10m_lakes') if f['geometry']]; ltree = shapely.STRtree(lakes)
    kind = np.zeros((NH, NW), np.uint8); prov = np.full((NH, NW), -1, np.int32); comp = np.full((NH, NW), -1, np.int32)
    eb = np.zeros((NH, NW), bool); sb = np.zeros((NH, NW), bool)
    F = NRES * SUB; step = NRES * 10
    for r0 in range(0, NH, step):
        r1 = min(NH, r0 + step); top = NORTH - r0 / NRES; h = (r1 - r0) * SUB + 1
        tr = rasterio.transform.from_origin(-180, top, 1 / F, 1 / F); bb = box(-180, top - h / F, 180, top); sh = (h, NW * SUB)
        def ras(items, fill, dt): return rasterio.features.rasterize(items, sh, fill=fill, transform=tr, dtype=dt) if items else np.full(sh, fill, dt)
        clip = lambda g: g
        ids = sorted(tree.query(bb, 'intersects')); fine = ras([(allg[i], int(i) if i < N else 32000) for i in ids[::-1]], -1, 'int32')
        mass = ras([(masses[i], int(i)) for i in mtree.query(bb, 'intersects')], -1, 'int32')
        lk = ras([(lakes[i], 1) for i in ltree.query(bb, 'intersects')], 0, 'uint8')
        _reduce(fine[:-1], mass[:-1], lk[:-1], SUB, kind[r0:r1], prov[r0:r1], comp[r0:r1], eb[r0:r1], sb[r0:r1], fine[-1], mass[-1])
    void_ = prov == 32000; kind[void_ & (kind != LAKE)] = VOID; prov[void_] = -1
    return kind, prov, comp, eb, sb


@nb.njit(cache=True)
def _chain(xs, ys, W, H, out):
    """Celle attraversate da una spezzata (coordinate in celle), a passi di quattro direzioni. Restituisce il numero di celle."""
    n = 0
    for i in range(len(xs) - 1):
        x, y, x1, y1 = xs[i], ys[i], xs[i + 1], ys[i + 1]
        cx, cy = int(np.floor(x)), int(np.floor(y)); ex, ey = int(np.floor(x1)), int(np.floor(y1))
        dx, dy = x1 - x, y1 - y; sx = 1 if dx > 0 else -1; sy = 1 if dy > 0 else -1
        tx = ((cx + (sx > 0)) - x) / dx if dx != 0 else 1e18; ty = ((cy + (sy > 0)) - y) / dy if dy != 0 else 1e18
        ddx = abs(1 / dx) if dx != 0 else 1e18; ddy = abs(1 / dy) if dy != 0 else 1e18
        for _ in range(abs(ex - cx) + abs(ey - cy) + 1):
            if n < len(out) and (n == 0 or out[n - 1, 0] != cy or out[n - 1, 1] != cx): out[n, 0] = cy; out[n, 1] = cx; n += 1
            if cx == ex and cy == ey: break
            if tx < ty: tx += ddx; cx += sx
            else: ty += ddy; cy += sy
    return n


def chain(co):
    co = np.asarray(co, float)[:, :2]
    xs, ys = (co[:, 0] + 180) * NRES, (NORTH - co[:, 1]) * NRES
    m = int(np.abs(np.diff(xs)).sum() + np.abs(np.diff(ys)).sum()) + 2 * len(xs) + 4
    out = np.empty((m, 2), np.int32); n = _chain(xs, ys, NW, NH, out); out = out[:n]
    out = out[(out[:, 0] >= 0) & (out[:, 0] < NH)]; out[:, 1] %= NW
    return out


def lines(g): return [np.asarray(q.coords) for q in getattr(g, 'geoms', [g]) if len(q.coords) > 1]


def _along(co, km):
    """Punto a `km` lungo la spezzata, con la stessa metrica di crossings."""
    s = 0
    for a, b in zip(co[:-1], co[1:]):
        L = math.hypot((b[0] - a[0]) * math.cos(math.radians(a[1])), b[1] - a[1]) * NRES * KM
        if s + L >= km: t = (km - s) / L if L else 0; return Point(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        s += L
    return Point(co[-1][:2])


def crossings(co):
    """Segmenti fra centri di celle vicine tagliati dalla spezzata: [(riga, colonna, verso, km lungo la spezzata)]. Verso 0 = est, 1 = sud. Un doppio taglio si annulla."""
    co = np.asarray(co, float)[:, :2]
    xs, ys = (co[:, 0] + 180) * NRES - .5 + 1.3e-7, (NORTH - co[:, 1]) * NRES - .5 + 1.7e-7  # i centri cadono sugli interi
    out = {}; km = 0
    for i in range(len(xs) - 1):
        x0, y0, x1, y1 = xs[i], ys[i], xs[i + 1], ys[i + 1]
        L = math.hypot((x1 - x0) * math.cos(math.radians(co[i, 1])), y1 - y0) * KM
        hits = []
        a, b = sorted((y0, y1))
        for r in range(math.ceil(a), math.floor(b) + 1):
            t = (r - y0) / (y1 - y0); hits.append((t, r, math.floor(x0 + (x1 - x0) * t), 0))
        a, b = sorted((x0, x1))
        for c in range(math.ceil(a), math.floor(b) + 1):
            t = (c - x0) / (x1 - x0); hits.append((t, math.floor(y0 + (y1 - y0) * t), c, 1))
        for t, r, c, d in sorted(hits):
            if not 0 <= r < NH - 1: continue
            k = (r, c % NW, d)
            if k in out: del out[k]
            else: out[k] = km + t * L
        km += L
    return [(*k, v) for k, v in out.items()]


@nb.njit(cache=True)
def label(land, eb, sb):
    """Componenti di terra a quattro direzioni, rispettando le barriere."""
    H, W = land.shape; lab = np.full((H, W), -1, np.int32); st = np.empty((H * W, 2), np.int32); n = 0
    for r0 in range(H):
        for c0 in range(W):
            if not land[r0, c0] or lab[r0, c0] >= 0: continue
            lab[r0, c0] = n; st[0, 0] = r0; st[0, 1] = c0; k = 1
            while k:
                k -= 1; r = st[k, 0]; c = st[k, 1]
                e = (c + 1) % W; w = (c - 1) % W
                if land[r, e] and lab[r, e] < 0 and not eb[r, c]: lab[r, e] = n; st[k, 0] = r; st[k, 1] = e; k += 1
                if land[r, w] and lab[r, w] < 0 and not eb[r, w]: lab[r, w] = n; st[k, 0] = r; st[k, 1] = w; k += 1
                if r + 1 < H and land[r + 1, c] and lab[r + 1, c] < 0 and not sb[r, c]: lab[r + 1, c] = n; st[k, 0] = r + 1; st[k, 1] = c; k += 1
                if r > 0 and land[r - 1, c] and lab[r - 1, c] < 0 and not sb[r - 1, c]: lab[r - 1, c] = n; st[k, 0] = r - 1; st[k, 1] = c; k += 1
            n += 1
    return lab, n


def base(P, cities, terr):
    """P: province (geom, nation) nell'ordine di lavoro. cities: [(lng, lat, abitanti)]. terr: terreno a 1/30°."""
    geoms = [p['geom'] for p in P]
    allp = shapely.coverage_union_all(geoms); shapely.prepare(allp)
    void = []
    for n in ('ne_10m_land', 'ne_10m_minor_islands'):
        for f in load_ne(n):
            g = shape(f['geometry'])
            for q in getattr(g, 'geoms', [g]):
                if q.bounds[3] < SOUTH: continue
                void.append(q)
    void = shapely.make_valid(np.array(void)); near = shapely.STRtree(void)
    void = [q for q in shapely.difference(void, allp) if not q.is_empty and q.area > 1e-4]
    void = [w for q in void for w in getattr(q, 'geoms', [q]) if w.geom_type == 'Polygon' and w.area > 1e-4 and w.buffer(-.004).area > 0]
    kind, prov, comp, eb, sb = _cover(geoms, void)
    print('griglia: celle di terra', int((prov >= 0).sum()), 'laghi', int((kind == LAKE).sum()), 'terra non giocabile', int((kind == VOID).sum()))
    # province senza celle: almeno quelle toccate
    cnt = np.bincount(prov[prov >= 0], minlength=len(P))
    tr = rasterio.transform.from_origin(-180, NORTH, 1 / NRES, 1 / NRES)
    for i in np.nonzero(cnt < 3)[0]:
        for q in sorted(geoms[i].geoms, key=lambda q: -q.area)[:3]:
            for r, c in ([gcell(*q.representative_point().coords[0])] if q.area < 4 / NRES ** 2 else []):
                if prov[r, c] < 0: prov[r, c] = i; kind[r, c] = 1; comp[r, c] = -2 - i

    # ── terreno ──
    rr = np.clip(((90 - (NORTH - (np.arange(NH) + .5) / NRES)) * RES).astype(int), 0, GH - 1); cc = ((np.arange(NW) + .5) / NRES * RES).astype(int)
    t = np.asarray(terr)[rr][:, cc]
    lat = (NORTH - (np.arange(NH) + .5) / NRES)[:, None]; lng = ((np.arange(NW) + .5) / NRES - 180)[None]
    t = np.where((t == 4) & (lat > 36) & (lng > -12) & (lng < 30), 0, t)  # mediterraneo asciutto, non deserto
    wet = [shape(f['geometry']) for f in load_ne('ne_10m_geography_regions_polys') if f['properties']['FEATURECLA'] == 'Wetlands']
    m = rasterio.features.rasterize([(g, 1) for g in wet], (NH, NW), transform=tr, dtype='uint8') > 0; t[m & np.isin(t, (0, 1, 5))] = 8
    m = rasterio.features.rasterize([(shape(f['geometry']), 1) for f in load_ne('ne_10m_urban_areas') if f['geometry'] and f['properties']['area_sqkm'] > 25], (NH, NW), transform=tr, dtype='uint8') > 0; t[m] = 7
    play = prov >= 0
    kind = np.where(play & (kind != LAKE), t.astype(np.uint8) + 1, kind)

    # ── acqua fra celle vicine: masse terrestri diverse o nessun contatto ──
    comp_e, comp_s = np.roll(comp, -1, 1), np.roll(comp, -1, 0)
    wrapcol = np.zeros(NW, bool); wrapcol[-1] = True
    seaE = (eb | (comp != comp_e)) & ~wrapcol[None]; seaS = sb | (comp != comp_s); seaS[-1] = False

    road = np.zeros((NH, NW), np.uint8)
    # ── ponti fissi: celle di terra sull'acqua ──
    skip = {'Eurotunnel', 'Seikan', 'Hainan', 'Seto', 'Storebælt'}; gt = shapely.STRtree(geoms); links = []
    for nm, a, b in BRIDGES:
        if nm in skip: continue
        d = np.array(b) - a; k = chain([np.array(a) - d * .02, np.array(b) + d * .02])
        for r, c in k:
            if kind[r, c] in (SEA, LAKE, VOID) or prov[r, c] < 0: prov[r, c] = gt.nearest(Point(gcell_ll(r, c))); kind[r, c] = 1
            road[r, c] = 2
        links.append(k)
    links_ends = [k[j] for k in links for j in (0, -1)]

    # ── strade ──
    cls = {'Major Highway': 2, 'Beltway': 2, 'Bypass': 2, 'Secondary Highway': 1, 'Road': 1, 'Unknown': 1}
    roadcross = defaultdict(int); rows = []; rlines = []
    for f in load_ne('ne_10m_roads'):
        c = cls.get(f['properties']['type'])
        if not c or not f['geometry']: continue
        for l in lines(shape(f['geometry'])):
            k = chain(l); rows.append((c, k)); rlines.append(LineString(l))
    for c, k in sorted(rows, key=lambda q: q[0]): road[k[:, 0], k[:, 1]] = np.maximum(road[k[:, 0], k[:, 1]], c)
    for c, k in rows:
        for (r0, c0), (r1, c1) in zip(k.tolist(), k[1:].tolist()):
            if r0 == r1: e = (r0, c0 if (c0 + 1) % NW == c1 else c1, 0)
            else: e = (min(r0, r1), c0, 1)
            roadcross[e] = max(roadcross[e], c)
    road[(kind == SEA) | (kind == LAKE) | (kind == VOID)] = 0

    # ── fiumi ──
    ct = shapely.STRtree([Point(q[0], q[1]) for q in cities]); cpop = np.array([q[2] for q in cities], float)
    rivE, rivS = np.zeros_like(seaE), np.zeros_like(seaS); gaps = set(); nr = 0; marks = {}; rt = shapely.STRtree(rlines)
    slow = np.isin(t, (5, 6, 3))
    byname = defaultdict(list)  # NE spezza i fiumi in tratti: i varchi vanno distanziati sul corso intero
    for n, f in enumerate(load_ne('ne_10m_rivers_lake_centerlines')):
        p = f['properties']
        if f['geometry'] and river_rank(p) <= RIVER_BARRIER: byname[p.get('name') or n].append(shape(f['geometry']))
    for g in byname.values():
        for l in lines(linemerge(shapely.union_all(g)) if len(g) > 1 else g[0]):
            X = [x for x in crossings(l) if play[x[0], x[1]]]; before = set(gaps)
            nr += 1
            for r, c, d, km in X: (rivS if d else rivE)[r, c] = True
            if not X: continue
            # ponti: strade principali, poi secondarie, poi vicinanza alle città; distanza minima lungo il fiume
            score = []
            for j, (r, c, d, km) in enumerate(X):
                rc = roadcross.get((r, c, d), 0); ll = Point(gcell_ll(r, c)); q = ct.query(ll.buffer(.22)); big = max((cpop[i] for i in q), default=0)
                if rc or big: score.append((-(rc * 2 + (3 if big > 1e6 else 2 if big else 0)), j, rc, big))
            got = []
            for s_, j, rc, big in sorted(score):
                km = X[j][3]; dm = 14 if rc == 2 else 26 if rc else 34
                if all(abs(km - g) >= dm for g in got): got.append(km); gaps.add(X[j][:3])
            # lunghi tratti senza ponti: un varco (guado, traghetto) a distanza plausibile
            total = X[-1][3]; got = sorted(got); far = 110 if np.mean([slow[x[0], x[1]] for x in X]) > .5 else 60
            pts = [0] + got + [total]
            for a, b in zip(pts, pts[1:]):
                n = int((b - a) / far + .5)  # nessun tratto più lungo di una volta e mezza `far`, anche quando il fiume è corto
                for i in range(1, n + 1):
                    at = a + (b - a) * i / (n + 1); j = min(range(len(X)), key=lambda j: abs(X[j][3] - at)); gaps.add(X[j][:3])
            river = LineString(l); at = {x[:3]: x[3] for x in X}
            for e in gaps - before:  # per la mappa: il punto esatto sul fiume (dove passa la strada, se c'è) e la direzione del ponte
                q = _along(l, at[e]); rc = roadcross.get(e, 0)
                if rc:
                    h = [z for i in rt.query(q.buffer(.07)) for z in shapely.get_parts(rlines[i].intersection(river)) if z.geom_type == 'Point']
                    if h: q = min(h, key=q.distance)
                s0 = river.project(q); a, b = river.interpolate(max(0, s0 - .012)), river.interpolate(s0 + .012)
                marks[e] = [round(q.x, 3), round(q.y, 3), rc, round(math.degrees(math.atan2(-(b.y - a.y), (b.x - a.x) * math.cos(math.radians(q.y)))) + 90) % 180]
    json.dump(list(marks.values()), open(WORK / 'crossings.json', 'w'))
    for r, c, d in gaps: (rivS if d else rivE)[r, c] = False
    print('fiumi', nr, 'tratti di barriera', int(rivE.sum() + rivS.sum()), 'varchi', len(gaps))
    for k in links:
        for (r0, c0), (r1, c1) in zip(k.tolist(), k[1:].tolist()):
            if r0 == r1: a = c0 if (c0 + 1) % NW == c1 else c1; seaE[r0, a] = rivE[r0, a] = False
            else: a = min(r0, r1); seaS[a, c0] = rivS[a, c0] = False
    return dict(comp=comp, ends=links_ends, kind=kind, prov=prov, road=road, seaE=seaE, seaS=seaS, rivE=rivE, rivS=rivS)


def pins(g, pts):
    """Garantisce che ogni punto (lng, lat, provincia, priorità) cada su una cella di terra della sua provincia: adatta la cella di costa oppure sposta il punto. Restituisce le posizioni."""
    kind, prov = g['kind'], g['prov']; out = [None] * len(pts); lock = g.setdefault('lock', {}); moved = []; forced = 0
    for n in sorted(range(len(pts)), key=lambda n: -pts[n][3]):
        x, y, i = pts[n][:3]; r, c = gcell(x, y)
        good = lambda r, c: prov[r, c] == i and 0 < kind[r, c] < LAKE
        for q in (pts[n][4] if len(pts[n]) > 4 else ()):
            if not good(r, c) and good(*gcell(*q)): (x, y), (r, c) = q, gcell(*q)
        if not good(r, c):
            nb4 = [(r + a, (c + b) % NW) for a, b in ((0, 1), (0, -1), (1, 0), (-1, 0)) if 0 <= r + a < NH]
            touch = [q for q in nb4 if good(*q)]; own = prov[r, c]
            lost = own >= 0 and (prov[max(0, r - 4):r + 5, max(0, c - 4):c + 5] == own).sum() < 3
            if touch and lock.get((r, c), i) == i and not lost:
                kind[r, c] = kind[touch[0]]; prov[r, c] = i; forced += 1
                q = touch[0]  # contatto garantito con la propria provincia
                if q[0] == r: a = c if q[1] == (c + 1) % NW else q[1]; g['seaE'][r, a] = g['rivE'][r, a] = False
                else: a = min(r, q[0]); g['seaS'][a, c] = g['rivS'][a, c] = False
            else:
                best = None
                for w in (3, 8, 20, 60, 200):
                    R, Cc = np.mgrid[max(0, r - w):min(NH, r + w + 1), c - w:c + w + 1]; m = (prov[R, Cc % NW] == i) & (kind[R, Cc % NW] > 0) & (kind[R, Cc % NW] < LAKE)
                    if m.any():
                        d = np.where(m, (R - r) ** 2 + ((Cc - c) * math.cos(math.radians(y))) ** 2, 1e12); k = np.unravel_index(d.argmin(), d.shape); best = (int(R[k]), int(Cc[k] % NW)); break
                if best is None:
                    if lock.get((r, c), i) != i: raise SystemExit(f'punto senza cella: {pts[n]}')
                    kind[r, c] = 1; prov[r, c] = i; best = (r, c); forced += 1
                else: moved.append((hav((x, y), gcell_ll(*best)), n))
                r, c = best; x, y = gcell_ll(r, c)
        x, y = round(x, 3), round(y, 3)  # l'arrotondamento non deve far cambiare cella
        for dx, dy in ((0, 0), (.001, 0), (-.001, 0), (0, .001), (0, -.001), (.001, .001), (-.001, -.001), (.001, -.001), (-.001, .001)):
            q = (round(x + dx, 3), round(y + dy, 3))
            if gcell(*q) == (r, c): break
        else: q = tuple(round(v, 3) for v in gcell_ll(r, c))
        lock[(r, c)] = i; out[n] = q
    print(f'  punti {len(pts)}: celle adattate {forced}, punti spostati {len(moved)}, maggiori {[(round(m[0]), pts[m[1]][:3]) for m in sorted(moved)[::-1][:4]]}')
    return out


def _open(g, a, b, road=0):
    """Toglie ogni barriera fra due celle vicine."""
    (r0, c0), (r1, c1) = a, b
    if r0 == r1: q = c0 if (c0 + 1) % NW == c1 else c1; g['seaE'][r0, q] = g['rivE'][r0, q] = False
    else: q = min(r0, r1); g['seaS'][q, c0] = g['rivS'][q, c0] = False
    if road: g['road'][r0, c0] = max(g['road'][r0, c0], road); g['road'][r1, c1] = max(g['road'][r1, c1], road)


def _causeway(g, a, b, road):
    """Striscia di celle di terra fra due celle, senza barriere: istmi sottili persi dalla griglia e ponti."""
    pa, pb = gcell_ll(*a), gcell_ll(*b); k = [tuple(q) for q in chain([pa, pb]).tolist()]; kind, prov = g['kind'], g['prov']
    for n, q in enumerate(k):
        if not 0 < kind[q] < LAKE: src = a if n * 2 < len(k) else b; kind[q] = kind[src]; prov[q] = prov[src]; g['comp'][q] = g['comp'][src]
    for u, v in zip(k, k[1:]): _open(g, u, v, road)


def heal(g, hot):
    """Riunisce ciò che la griglia ha separato per difetto di risoluzione: pezzi della stessa terraferma; isole minori con città a un passo dalla costa della stessa nazione (ponti). hot: [(cella, nazione)]."""
    from scipy.spatial import cKDTree
    kind, prov, comp = g['kind'], g['prov'], g['comp']
    ok = lambda: (kind > 0) & (kind < LAKE)
    for e in g['ends']:
        r, c = map(int, e)
        for q in ((r, (c + 1) % NW), (r, (c - 1) % NW), (r + 1, c), (r - 1, c)):
            if 0 < kind[q] < LAKE: _open(g, (r, c), q)
    n1 = n2 = n3 = 0
    # 1. celle vicine della stessa massa in componenti diverse
    land = ok(); lab, nl = label(land, g['seaE'], g['seaS']); par = np.arange(nl)
    def f(x):
        while par[x] != x: par[x] = par[par[x]]; x = par[x]
        return x
    for d, bar in enumerate((g['seaE'], g['seaS'])):
        o = np.roll(lab, -1, 1 - d); m = bar & land & np.roll(land, -1, 1 - d) & (lab != o) & (comp == np.roll(comp, -1, 1 - d))
        for r, c in zip(*np.nonzero(m)):
            a, b = f(lab[r, c]), f(o[r, c])
            if a != b: par[a] = b; bar[r, c] = False; n1 += 1
    # 2. pezzi non a contatto della stessa massa; 3. isole con città
    for _ in range(6):  # a ripetizione: pezzi uniti fra loro possono restare staccati dal corpo principale
        m2 = m3 = 0; land = ok()
        lab, nl = label(land, g['seaE'], g['seaS']); size = np.bincount(lab[land], minlength=nl); hotc = {}
        for (r, c), nat in hot: hotc.setdefault(int(lab[r, c]), nat)
        rr, cc = np.nonzero(land); L_ = lab[rr, cc]; o = np.argsort(L_, kind='stable'); rr, cc, L_ = rr[o], cc[o], L_[o]; st = np.searchsorted(L_, np.arange(nl + 1))
        M = comp[rr[st[:-1]], cc[st[:-1]]]; bym = defaultdict(list)
        for i in range(nl): bym[int(M[i])].append(i)
        same_ = lambda n, a: np.roll(lab, n, a) == lab; shore = land & ~(same_(1, 1) & same_(-1, 1) & same_(1, 0) & same_(-1, 0)); sr, sc = np.nonzero(shore); T = cKDTree(np.column_stack([sr, sc]))
        done = np.arange(nl)
        def f2(x):
            while done[x] != x: x = done[x]
            return x
        nat_of = g['nat']
        for i in np.argsort(size):
            i = int(i)
            if size[i] < 10 and i not in hotc: continue
            same = len(bym[int(M[i])]) > 1 and M[i] >= 0 and size[i] < max(size[j] for j in bym[int(M[i])])
            c1 = np.column_stack([rr[st[i]:st[i + 1]], cc[st[i]:st[i + 1]]]); k = math.cos(math.radians(gcell_ll(*c1[0])[1])); km2 = size[i] * KM * KM * k
            isl = i in hotc and km2 < 4300
            if not (same or isl): continue
            c1 = c1[shore[c1[:, 0], c1[:, 1]]]; best = None
            for a, js in zip(c1, T.query_ball_point(c1, 6 if same else 2.9)):
                for j in js:
                    b = (int(sr[j]), int(sc[j])); l2 = int(lab[b])
                    if f2(l2) == f2(i): continue
                    sm = comp[b] == M[i] and M[i] >= 0
                    if not sm and not (isl and nat_of[prov[b]] == hotc[i] and size[l2] > size[i]): continue
                    d = (0 if sm else 3) + math.hypot(a[0] - b[0], a[1] - b[1]) + (0 if max(abs(a[0] - b[0]), abs(a[1] - b[1])) < 2 else .5)
                    if best is None or d < best[0]: best = (d, (int(a[0]), int(a[1])), b, sm)
            if best:
                _causeway(g, best[1], best[2], 0 if best[3] else 2); done[f2(i)] = f2(int(lab[best[2]])); m2 += best[3]; m3 += not best[3]
        n2 += m2; n3 += m3
        if not m2 + m3: break
    print(f'  terraferma ricucita: {n1} contatti, {n2} istmi; ponti verso isole {n3}')


def connect(g):
    """Nessuna regione isolata dai fiumi: apre un varco dove serve, preferendo strade e città. Poi rimuove le barriere inutili."""
    kind, prov = g['kind'], g['prov']; land = (kind > 0) & (kind < LAKE)
    whole, nw = label(land, g['seaE'], g['seaS'])
    lab, nl = label(land, g['seaE'] | g['rivE'], g['seaS'] | g['rivS'])
    par = np.arange(nl)
    def f(x):
        while par[x] != x: par[x] = par[par[x]]; x = par[x]
        return x
    size = np.bincount(lab[land], minlength=nl); cand = []
    for d, (bar, sea) in enumerate(((g['rivE'], g['seaE']), (g['rivS'], g['seaS']))):
        o = np.roll(lab, -1, 1 - d); m = bar & ~sea & land & np.roll(land, -1, 1 - d) & (lab != o)
        for r, c in zip(*np.nonzero(m)): cand.append((-int(g['road'][r, c]) - int(np.roll(g['road'][r:r + 2, :], 0)[min(1, d), (c + 1 - d) % NW]), int(r), int(c), d))
    opened = 0
    for _, r, c, d in sorted(cand):
        a, b = f(lab[r, c]), f(lab[r + 1, c] if d else lab[r, (c + 1) % NW])
        if a != b: par[a] = b; (g['rivS'] if d else g['rivE'])[r, c] = False; opened += 1
    lab, n2 = label(land, g['seaE'] | g['rivE'], g['seaS'] | g['rivS'])
    print(f'  masse terrestri {nw}, regioni separate dai fiumi {nl - nw}, varchi aggiunti {opened}, dopo {n2 - nw}')
    assert n2 == nw
    return lab


def packed(g):
    kind, road = g['kind'], g['road']; land = (kind > 0) & (kind < LAKE); landE, landS = np.roll(land, -1, 1), np.roll(land, -1, 0); landS[-1] = False
    c = kind | np.where(land, road << 4, 0).astype(np.uint8)
    c |= np.where((g['seaE'] | g['rivE']) & land & landE, EAST, 0).astype(np.uint8); c |= np.where((g['seaS'] | g['rivS']) & land & landS, DOWN, 0).astype(np.uint8)
    return c


def write(g, idx):
    """idx: indice di lavoro → indice definitivo."""
    cells = packed(g); lut = np.array([idx[i] for i in range(len(idx))] + [0xffff], np.int64); prov = lut[g['prov']].astype(np.uint16)
    ch = np.ones_like(prov, bool); ch[:, 1:] = prov[:, 1:] != prov[:, :-1]
    start = np.r_[0, np.cumsum(ch.sum(1))].astype('<u4'); col = np.nonzero(ch)[1].astype('<u2'); val = prov[ch].astype('<u2')
    enc = lambda a: base64.b64encode(gzip.compress(a.tobytes(), 9, mtime=0)).decode()
    o = dict(res=NRES, north=NORTH, width=NW, height=NH, cells=enc(cells), rowStart=enc(start), runCol=enc(col), runProv=enc(val))
    s = json.dumps(o, separators=(',', ':')); (OUT / 'navgrid.json').write_text(s)
    print(f'navgrid.json {len(s) / 1e6:.2f} MB (celle {len(o["cells"]) / 1e6:.2f}, province {(len(o["runCol"]) + len(o["runProv"]) + len(o["rowStart"])) / 1e6:.2f}), tratti {len(col)}')
    np.save(WORK / 'grid_cells.npy', cells); np.save(WORK / 'grid_prov.npy', prov)


# ───────────── percorsi terrestri sulla griglia ─────────────
@nb.njit(cache=True)
def route(cells, cost, prov, i, j, r0, c0, r1, c1, top, left, H, Wn, k):
    """Percorso di minimo costo a otto direzioni in una finestra, rispettando barriere e regola delle diagonali. Fuori dalle due province il costo triplica."""
    W = cells.shape[1]; INF = 1e18
    g = np.full((H, Wn), INF); prev = np.full((H, Wn), -1, np.int8); done = np.zeros((H, Wn), np.bool_)
    DR = np.array([0, 0, 1, -1, 1, 1, -1, -1]); DC = np.array([1, -1, 0, 0, 1, -1, 1, -1]); LEN = np.array([k, k, 1, 1, np.hypot(1, k), np.hypot(1, k), np.hypot(1, k), np.hypot(1, k)])
    def ok(r, c):
        v = cells[top + r, (left + c) % W] & 15
        return 0 < v < 10
    def step(r, c, d):  # da (r, c) in direzione ortogonale d, senza barriera
        if d == 0: return not cells[top + r, (left + c) % W] & 64
        if d == 1: return not cells[top + r, (left + c - 1) % W] & 64
        if d == 2: return not cells[top + r, (left + c) % W] & 128
        return not cells[top + r - 1, (left + c) % W] & 128
    heap = [(0.0, r0 * Wn + c0)]; g[r0, c0] = 0
    while heap:
        q, u = heapq_pop(heap); r, c = u // Wn, u % Wn
        if done[r, c]: continue
        done[r, c] = True
        if r == r1 and c == c1: break
        for d in range(8):
            a, b = r + DR[d], c + DC[d]
            if a < 0 or b < 0 or a >= H or b >= Wn or done[a, b] or not ok(a, b): continue
            if d < 4:
                if not step(r, c, d): continue
            else:
                h, v = (0 if DC[d] > 0 else 1), (2 if DR[d] > 0 else 3)
                if not ((ok(r, b) and step(r, c, h) and step(r, b, v)) or (ok(a, c) and step(r, c, v) and step(a, c, h))): continue
            x, y = cost[top + r, (left + c) % W], cost[top + a, (left + b) % W]
            p, p2 = prov[top + a, (left + b) % W], prov[top + r, (left + c) % W]
            w = (x * (1 if p2 == i or p2 == j else 3) + y * (1 if p == i or p == j else 3)) * .5 * LEN[d]
            if q + w < g[a, b]: g[a, b] = q + w; prev[a, b] = d; heapq_push(heap, (q + w, a * Wn + b))
    path = [(r1, c1)]
    if g[r1, c1] >= INF: return path, INF
    r, c = r1, c1
    while r != r0 or c != c0:
        d = prev[r, c]; r -= DR[d]; c -= DC[d]; path.append((r, c))
    return path[::-1], g[r1, c1]


@nb.njit(cache=True)
def _free(cells, x0, y0, x1, y1):
    """Il segmento (in celle) resta su terra e non attraversa barriere."""
    H, W = cells.shape
    cx, cy = int(np.floor(x0)), int(np.floor(y0)); ex, ey = int(np.floor(x1)), int(np.floor(y1)); dx, dy = x1 - x0, y1 - y0
    sx = 1 if dx > 0 else -1; sy = 1 if dy > 0 else -1
    tx = ((cx + (sx > 0)) - x0) / dx if dx != 0 else 1e18; ty = ((cy + (sy > 0)) - y0) / dy if dy != 0 else 1e18
    ddx = abs(1 / dx) if dx != 0 else 1e18; ddy = abs(1 / dy) if dy != 0 else 1e18
    for _ in range(abs(ex - cx) + abs(ey - cy)):
        a, b = cy, cx
        if tx < ty: tx += ddx; cx += sx
        else: ty += ddy; cy += sy
        v = cells[cy, cx % W] & 15
        if v == 0 or v >= 10: return False
        if a == cy:
            if cells[a, min(b, cx) % W] & 64: return False
        elif cells[min(a, cy), b % W] & 128: return False
    return True


L = {}


def _load():
    L.update(cells=np.load(WORK / 'grid_cells_nav.npy', mmap_mode='r'), cost=np.load(WORK / 'grid_cost.npy', mmap_mode='r'), prov=np.load(WORK / 'grid_prov_nav.npy', mmap_mode='r'))
    for k in L: L[k] = np.ascontiguousarray(L[k])


def land_edge(job):
    """Percorso fra i centri di due province confinanti: (i, j, punti, costo, terreno, strada) o None."""
    i, j, a, b = job
    if abs(b[0] - a[0]) > 180: b = (b[0] - 360 * np.sign(b[0] - a[0]), b[1])
    fx, fy = lambda x: (x + 180) * NRES, lambda y: (NORTH - y) * NRES
    ra, ca, rb, cb = int(fy(a[1])), math.floor(fx(a[0])), int(fy(b[1])), math.floor(fx(b[0])); k = max(.12, math.cos(math.radians((a[1] + b[1]) / 2)))
    for pad in (30, 110, 300):
        r0, r1, c0, c1 = max(0, min(ra, rb) - pad), min(NH - 1, max(ra, rb) + pad), min(ca, cb) - int(pad / k ** .5), max(ca, cb) + int(pad / k ** .5)
        path, c = route(L['cells'], L['cost'], L['prov'], i, j, ra - r0, ca - c0, rb - r0, cb - c0, r0, c0, r1 - r0 + 1, c1 - c0 + 1, k)
        if c < 1e17: break
    else: return None
    P = np.array(path, float) + (r0 + .5, c0 + .5); P = P[:, ::-1].copy(); cs = np.array([(r + r0, (q + c0) % NW) for r, q in path])
    P[0], P[-1] = (fx(a[0]), fy(a[1])), (fx(b[0]), fy(b[1]))
    if len(P) == 1: P = np.array([(fx(a[0]), fy(a[1])), (fx(b[0]), fy(b[1]))])
    def rec(s, e):
        if e <= s + 1: return [s]
        d = P[e] - P[s]; Lg = np.hypot(*d) or 1e-9; m = P[s + 1:e] - P[s]; dist = np.abs(m[:, 0] * d[1] - m[:, 1] * d[0]) / Lg; q = int(dist.argmax())
        if dist[q] < .72 and _free(L['cells'], *P[s], *P[e]): return [s]
        q = q + s + 1 if dist[q] >= .3 else (s + e) // 2
        return rec(s, q) + rec(q, e)
    keep = rec(0, len(P) - 1) + [len(P) - 1]
    v = L['cells'][cs[:, 0], cs[:, 1]]; rd = (v >> 4) & 3
    t = int(np.bincount((v & 15) - 1, minlength=9).argmax())
    return i, j, [(float(P[q][0] / NRES - 180), float(NORTH - P[q][1] / NRES)) for q in keep], float(c), t, int(2 if np.mean(rd == 2) > .5 else 1 if np.mean(rd > 0) > .5 else 0)


def save_nav(g, slope):
    """Dati condivisi con i processi che calcolano gli archi."""
    cells = packed(g); k = cells & 15; road = (cells >> 4) & 3
    cost = 1.4 + slope * 1.1 + np.where(k == 6, .8, 0) + np.where(k == 7, .4, 0) + np.where(k == 9, .9, 0)
    cost = np.where(road == 2, .30 + slope * .06, np.where(road == 1, .50 + slope * .1, cost)).astype(np.float32)
    np.save(WORK / 'grid_cells_nav.npy', cells); np.save(WORK / 'grid_cost.npy', cost); np.save(WORK / 'grid_prov_nav.npy', g['prov'].astype(np.int32))
