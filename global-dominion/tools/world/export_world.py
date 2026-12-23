"""Produce world.json (contratto WorldData di packages/shared/src/world.ts)."""
import pickle, colorsys
from collections import defaultdict, Counter
import numpy as np
import shapely
from shapely.geometry import Point, MultiPolygon
from shapely.ops import polylabel
from common import *
from config import *
from glyphs import san
from nav import TERR, terrain_grid, cell
from cities import fallback_area
import grid


def pid(n): return ID3.get(n, n)


def label_point(g):
    b = max(g.geoms, key=lambda p: p.area)
    s = shapely.transform(b, lambda c: c * [math.cos(math.radians(b.centroid.y)), 1])
    try: q = polylabel(s.simplify(.02) if s.area > .1 else s, max(.01, math.sqrt(s.area) / 40))
    except Exception: q = s.representative_point()
    return q.x / math.cos(math.radians(b.centroid.y)), q.y


def bbox(g):
    x0, y0, x1, y1 = g.bounds
    if x1 - x0 > 180:  # antimeridiano: longitudini continue oltre 180
        w = [b.bounds for b in g.geoms]
        x0 = min(b[0] for b in w if b[0] > 0); x1 = max(b[2] for b in w if b[0] <= 0) + 360
    return [round(v, 3) for v in (x0, y0, x1, y1)]


def colors(nats, neigh, sizes):
    """Colori smorzati, con massima distanza percettiva dai vicini."""
    def lab(h):
        r, g, b = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        f = lambda c: c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4
        r, g, b = f(r), f(g), f(b)
        x, y, z = .4124 * r + .3576 * g + .1805 * b, .2126 * r + .7152 * g + .0722 * b, .0193 * r + .1192 * g + .9505 * b
        q = lambda t: t ** (1 / 3) if t > .008856 else 7.787 * t + 16 / 116
        x, y, z = q(x / .9505), q(y), q(z / 1.089)
        return np.array([(116 * y - 16) * .8, 500 * (x - y), 200 * (y - z)])
    pal = []
    for i in range(30):
        for l, s in ((.42, .36), (.52, .42), (.60, .38)):
            r, g, b = colorsys.hls_to_rgb(i / 30, l, s); pal.append('#%02x%02x%02x' % tuple(int(v * 255) for v in (r, g, b)))
    pl = np.array([lab(c) for c in pal]); out = {}
    for n in nats:
        if n in COLORS: out[n] = COLORS[n]
    use = Counter()
    for n in sorted(nats, key=lambda n: -sizes[n]):
        if n in out: continue
        d = np.full(len(pal), 60.0)
        for m, wt in neigh[n].items():
            if m in out: d = np.minimum(d, np.linalg.norm(pl - lab(out[m]), axis=1) / wt)
        d -= np.array([use[c] for c in pal]) * 6
        d -= np.array([4 if 0.72 < i // 3 / 30 < .95 else 0 for i in range(len(pal))])  # viola e magenta con parsimonia
        k = pal[int(d.argmax())]; use[k] += 1; out[n] = k
    return out


def build():
    D = pickle.load(open(WORK / 'nav.pkl', 'rb'))
    P, C = D['provs'], D['cinfo']
    prov = np.load(WORK / 'nav_prov.npy', mmap_mode='r'); terr = terrain_grid(); elev = np.load(WORK / 'elev.npy', mmap_mode='r')
    N = len(P)
    flat = np.asarray(prov).ravel(); m = flat >= 0
    hist = np.bincount(flat[m] * 9 + terr.ravel()[m], minlength=N * 9).reshape(N, 9).astype(float)
    airports = [(f['geometry']['coordinates'], f['properties']['scalerank'], f['properties']['type']) for f in load_ne('ne_10m_airports')]
    atree = shapely.STRtree([Point(a[0]) for a in airports])
    nats = sorted({p['nation'] for p in P}, key=pid)
    byn = defaultdict(list)
    for i, p in enumerate(P): byn[p['nation']].append(i)

    # ── attributi ──
    for i, p in enumerate(P):
        h = hist[i]; t = h.sum() or 1; h = h / t
        if len(byn[p['nation']]) == 1: p['name'] = NAMES_IT.get(p['nation']) or C[p['nation']]['NAME_IT']
        mo, hi = h[3], h[2]
        base = max((0, 1, 4, 5, 6), key=lambda k: h[k])
        if hist[i].sum() == 0: base = 0
        c = p['geom'].centroid
        if base == 4 and c.y > 36 and -12 < c.x < 30: base = 0  # mediterraneo asciutto, non deserto
        p['terrain'] = 3 if mo > .42 else 2 if mo + hi > .5 else base
        if p['area'] < 3500 and sum(v['pop'] for v in p['cities']) > 900_000: p['terrain'] = 7
        p['strategic'] = None
    for x, y, rkm, nm in [(q[1], q[2], 0, q[0]) for q in STRATEGIC]:
        j = min(range(N), key=lambda i: P[i]['geom'].distance(Point(x, y)))
        if P[j]['geom'].distance(Point(x, y)) < 1.2 and not P[j]['strategic']: P[j]['strategic'] = nm
    for (sx, sy) in [(31, 7.5), (24, -19), (90, 22.5), (105.7, 9.7), (-57.5, -18), (25, 52), (-81, 26)]:  # zone umide
        for i, p in enumerate(P):
            if p['terrain'] in (0, 1, 5) and p['area'] < 160000 and p['geom'].contains(Point(sx, sy)): p['terrain'] = 8

    tier = {}
    for n in nats:
        g, pop = C[n]['GDP_MD'], C[n]['POP_EST']
        tier[n] = 1 if n in TIER1 else 2 if n in TIER2 else 3 if g > 150_000 or pop > 38e6 else 4 if (len(byn[n]) >= 3 or g > 25_000) else 5
    for n in nats:
        ids = sorted(byn[n], key=lambda i: -P[i]['citypop'])
        c = next((i for i in ids if P[i]['iscap']), ids[0])
        for k, i in enumerate(ids):
            p = P[i]
            p['cap'] = i == c
            for v in p['cities']:
                v['cap'] = i == c and v['main']; q = v['pop']
                v['tier'] = 3 if q >= 3e6 else 2 if q >= 9e5 else 1
                if v['cap']: v['tier'] = max(v['tier'], 3 if tier[n] <= 2 else 2 if tier[n] == 3 else 1)
                v['vp'] = [0, 1, 3, 6][v['tier']] + ([0, 12, 8, 5, 3, 1][tier[n]] if v['cap'] else 0)
            p['cap'] = i == c; p['tier'] = p['cities'][0]['tier'] if p['cities'] else 0
        byn[n] = [c] + [i for i in byn[n] if i != c]

    # ── risorse ──
    def near(lst, p):
        return max((w * max(0, 1 - hav((x, y), p['lab']) / (r + math.sqrt(p['area']) * .45)) ** .6 for x, y, r, w in lst), default=0)
    for i, p in enumerate(P):
        p['lab'] = label_point(p['geom'])
        h = hist[i] / (hist[i].sum() or 1); n = p['nation']; gpc = C[n]['GDP_MD'] * 1e6 / max(1, C[n]['POP_EST'])
        fert = h[0] * 1.35 + h[1] * .85 + h[2] * .7 + h[5] * .7 + h[8] - h[4] * .5 - h[6] * .6 - h[3] * .4
        s = {'oil': near(OIL, p) * 1.05, 'rareEarths': near(RARE, p) * 1.25, 'materials': near(MATERIALS, p) * .95 + .25 * h[3] + .2 * h[2] + .12,
             'food': fert * .98 + .06 + (.25 if abs(p['lab'][1]) < 56 else -.2),
             'electronics': (min(1.6, .35 + gpc / 38000) if n in TECH_NATIONS else 0) * [.3, .62, 1.05, 1.6][p['tier']],
             'money': (.5 + gpc / 45000 if p['tier'] == 3 else 0) + (1.2 if p['cities'] and p['city'] in ('Londra', 'New York', 'Zurigo', 'Singapore', 'Francoforte', 'Dubai', 'Lussemburgo', 'Panama', 'Shanghai', 'Milano', 'Hong Kong', 'Ginevra', 'Tokyo') else 0)}
        p['rs'] = s; p['resource'] = max(s, key=s.get)
    for n in nats:  # le nazioni medie non restano senza cibo o materie prime
        ids = byn[n]
        for r in ('food', 'materials'):
            if len(ids) >= 5 and not any(P[i]['resource'] == r for i in ids):
                k = max((i for i in ids if not P[i]['cap']), key=lambda i: P[i]['rs'][r] - P[i]['rs'][P[i]['resource']]); P[k]['resource'] = r
    print('risorse', Counter(p['resource'] for p in P)); print('terreni', Counter(TERR[p['terrain']] for p in P)); print('città', Counter(p['tier'] for p in P))

    # ── id e ordine ──
    order = [i for n in nats for i in byn[n]]
    idx = {i: k for k, i in enumerate(order)}
    for n in nats:
        for k, i in enumerate(byn[n]): P[i]['id'] = f'{pid(n)}-{k + 1:02d}'
    # ── grafo ──
    nodes, edges = [], []
    def node(pos, kind, prov=None):
        d = dict(id=len(nodes), pos=[round(float(pos[0]), 3), round(float(pos[1]), 3)], kind=kind)
        if prov is not None: d['provinceId'] = prov
        nodes.append(d); return d['id']
    for i in order: P[i]['ln'] = node(P[i]['center'], 'land', P[i]['id'])
    for i in order: P[i]['pn'] = node(P[i]['port']['pos'], 'port', P[i]['id']) if P[i]['port'] else None
    def fix(path):  # nessun salto oltre 180°, coordinate a 3 decimali
        o = []
        for x, y in path:
            q = [round(float(((x + 180) % 360) - 180), 3), round(float(y), 3)]
            if not o or q != o[-1]: o.append(q)
        return o if len(o) > 1 else [o[0], o[0]]
    road = None
    def edge(a, b, mode, path, t=0, rd=0):
        g = fix(path); g[0], g[-1] = nodes[a]['pos'], nodes[b]['pos']
        edges.append(dict(id=len(edges), a=a, b=b, mode=mode, km=round(max(.5, line_km(g)), 1), terrain=TERR[t], road=rd, geom=g))
    adj = defaultdict(set)
    for i, j, path, c, t, rd in D['ledges']:
        edge(P[i]['ln'], P[j]['ln'], 'land', path, t, rd)
        adj[i].add(j); adj[j].add(i)
    for i in order:
        if P[i]['port']: edge(P[i]['ln'], P[i]['pn'], 'port', P[i]['port']['path'], P[i]['terrain'], 1)
    used = {}
    def sn(x):
        if isinstance(x, tuple): return P[x[1]]['pn']
        if x not in used: used[x] = node(D['seanodes'][x], 'sea')
        return used[x]
    for a, b, path in D['sedges']:
        if isinstance(a, tuple) and P[a[1]]['pn'] is None: continue
        if isinstance(a, tuple): path = [P[a[1]]['port']['pos']] + list(path)
        edge(sn(a), sn(b), 'sea', path)

    provinces, cities_, urbans = [], [], []
    near_sea = np.load(WORK / 'nav_seaok.npy', mmap_mode='r')
    def coastal(q): r, c = cell(*q); return bool(np.asarray(near_sea[max(0, r - 3):r + 4, max(0, c - 4):c + 5]).any())
    for i in order:
        p = P[i]; n = p['nation']
        # nome coerente con la città principale quando la provincia porta il nome di un centro minore
        if any(q['name'] == p['name'] and q['pop'] < p['citypop'] * .6 for q in p['places']) and p['city'] not in [P[k]['name'] for k in byn[n]] and len(byn[n]) > 1: p['name'] = p['city']
        a = p['geom'].contains(Point(p['lab']))
        cs = []
        for k, v in enumerate(p['cities']):
            q = dict(id=f"{p['id']}-c{k + 1}", index=len(cities_), provinceId=p['id'], name=san(v['name']), pos=list(v['pos']), population=int(v['pop']) or 1000, tier=v['tier'], isCapital=v['cap'], isMain=v['main'],
                     coastal=coastal(v['pos']), areaKm2=round(v['urban'][1]) if v['urban'] else fallback_area(v['pop']), victoryPoints=v['vp'])
            cities_.append(q); cs.append(q['id']); urbans.append(v['urban'][0] if v['urban'] else None)
        d = dict(id=p['id'], index=idx[i], nationId=pid(n), name=san(p['name']), cityIds=cs, cityName=san(p['city']), center=nodes[p['ln']]['pos'], label=rnd(p['lab']), bbox=bbox(p['geom']), area=round(p['area']), population=max(int(round(p['pop'], -3)), 1000, round(sum(v['pop'] for v in p['cities']) * 1.02)),
                 terrain=TERR[p['terrain']], isCapital=p['cap'], isCity=bool(cs), cityTier=p['tier'], coastal=bool(p['port']), resource=p['resource'],
                 victoryPoints=1 + sum(v['vp'] for v in p['cities']) + (4 if p['strategic'] else 0), adjacent=sorted(P[j]['id'] for j in adj[i]), landNode=p['ln'],
                 hasAirport=len(atree.query(p['geom'], 'contains')) > 0)
        if p['pn'] is not None: d['portNode'] = p['pn']
        if p['strategic']: d['strategic'] = p['strategic']
        provinces.append(d)

    # ── nazioni ──
    neigh = defaultdict(dict)
    for i in order:
        for j in adj[i]:
            a, b = P[i]['nation'], P[j]['nation']
            if a != b: neigh[a][b] = 1.0
    for a in nats:
        for b in list(neigh[a]):
            for c in neigh[b]:
                if c != a and c not in neigh[a] : neigh[a][c] = 2.2
    caps = {n: P[byn[n][0]]['center'] for n in nats}
    for a in nats:
        for b in nats:
            if a != b and b not in neigh[a] and hav(caps[a], caps[b]) < 900: neigh[a][b] = 1.4
    sizes = {n: sum(P[i]['area'] for i in byn[n]) for n in nats}
    col = colors(nats, neigh, sizes)
    cont = {'Europe': 'europe', 'Asia': 'asia', 'Africa': 'africa', 'North America': 'north_america', 'South America': 'south_america', 'Oceania': 'oceania', 'Seven seas (open ocean)': 'africa'}
    nations = []
    for n in nats:
        c = C[n]; ids = byn[n]
        cap = P[ids[0]]
        # corpo principale: province entro un raggio proporzionato dal baricentro
        w = np.array([P[i]['area'] for i in ids]); L = np.array([P[i]['lab'] for i in ids])
        big = max(ids, key=lambda i: P[i]['area'] if P[i]['name'] not in KEEP else 0)
        near_ = [i for i in ids if hav(P[i]['lab'], cap['center']) < 1.5 * math.sqrt(w.sum()) + 250] or ids
        geo = shapely.union_all([P[i]['geom'].simplify(.02) for i in near_])
        geo = MultiPolygon([q for q in (geo.geoms if hasattr(geo, 'geoms') else [geo]) if q.geom_type == 'Polygon'])
        ctr = label_point(geo); bb = bbox(geo)
        if n == 'RUS': ctr, bb = (92, 62), [19.6, 41.2, 190, 78]
        if n == 'USA': ctr, bb = (-98.5, 39.5), [-125, 24.4, -66.9, 49.4]
        nations.append(dict(id=pid(n), iso2=ISO2.get(n) or c['ISO_A2_EH'].lower(), name=NAMES_IT.get(n) or c['NAME_IT'], nameEn=c['NAME_EN'], color=col[n], continent=CONTINENT.get(n) or cont[c['CONTINENT']], tier=tier[n],
                            population=int(c['POP_EST']), gdp=int(max(0, c['GDP_MD'])), capitalProvinceId=cap['id'], provinceIds=[P[i]['id'] for i in ids], center=rnd(ctr), bbox=bb))
    OUT.mkdir(parents=True, exist_ok=True)
    w = dict(version=2, nations=nations, provinces=provinces, cities=cities_, nav=dict(nodes=nodes, edges=edges))
    s = json.dumps(w, ensure_ascii=False, separators=(',', ':'))
    (OUT / 'world.json').write_text(s, encoding='utf-8')
    pickle.dump(dict(geoms=[P[i]['geom'] for i in order], places=[P[i]['places'] for i in order], cities=[P[i]['city'] for i in order], urbans=urbans, order=order), open(WORK / 'final.pkl', 'wb'))
    # maschera terra/mare a 1/10° per i test
    f = 3
    lm = (np.asarray(np.load(WORK / 'land.npy', mmap_mode='r')) > 0) | (np.asarray(prov) >= 0)
    so = np.load(WORK / 'nav_seaok.npy', mmap_mode='r'); ch = np.asarray(so) & lm; lm = lm.reshape(GH // f, f, GW // f, f)
    ch = ch.reshape(GH // f, f, GW // f, f).any((1, 3)); al, an = lm.all((1, 3)), lm.any((1, 3))
    from scipy import ndimage as ndi
    a2, n2 = ndi.binary_erosion(al, np.ones((3, 3))), ndi.binary_dilation(an, np.ones((3, 3)))
    ch = ndi.binary_dilation(ch, np.ones((3, 3)))
    rows = []
    for r in range(GH // f):
        v = np.where(ch[r], 'c', np.where(a2[r], 'L', np.where(n2[r], 'c', 'S')))
        k = np.flatnonzero(np.r_[True, v[1:] != v[:-1]]); L_ = np.diff(np.r_[k, len(v)])
        rows.append(''.join(f'{n_}{v[q]}' for q, n_ in zip(k, L_)))
    (ROOT / 'tools/world/test/landmask.json').write_text(json.dumps(dict(res=RES // f, rows=rows), separators=(',', ':')))
    grid.write(D['grid'], idx)
    print(f'città {len(cities_)}, province rurali {sum(not p["cityIds"] for p in provinces)}, punti vittoria {sum(p["victoryPoints"] for p in provinces)}')
    print(f'nazioni {len(nations)}  province {len(provinces)}  nodi {len(nodes)}  archi {Counter(e["mode"] for e in edges)}  {len(s.encode()) / 1e6:.2f} MB')
    print('nazioni per rango', Counter(x['tier'] for x in nations))


if __name__ == '__main__':
    build()
