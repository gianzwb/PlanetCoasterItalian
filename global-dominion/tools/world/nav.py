"""Città, porti e grafo di navigazione: strade a costo minimo sul rilievo, rotte marittime verificate sull'acqua."""
import pickle
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import rasterio.features
import shapely
from scipy import ndimage as ndi
from scipy.spatial import ConvexHull, cKDTree
from shapely.geometry import shape, Point, LineString
from shapely.ops import nearest_points
from shapely.strtree import STRtree
from skimage.graph import MCP_Geometric
from common import *
from config import *
from rasters import TR
import cities, grid

TERR = ['plains', 'forest', 'hills', 'mountains', 'desert', 'jungle', 'tundra', 'urban', 'swamp']


def terrain_grid():
    p = WORK / 'terrain.npy'
    if p.exists(): return np.load(p)
    a = np.load(WORK / 'ne2.npy').astype(np.int16)
    e, q = np.load(WORK / 'elev.npy'), np.load(WORK / 'rough.npy')
    r, g, b = a
    lat = np.abs(90 - (np.arange(GH) + .5) / RES)[:, None]
    grn, dry = g - r, r - g
    t = np.zeros((GH, GW), np.uint8)
    t[(dry >= 6)] = 4
    t[grn >= 25] = 1
    t[(grn >= 28) & (lat < 19)] = 5
    t[(np.abs(grn) < 8) & (b > 198) & (lat > 57)] = 6
    t[(r > 215) & (b >= r - 2) & (e > 3500)] = 6
    q = ndi.uniform_filter(q, 5)
    t[(q > 170) & (e > 80)] = 2
    t[(q > 430) | ((q > 260) & (e > 2600))] = 3
    np.save(p, t)
    return t


# ───────────── dati condivisi tra processi ─────────────
G = {}


def _init():
    for n in ('prov', 'cost', 'landok', 'seaok', 'seacost'):
        G[n] = np.load(WORK / f'nav_{n}.npy', mmap_mode='r')


def smooth(pts, ok, it=2):
    """Leviga una spezzata di celle mantenendo gli estremi e restando su celle ammesse."""
    p = np.asarray(pts, float)
    for _ in range(it):
        if len(p) < 3: break
        q = p.copy(); q[1:-1] = p[1:-1] * .5 + (p[:-2] + p[2:]) * .25
        good = np.array([ok(x, y) for x, y in q])
        q[~good] = p[~good]; p = q
    return p


def simplify_ok(p, ok, tol):
    """Douglas-Peucker con verifica che ogni tratto resti su celle ammesse."""
    def seg_ok(a, b):
        n = max(2, int(max(abs(b[0] - a[0]), abs(b[1] - a[1])) * RES * 2) + 1)
        return all(ok(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(1, n))
    def rec(i, j):
        if j <= i + 1: return [i]
        a, b = p[i], p[j]; d = b - a; L = np.hypot(*d) or 1e-9
        m = p[i + 1:j] - a
        dist = np.abs(m[:, 0] * d[1] - m[:, 1] * d[0]) / L
        k = int(dist.argmax())
        if dist[k] < tol and seg_ok(a, b): return [i]
        k = k + i + 1 if dist[k] >= tol * .5 else (i + j) // 2
        return rec(i, k) + rec(k, j)
    return p[rec(0, len(p) - 1) + [len(p) - 1]]


def window(cells_r, cells_c, pad):
    return max(0, min(cells_r) - pad), min(GH - 1, max(cells_r) + pad), min(cells_c) - pad, max(cells_c) + pad


def mcp_path(cost, start, ends, lat):
    m = MCP_Geometric(cost, sampling=(1, max(.15, math.cos(math.radians(lat)))))
    cum, _ = m.find_costs([start], ends, find_all_ends=False)
    best = min(ends, key=lambda e: cum[e])
    if not np.isfinite(cum[best]): return None, None, np.inf
    return best, m.traceback(best), cum[best]


def sea_path(job):
    """Rotta tra due punti d'acqua. Ritorna la spezzata o None."""
    a, b, k, maxr = job
    dx = b[0] - a[0]
    if abs(dx) > 180: b = (b[0] - 360 * np.sign(dx), b[1])
    ok = lambda x, y: bool(G['seaok'][min(GH - 1, max(0, int((90 - y) * RES))), int(math.floor((x + 180) * RES)) % GW])
    n = max(2, int(max(abs(b[0] - a[0]), abs(b[1] - a[1])) * RES * 1.5) + 1)
    if all(ok(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(0 if ok(*a) else 1, n + (1 if ok(*b) else 0))):
        return k, [a, b]
    if maxr <= 1: return k, None
    ra, xa = int((90 - a[1]) * RES), int(math.floor((a[0] + 180) * RES))
    rb, xb = int((90 - b[1]) * RES), int(math.floor((b[0] + 180) * RES))
    pad = int(20 + 0.5 * max(abs(ra - rb), abs(xa - xb)))
    r0, r1, c0, c1 = window((ra, rb), (xa, xb), pad)
    cols = np.arange(c0, c1 + 1) % GW
    co = np.array(G['seacost'][r0:r1 + 1][:, cols], float)
    s, e = (ra - r0, xa - c0), (rb - r0, xb - c0)
    for q in (s, e):
        if co[q] < 0: co[q] = 4
    _, path, c = mcp_path(co, s, [e], (a[1] + b[1]) / 2)
    if path is None: return k, None
    pts = [((q + c0 + .5) / RES - 180, 90 - (r + r0 + .5) / RES) for r, q in path]
    pts[0], pts[-1] = a, b
    p = [tuple(q) for q in simplify_ok(smooth(pts, ok), ok, 0.03)]
    if line_km(p) > maxr * max(hav(a, b), 8): return k, None
    return k, p


def carve(mask, pts, val=1):
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        n = int(max(abs(x1 - x0), abs(y1 - y0)) * RES * 4) + 2
        pr = None
        for i in range(n + 1):
            r, c = cell(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n)
            mask[r, c] = val
            if pr and pr[0] != r and pr[1] != c: mask[pr[0], c] = val  # connessione a 4
            pr = (r, c)


WANT_CAP = {'ISR': 'Gerusalemme', 'NLD': 'Amsterdam', 'BOL': 'La Paz', 'ZAF': 'Pretoria', 'CIV': 'Abidjan', 'LKA': 'Colombo', 'IND': 'Delhi', 'PSX': 'Ramallah', 'SDS': 'Giuba', 'SAH': 'Laayoune', 'KAZ': 'Astana', 'TZA': 'Dodoma', 'NGA': 'Abuja', 'BEN': 'Porto'}


def capitals(P, inside, cinfo):
    """Luogo capitale di ogni nazione: scelta editoriale, poi NE, poi la città maggiore."""
    byn = defaultdict(list)
    for i, p in enumerate(P): byn[p['nation']] += [q for _, q in inside[i]]
    out = {}
    for n, qs in byn.items():
        if not qs: print('  nazione senza luoghi abitati in NE:', n); continue
        w = [q for q in qs if n in WANT_CAP and WANT_CAP[n].lower() in q['name'].lower()]; c = [q for q in qs if q['cap'] and q['a3'] == n] or [q for q in qs if q['cap']]
        if not (w or c): print('  capitale assente in NE:', n)
        out[n] = max(w or c or qs, key=lambda q: q['pop'])['k']
    return out


def build():
    D = pickle.load(open(WORK / 'provinces.pkl', 'rb'))
    P, places = D['provs'], D['places']
    N = len(P)
    print('province', N)
    terr = terrain_grid()
    elev, rough = np.load(WORK / 'elev.npy'), np.load(WORK / 'rough.npy')
    lake, land = np.load(WORK / 'lake.npy') > 0, np.load(WORK / 'land.npy') > 0
    prov = rasterio.features.rasterize(((p['geom'], i + 1) for i, p in enumerate(P)), (GH, GW), transform=TR, dtype='int32') - 1
    # province minuscole: almeno le celle toccate
    cnt = np.bincount(prov[prov >= 0].ravel(), minlength=N)
    for i in np.nonzero(cnt < 6)[0]:
        m = rasterio.features.rasterize([(P[i]['geom'], 1)], (GH, GW), transform=TR, dtype='uint8', all_touched=True) > 0
        prov[m & (prov < 0)] = i
    landok = (prov >= 0) & ~lake

    # ── strade reali ──
    road = np.zeros((GH, GW), np.uint8)
    cls = {'Major Highway': 2, 'Beltway': 2, 'Bypass': 2, 'Secondary Highway': 1, 'Road': 1, 'Unknown': 1}
    sh = defaultdict(list)
    for f in load_ne('ne_10m_roads'):
        c = cls.get(f['properties']['type'])
        if c and f['geometry']: sh[c].append(shape(f['geometry']))
    for c in (1, 2):
        m = rasterio.features.rasterize(((g, 1) for g in sh[c]), (GH, GW), transform=TR, dtype='uint8', all_touched=True)
        road[m > 0] = c

    # ── città principale di ogni provincia ──
    geoms = [p['geom'] for p in P]
    tree = STRtree(geoms)
    inside = defaultdict(list)
    pts = [Point(q['x'], q['y']) for q in places]
    hit = {}
    for a, b in zip(*tree.query(pts, 'within')): hit[a] = b
    for k, q in enumerate(places):
        if k in hit: inside[hit[k]].append((0, q)); continue
        j = tree.nearest(pts[k])
        if geoms[j].distance(pts[k]) < 0.12: inside[j].append((1, q))
    lcomp, _ = ndi.label(landok, np.ones((3, 3)))
    # quota di ogni provincia sulle diverse masse terrestri: la città principale va preferita su quella maggiore
    pm = prov[landok].astype(np.int64) * 2_000_000 + lcomp[landok]
    ku, kc = np.unique(pm, return_counts=True)
    shareof = defaultdict(dict)
    for k_, c_ in zip(ku, kc): shareof[int(k_ // 2_000_000)][int(k_ % 2_000_000)] = int(c_)
    def massw(i, q):
        r, c = cell(q['x'], q['y']); s_ = shareof[i]; t = sum(s_.values())
        if not t: return 1
        near = {int(v) for v in lcomp[max(0, r - 1):r + 2, max(0, c - 1):c + 2].ravel()} & set(s_)
        f = max((s_[k_] for k_ in near), default=0) / t
        return 1 if f > .35 else .05
    chosen = set(cities.pick(places, D['cinfo'], ATTACH)); ushape, _ = cities.urban_shapes(places, chosen)
    for k, q in enumerate(places): q['k'] = k; q['city'] = k in chosen
    capk = capitals(P, inside, D['cinfo'])
    for i, p in enumerate(P):
        cand = [q for _, q in inside[i]]
        rank = lambda q: massw(i, q) * q['pop'] * (50 if q['cap'] and q['a3'] == p['nation'] else 1) * (1 if not q['adm1'] else 1.15) + 1 + 1e12 * (q['k'] == capk.get(p['nation']))
        for q in cand:
            if q['k'] == capk.get(p['nation']): q['city'] = True
        best = max([q for q in cand if q['city']] or cand, key=rank, default=None)
        fx = CITY_FIX.get((p['nation'], p['name']))
        if fx: best = dict(name=fx[0], x=fx[1], y=fx[2], pop=fx[3], cap=p['nation'] in ('PSX', 'SDS'), a3=p['nation'], adm1=False, city=True, k=-1 - i)
        p['places'] = cand
        if best: x, y = best['x'], best['y']; p['city'], p['citypop'] = best['name'], best['pop']
        else: c = p['geom'].representative_point(); x, y = c.x, c.y; p['city'], p['citypop'] = p['name'], 0
        main = best if best and best['city'] else None
        p['cities'] = [dict(name=q['name'], pop=q['pop'], pos=(q['x'], q['y']), main=q is main, k=q['k'], urban=ushape.get(q['k'])) for q in sorted([q for q in cand if q['city'] and q is not main] + ([main] if main else []), key=lambda q: (q is not main, -q['pop']))]
        p['iscap'] = bool(best and best['k'] == capk.get(p['nation'])); p['center'] = (x, y)
    # ── griglia fine: le città e i centri cadono su celle della propria provincia ──
    G2 = grid.base(P, [(*c['pos'], c['pop']) for p in P for c in p['cities']], terr)
    pts, tgt = [], []
    for i, p in enumerate(P):
        if not (p['cities'] and p['cities'][0]['main']): pts.append((*p['center'], i, 1e5)); tgt.append((p, None))
        for c in p['cities']: pts.append((*c['pos'], i, c['pop'] + 1e8 * c['main'])); tgt.append((p, c))
    for (p, c), q in zip(tgt, grid.pins(G2, pts)):
        if c: c['pos'] = q
        if not c or c['main']: p['center'] = q
    # il centro deve cadere anche sulla griglia marittima a 1/30°
    for i, p in enumerate(P):
        r, c = cell(*p['center'])
        if not landok[r, c] or prov[r, c] != i:
            if prov[r, c] < 0 or np.count_nonzero(prov[max(0, r - 3):r + 4, max(0, c - 3):c + 4] == prov[r, c]) > 3: prov[r, c] = i; landok[r, c] = True

    # ── ponti ──
    bridge_pairs = []
    skip = {'Eurotunnel', 'Seikan', 'Hainan', 'Seto', 'Storebælt'}
    bridge_cells = np.zeros_like(landok)
    for nm, a, b in BRIDGES:
        if nm in skip: continue
        carve(bridge_cells, [a, b])
        ia, ib = (int(tree.nearest(Point(q))) for q in (a, b))
        if ia != ib: bridge_pairs.append((min(ia, ib), max(ia, ib)))
    landok |= bridge_cells

    slope = np.clip(ndi.uniform_filter(rough, 3) / 260, 0, 5)
    cost = 1.4 + slope * 1.1 + np.where(terr == 5, .8, 0) + np.where(terr == 6, .4, 0)
    cost = np.where(road == 2, 0.30 + slope * .06, np.where(road == 1, 0.50 + slope * .1, cost)).astype(np.float32)

    # ── mare ──
    sea = ~land & (prov < 0)
    chan = np.zeros_like(sea)
    for nm, line in CHANNELS: carve(chan, line)
    seaok = sea | chan
    # ammessi solo i collegamenti a 4 celle: evita di "bucare" istmi diagonali
    lab, n = ndi.label(seaok)
    sizes = np.bincount(lab.ravel()); sizes[0] = 0
    a = lab[:, 0]; b = lab[:, -1]
    main = sizes.argmax()
    # componenti che si saldano sull'antimeridiano
    same = {main}
    for u, v in zip(a, b):
        if u and v and (u in same or v in same): same |= {u, v}
    casp = lab[cell(51, 42)]
    okc = np.isin(lab, list(same)); oc = lab == casp
    seaok = okc | oc
    print('celle di mare', okc.sum(), 'Caspio', oc.sum())
    pad = np.concatenate([seaok[:, -300:], seaok, seaok[:, :300]], 1)
    dist = ndi.distance_transform_edt(pad)[:, 300:-300].astype(np.float32)
    seacost = np.where(seaok, 1 + 2.2 * np.clip(1 - dist / 5, 0, 1), -1).astype(np.float32)
    for n_, v in dict(prov=prov, cost=cost, landok=landok, seaok=seaok, seacost=seacost).items(): np.save(WORK / f'nav_{n_}.npy', v)
    _init()

    # ── adiacenze ──
    adj = {}
    ii, jj = tree.query(geoms, 'intersects')
    bnd = [g.boundary for g in geoms]
    for i, j in zip(ii, jj):
        if i < j:
            s = bnd[i].intersection(bnd[j])
            if s.length > 0.012:
                s = shapely.line_merge(shapely.union_all([q for q in getattr(s, 'geoms', [s]) if q.length > 0]))
                adj[(int(i), int(j))] = s
    for q in bridge_pairs: adj.setdefault(q, None)
    print('coppie confinanti', len(adj))

    # ── porti ──
    neports = [(f['geometry']['coordinates'], f['properties'].get('scalerank') or 9) for f in load_ne('ne_10m_ports')]
    coast_sea = seaok & ndi.binary_dilation(landok | bridge_cells, np.ones((3, 3)))
    ptree = cKDTree([c for c, _ in neports])
    for i, p in enumerate(P):
        x0, y0, x1, y1 = p['geom'].bounds
        cx, cy = p['center']
        r, c = cell(cx, cy)
        # finestra attorno alla città, crescente
        p['port'] = None
        full = max(abs(cy - y0), abs(y1 - cy), min(180, max(abs(cx - x0), abs(x1 - cx)))) * RES + 6
        for w in (40, 120, 300, 700):
            r0, r1, c0, c1 = max(0, r - w), min(GH - 1, r + w), c - w, c + w
            cols = np.arange(c0, c1 + 1) % GW
            mine = prov[r0:r1 + 1][:, cols] == i
            near = coast_sea[r0:r1 + 1][:, cols] & ndi.binary_dilation(mine, np.ones((3, 3)))
            if near.any():
                co = np.where(mine & landok[r0:r1 + 1][:, cols], cost[r0:r1 + 1][:, cols], -1).astype(float)
                co[r - r0, c - c0] = 1
                co[near] = 1.0
                cum, _ = (m := MCP_Geometric(co, sampling=(1, math.cos(math.radians(cy))))).find_costs([(r - r0, c - c0)])
                e = np.argwhere(near & np.isfinite(cum))
                if len(e):
                    ll = np.array([((q[1] + c0 + .5) / RES - 180, 90 - (q[0] + r0 + .5) / RES) for q in e])
                    d, _ = ptree.query(ll)
                    sc = np.array([cum[tuple(q)] for q in e]) + np.minimum(d * RES, 14) * .8 - np.minimum(dist[e[:, 0] + r0, (e[:, 1] + c0) % GW], 3)
                    k = sc.argmin(); q = tuple(e[k])
                    path = [((b_ + c0 + .5) / RES - 180, 90 - (a_ + r0 + .5) / RES) for a_, b_ in m.traceback(q)]
                    sx, sy = ll[k]
                    p['port'] = dict(sea=(float(sx), float(sy)), path=path)
                    break
            if w > full: break
        if p['port']:
            q = nearest_points(p['geom'], Point(p['port']['sea']))[0]
            sx, sy = p['port']['sea']
            if not -180 <= sx <= 180: sx = wrap(sx)
            L = math.hypot(q.x - sx, q.y - sy) or 1
            t = min(.6, .02 / L)
            pos = (q.x + (sx - q.x) * t, q.y + (sy - q.y) * t)  # appena oltre la linea di costa
            pp = p['port']['path'][:-1] or [p['center']]
            ok = lambda x, y: bool(landok[cell(wrap(x), y)])
            pp[0] = p['center']
            if len(pp) > 1: pp = [tuple(v) for v in simplify_ok(smooth(pp, ok), ok, .022)]
            p['port'] = dict(pos=pos, alt=[(q.x, q.y), (q.x - (sx - q.x) * t, q.y - (sy - q.y) * t)], sea=(round(wrap(sx), 4), round(sy, 4)), path=[tuple(v) for v in pp] + [pos])
    pp = [i for i, p in enumerate(P) if p['port']]
    for i, q in zip(pp, grid.pins(G2, [(*P[i]['port']['pos'], i, 1, P[i]['port']['alt']) for i in pp])):
        P[i]['port']['pos'] = q; P[i]['port']['path'][-1] = P[i]['port']['pos']
    G2['nat'] = np.array([p['nation'] for p in P])
    grid.heal(G2, [(grid.gcell(*q), p['nation']) for p in P for q in [p['center'], *(c['pos'] for c in p['cities'])]])
    grid.connect(G2)
    # ── archi terrestri sulla griglia: passano i fiumi solo ai ponti ──
    gr = np.clip(((90 - grid.NORTH + (np.arange(grid.NH) + .5) / grid.NRES) * RES).astype(int), 0, GH - 1); gc = ((np.arange(grid.NW) + .5) / grid.NRES * RES).astype(int)
    grid.save_nav(G2, slope[gr][:, gc])
    jobs = [(i, j, P[i]['center'], P[j]['center']) for i, j in adj]; ledges = []
    with ProcessPoolExecutor(2, initializer=grid._load) as ex:
        for q, job in zip(ex.map(grid.land_edge, jobs, chunksize=16), jobs):
            if q: ledges.append(q)
            else: adj.pop((job[0], job[1])); print('  senza collegamento terrestre:', P[job[0]]['name'], '–', P[job[1]]['name'])
    print('archi terrestri', len(ledges))
    print('province con porto', sum(1 for p in P if p['port']))

    # ── nodi marini: campionamento a densità variabile ──
    nodes, kind = [], []
    def xyz(p):
        la, lo = np.radians(p[1]), np.radians(p[0]); return np.array([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)])
    chan_nodes = []
    for nm, line in CHANNELS:
        L = [line[0]] + [q for k, q in enumerate(line[1:-1]) if False] + [line[-1]]
        chan_nodes.append((nm, L, line)); nodes += L
    acc = [xyz(q) for q in nodes]
    cellkm = 111.2 / RES
    rng = np.random.default_rng(11)
    rr, cc = np.nonzero(seaok & (dist >= 2))
    la = 90 - (rr + .5) / RES
    keep = (la > -60) & (la < 79)
    keep &= rng.random(len(rr)) < np.cos(np.radians(la)) * .12
    rr, cc = rr[keep], cc[keep]
    dk = dist[rr, cc] * cellkm * .75
    # priorità a punti sotto costa, così gli stretti sono ben campionati
    order = np.argsort(np.round(np.minimum(dk, 900) / 60) + rng.random(len(rr)) * .9)
    radius = np.interp(dk, [0, 40, 150, 500, 1200], [165, 215, 340, 520, 680])
    buckets = defaultdict(list)
    def key(v, s=.08): return tuple((v / s).astype(int))
    for v in acc: buckets[key(v)].append((v, 60 / R))
    for k in order:
        ll = ((cc[k] + .5) / RES - 180, 90 - (rr[k] + .5) / RES); v = xyz(ll); rad = radius[k] / R
        kx = key(v); bad = False
        for a_ in (-1, 0, 1):
            for b_ in (-1, 0, 1):
                for c_ in (-1, 0, 1):
                    for u, ru in buckets.get((kx[0] + a_, kx[1] + b_, kx[2] + c_), ()):
                        if ((u - v) ** 2).sum() < min(rad, max(ru, rad * .7)) ** 2: bad = True; break
                    if bad: break
                if bad: break
            if bad: break
        if bad: continue
        buckets[kx].append((v, rad)); nodes.append((round(ll[0], 3), round(ll[1], 3)))
    print('nodi marini', len(nodes))
    S = len(nodes)
    ports = [i for i, p in enumerate(P) if p['port']]
    V = np.array([xyz(q) for q in nodes])
    hull = ConvexHull(V)
    pairs = {(min(a_, b_), max(a_, b_)) for t in hull.simplices for a_, b_ in ((t[0], t[1]), (t[1], t[2]), (t[0], t[2]))}
    pairs = [q for q in pairs if hav(nodes[q[0]], nodes[q[1]]) < 1500]
    kt = cKDTree(V)
    jobs = [(nodes[a_], nodes[b_], ('s', a_, b_), 1.5) for a_, b_ in pairs]
    for i in ports:
        q = P[i]['port']['sea']
        _, nn = kt.query(xyz(q), 7)
        jobs += [(q, nodes[k], ('p', i, int(k)), 3.0 if n_ < 4 else 1.35) for n_, k in enumerate(nn)]
    sedges = []
    got = defaultdict(list)
    with ProcessPoolExecutor(2, initializer=_init) as ex:
        for k, path in ex.map(sea_path, jobs, chunksize=32):
            if path is None: continue
            if k[0] == 's': sedges.append((int(k[1]), int(k[2]), path))
            else: got[k[1]].append((line_km(path), k[2], path))
    for i in ports:
        for d, k, path in sorted(got[i], key=lambda t: t[0])[:4]: sedges.append((('P', i), k, path))
    for nm, L, line in chan_nodes:
        a_ = nodes.index(L[0]); b_ = nodes.index(L[1]); sedges.append((a_, b_, list(line)))
    # ── connettività marina ──
    def comps():
        par = {}
        def f(x):
            par.setdefault(x, x)
            while par[x] != x: par[x] = par[par[x]]; x = par[x]
            return x
        for a_, b_, _ in sedges: par[f(a_)] = f(b_)
        for i in ports: f(('P', i))
        for k in range(S): f(k)
        g = defaultdict(list)
        for x in list(par): g[f(x)].append(x)
        return sorted(g.values(), key=len, reverse=True)
    posn = lambda x: P[x[1]]['port']['sea'] if isinstance(x, tuple) else nodes[x]
    iscasp = lambda q: oc[cell(*q)]
    for rnd_ in range(12):
        cs = comps()
        big = cs[0]
        rest = [c for c in cs[1:] if not all(iscasp(posn(x)) for x in c)]
        cas = [c for c in cs[1:] if all(iscasp(posn(x)) for x in c)]
        if not rest and len(cas) <= 1: break
        jobs = []
        for grp, base in [(rest, big), (cas[1:], cas[0] if cas else [])]:
            if not base: continue
            bs = [x for x in base if not isinstance(x, tuple)] or base
            bt = cKDTree([xyz(posn(x)) for x in bs])
            for c in grp:
                _, nn = bt.query(np.array([xyz(posn(x)) for x in c]), min(3 + rnd_, len(bs)))
                nn = np.atleast_2d(nn)
                cand = sorted(((hav(posn(c[u]), posn(bs[w])), c[u], bs[w]) for u in range(len(c)) for w in np.ravel(nn[u])), key=lambda t: t[0])[:2 + 2 * rnd_]
                jobs += [(posn(u), posn(w), (u, w), 8 + 4 * rnd_) for _, u, w in cand]
        with ProcessPoolExecutor(2, initializer=_init) as ex:
            add = [(k[0], k[1], path) for k, path in ex.map(sea_path, jobs, chunksize=4) if path]
        sedges += add
        print('  componenti marine', len(cs), 'da collegare', len(rest) + max(0, len(cas) - 1), 'aggiunti', len(add))
    cs = comps(); print('componenti finali', [len(c) for c in cs[:6]], [posn(c[0]) for c in cs[1:6]])
    keepc = set(cs[0]) | {x for c in cs[1:] if all(iscasp(posn(x)) for x in c) and len(c) > 3 for x in c}
    # archi doppi e nodi isolati
    seen, se2 = set(), []
    for a_, b_, path in sedges:
        k = tuple(sorted((str(a_), str(b_))))
        if a_ == b_ or k in seen or a_ not in keepc: continue
        seen.add(k); se2.append((a_, b_, path))
    for i in ports:
        if ('P', i) not in keepc: P[i]['port'] = None
    pickle.dump(dict(provs=P, cinfo=D['cinfo'], places=places, adj=adj, ledges=ledges, seanodes=nodes, sedges=se2, keep=keepc, grid=G2), open(WORK / 'nav.pkl', 'wb'))
    print('archi marini', len(se2))


def wrap(x): return ((x + 180) % 360) - 180


if __name__ == '__main__':
    build()
