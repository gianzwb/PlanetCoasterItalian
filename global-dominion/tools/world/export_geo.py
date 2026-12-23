"""Geometrie per il rendering: topologia delle province (due livelli), fiumi, laghi, strade, città minori, etichette."""
import gzip, pickle, re, unicodedata
from collections import defaultdict
import numpy as np
import shapely
from PIL import Image
from shapely.geometry import shape, Point, LineString, MultiPolygon, mapping, box
from shapely.ops import linemerge, unary_union
from shapely.strtree import STRtree
from common import *
from config import *
from glyphs import san
from provinces import polys

GEO = OUT / 'geo'
WORLD = None


def write(name, obj):
    GEO.mkdir(parents=True, exist_ok=True)
    s = json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode()
    (GEO / name).write_bytes(s)
    print(f'  {name}: {len(s) / 1e6:.2f} MB, gzip {len(gzip.compress(s, 6)) / 1e6:.2f} MB')


def fc(feats): return {'type': 'FeatureCollection', 'features': feats}


def compact(name, feats, q=1000):
    """GeoJSON compatto (unpack in geometry.ts): {q, k: [chiavi], f: [[tipo, id|0, [valori], coordinate]]}, coordinate intere a delta. Pesa meno della metà."""
    keys = sorted({k for f in feats for k in f['properties']}); T = ['Point', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon']
    def flat(l, ring):
        c = np.round(np.asarray(l, float)[:, :2] * q).astype(int)
        if ring: c = c[:-1]
        c = c[np.r_[True, np.any(np.diff(c, axis=0) != 0, axis=1)]] if len(c) > 1 else c
        return [*c[0].tolist(), *np.diff(c, axis=0).ravel().tolist()] if len(c) >= (3 if ring else 2) else None
    ok = lambda l: [x for x in l if x]
    out = []
    for f in feats:
        g = f['geometry']; t = T.index(g['type']); c = g['coordinates']
        if not c: continue
        c = [round(v * q) for v in c[:2]] if t == 0 else flat(c, False) if t == 1 else ok([flat(l, False) for l in c]) if t == 2 else ok([flat(l, True) for l in c]) if t == 3 else ok([ok([flat(l, True) for l in p]) for p in c])
        if not c: continue
        v = [f['properties'].get(k) for k in keys]
        while v and v[-1] is None: v.pop()
        out.append([t, f['id'] + 1 if 'id' in f else 0, v, c])
    write(name + '.json', {'q': q, 'k': keys, 'f': out}); (GEO / f'{name}.geojson').unlink(missing_ok=True)


def rc(c, n=3):
    if not len(c): return []
    if isinstance(c[0], (int, float)): return [round(c[0], n), round(c[1], n)]
    o = [q for q in (rc(q, n) for q in c) if q]
    return [q for i, q in enumerate(o) if i == 0 or q != o[i - 1] or len(o) < 3] if o and isinstance(o[0][0], float | int) else o


def feat(g, n=3, **p):
    m = mapping(g); return {'type': 'Feature', 'properties': p, 'geometry': {'type': m['type'], 'coordinates': rc(m['coordinates'], n)}}


def loops(c):
    """Spezza un anello di vertici interi dove ripassa per lo stesso punto: niente strozzature né spine di area nulla."""
    out, st, at = [], [], {}
    for v in c:
        if v in at:
            k = at[v]; l = st[k:]
            for u in l[1:]: del at[u]
            del st[k + 1:]
            if len(l) >= 3: out.append(l)
        else: at[v] = len(st); st.append(v)
    if len(st) >= 3: out.append(st)
    ar = [sum(l[t - 1][0] * l[t][1] - l[t][0] * l[t - 1][1] for t in range(len(l))) for l in out]
    return [l for l, x in zip(out, ar) if x > 0], [l for l, x in zip(out, ar) if x < 0]


def quantized(cov, tol, q):
    """Poligoni validi in coordinate intere: [(provincia, [esterno, fori…])]. La quantizzazione può incrociare due tratti vicinissimi: si toglie il vertice colpevole a tutte le province che lo usano, così gli archi restano condivisi."""
    raw = []
    for i, g in enumerate(cov):
        ps = polys(g); mx = max(p.area for p in ps)
        for p in ps:
            if p.area < tol * tol * 1.5 and p.area < mx: continue  # isolotti invisibili a questa scala
            rs = []
            for j, r in enumerate([p.exterior, *p.interiors]):
                co = np.asarray(r.coords)[:-1]  # interno sempre a sinistra: esterni antiorari, fori orari
                if shapely.is_ccw(r) != (j == 0): co = co[::-1]
                rs.append([tuple(v) for v in np.round(co * q).astype(int).tolist()])
            raw.append((i, rs))
    gone = set()
    for turn in range(40):
        out, bad = [], set()
        for i, rs in raw:
            pos, neg = [], []
            for r in rs:
                r = [v for v in r if v not in gone]; r = [v for t, v in enumerate(r) if v != r[t - 1]]
                x, y = loops(r); pos += x; neg += y
            ps = [[l] for l in pos]
            for h in neg:
                k = 0
                if len(ps) > 1:
                    m = shapely.Polygon(h).representative_point(); k = next((t for t, l in enumerate(pos) if shapely.Polygon(l).contains(m)), 0)
                if ps: ps[k].append(h)
            for l in ps:
                g = shapely.Polygon(l[0], l[1:])
                if not g.is_valid:
                    w = re.search(r'\[(\S+) (\S+)\]', shapely.is_valid_reason(g)); x, y = float(w[1]), float(w[2])
                    bad.add(min((v for r in l for v in r), key=lambda v: (v[0] - x) ** 2 + (v[1] - y) ** 2))
                out.append((i, l))
        if not bad: break
        gone |= bad
    print('   vertici tolti per incroci', len(gone), 'giri', turn + 1)
    return out


def topology(name, geoms, tol, q, free=()):
    """Archi condivisi quantizzati a 1/q di grado, con le province a sinistra e a destra (-1 = mare o terra neutrale)."""
    rings = [(i, k, j, r) for k, (i, l) in enumerate(quantized(shapely.coverage_simplify(geoms, tol), tol, q)) for j, r in enumerate(l)]  # (provincia, poligono, anello)
    nb = defaultdict(set)
    for _, _, _, c in rings:
        n = len(c)
        for t in range(n): nb[c[t]].add(frozenset((c[t - 1], c[(t + 1) % n])))
    junc = {v for v, s in nb.items() if len(s) > 1}
    arcs, sides, ids = [], [], {}
    provs = [[] for _ in geoms]; polyidx = {}
    for i, k, j, c in rings:
        n = len(c); cuts = [t for t in range(n) if c[t] in junc]
        if not cuts:
            t = min(range(n), key=lambda t: c[t]); cuts = [t]
        ref = []
        for a, b in zip(cuts, cuts[1:] + [cuts[0] + n]):
            seg = [c[t % n] for t in range(a, b + 1)]
            key = tuple(seg); rev = key[::-1]
            if rev in ids: x = ids[rev]; sides[x][1] = i; ref.append(~x)
            elif key in ids: x = ids[key]; sides[x][1] = i; ref.append(x)
            else: ids[key] = len(arcs); ref.append(len(arcs)); arcs.append(seg); sides.append([i, -1])
        if j == 0 or (i, k) not in polyidx: polyidx[(i, k)] = len(provs[i]); provs[i].append([])
        provs[i][polyidx[(i, k)]].append(ref)
    flat = []
    for s in arcs:
        o = [s[0][0], s[0][1]]
        for t in range(1, len(s)): o += [s[t][0] - s[t - 1][0], s[t][1] - s[t - 1][1]]
        flat.append(o)
    # tratti di confine che corrono su un fiume maggiore: [arco, primo vertice, ultimo vertice, …]; la mappa vi mostra il fiume al posto della linea
    riv = shapely.STRtree([LineString(l.coords[k:k + 9]) for f in load_ne('ne_10m_rivers_lake_centerlines') if f['geometry'] and river_rank(f['properties']) <= RIVER_BARRIER for l in shapely.get_parts(shape(f['geometry'])) for k in range(0, len(l.coords) - 1, 8)])
    on = []
    for x, (s, (l, r)) in enumerate(zip(arcs, sides)):
        if r < 0: continue
        c = np.array(s) / q; near = np.zeros(len(c), bool); near[riv.query(shapely.points(c), 'dwithin', .022)[0]] = True; k = 0
        while k < len(c):
            e = k
            while e + 1 < len(c) and near[k] and near[e + 1]: e += 1
            if e - k >= 2 and np.abs(np.diff(c[k:e + 1], axis=0)).sum() > .12: on += [x, k, e]
            k = e + 1
    fr = []  # terre senza provincia: solo per la modalità strategica
    for p in free:
        c = np.round(np.asarray(p.simplify(tol).exterior.coords)[:-1] * q).astype(int); c = c[np.any(c != np.roll(c, 1, 0), 1)]
        if len(c) >= 3: fr.append([*c[0].tolist(), *np.diff(c, axis=0).ravel().tolist()])
    write(name, {'q': q, 'provinces': provs, 'arcs': flat, 'sides': sides, 'rivers': on, 'free': fr})
    print('   tratti su fiume', len(on) // 3, 'archi', len(arcs), 'vertici', sum(len(a) for a in arcs))


def spine(g, nchar, tight=.8):
    """Curva dolce lungo l'asse principale di un'area, per disporvi un nome. Restituisce punti e lunghezza utile in gradi."""
    b = max(getattr(g, 'geoms', [g]), key=lambda p: p.area)
    k = math.cos(math.radians(b.centroid.y))
    s = shapely.transform(b, lambda c: np.column_stack([c[:, 0] * k, c[:, 1]]))
    x0, y0, x1, y1 = s.bounds; st = max(x1 - x0, y1 - y0) / 60 or .01
    X, Y = np.meshgrid(np.arange(x0 + st / 2, x1, st), np.arange(y0 + st / 2, y1, st)); m = shapely.contains_xy(s, X, Y)
    P = np.column_stack([X[m], Y[m]])
    if len(P) < 12: c = b.representative_point(); return None, (c.x, c.y), 0
    c = P.mean(0); u, w, vt = np.linalg.svd(P - c, full_matrices=False); ax = vt[0] * (1 if vt[0][0] >= 0 else -1)
    ratio = w[0] / max(w[1], 1e-9)
    ang = math.atan2(ax[1], ax[0]) * min(1, max(0, (ratio - 1.12) / .8)); ang = max(-1.15, min(1.15, ang))
    ax = np.array([math.cos(ang), math.sin(ang)]); nx = np.array([-ax[1], ax[0]])
    t, v = (P - c) @ ax, (P - c) @ nx
    lo, hi = np.percentile(t, 4), np.percentile(t, 96)
    co = np.polyfit(t, v, 2) if ratio > 1.3 else np.array([0, 0, np.median(v[np.abs(t - np.median(t)) < st * 8])])
    co[0] = np.clip(co[0], -.5 / (hi - lo), .5 / (hi - lo))
    mid, L = (lo + hi) / 2, (hi - lo) * tight
    # spessore disponibile lungo la curva
    dv = np.abs(v - np.polyval(co, t)); th = 2 * np.percentile(dv[np.abs(t - mid) < L / 2], 70) if (np.abs(t - mid) < L / 2).any() else st
    T = np.linspace(mid - L * .9, mid + L * .9, 13)  # più lunga del testo: MapLibre scarta i nomi che non entrano
    pts = [(c + ax * a + nx * np.polyval(co, a)) for a in T]
    return [(float(p[0] / k), float(p[1])) for p in pts], None, min(L, th * nchar * .75)


# Nomi geografici che Natural Earth dà solo in inglese.
GEO_IT = {
    'Long Island Sound': 'Stretto di Long Island', 'Visayan Sea': 'Mare di Visayan', 'Samar Sea': 'Mare di Samar', 'Salish Sea': 'Mare dei Salish', 'Prince ALbert Sound': 'Stretto del Principe Alberto',
    'Queen Charlotte Sound': 'Stretto della Regina Carlotta', 'Goldsmith Channel': 'Canale Goldsmith', 'Robeson Channel': 'Canale di Robeson', 'Horn Plateau': 'Altopiano di Horn', 'Front Range': 'Catena Frontale',
    'Guinea Highlands': 'Altopiano della Guinea', 'Blue Mountains': 'Monti Azzurri', 'Black Hills': 'Colline Nere', 'Hasa Plain': "Pianura di al-Hasa", 'Naga Hills': 'Colline Naga', 'Chin Hills': 'Colline Chin',
    'Plateau Fraser': 'Altopiano Fraser', 'Crystal Mountains': 'Monti di Cristallo', 'Central Highlands': 'Altopiani centrali', 'Plateau Brasiliano': 'Altopiano del Brasile', 'Nullarbor Plain': 'Pianura di Nullarbor',
    "North Slope dell'Alaska": "Versante nord dell'Alaska", 'Channel Islands': 'Isole del Canale', 'Blue Mountain Peak': 'Picco delle Montagne Blu', 'Paropamisus Range': 'Paropamiso', 'Salmon River Mountains': 'Monti del Salmon River',
    'Long Island': 'Long Island',
}
GEO_RULES = [(r'(.+) Sound$', r'Stretto di \1'), (r'(.+) Bay$', r'Baia di \1'), (r'(.+) Basin$', r'Bacino di \1'), (r'(.+) Mountains$', r'Monti \1'), (r'(.+) Mountain$', r'Monte \1'), (r'(.+) Range$', r'Monti \1'), (r'(.+) Islands$', r'Isole \1'), (r'(.+) Island$', r'Isola \1')]
def geo_it(name):
    if name in GEO_IT: return GEO_IT[name]
    for a, b in GEO_RULES:
        if re.match(a, name): return re.sub(a, b, name)
    return name
def sent(s):
    s = san((s or '').strip()); return geo_it(s[:1].upper() + s[1:])


def build():
    global WORLD
    WORLD = json.load(open(OUT / 'world.json')); F = pickle.load(open(WORK / 'final.pkl', 'rb')); G = F['geoms']; W = WORLD
    lakes = [(shape(f['geometry']), f['properties']) for f in load_ne('ne_10m_lakes') if f['geometry']]
    # i grandi laghi restano fuori dalla tinta politica
    big = unary_union([g for g, p in lakes if (p['scalerank'] or 0) <= 1 and g.area > .35])
    from provinces import drawn_land
    owned = STRtree([q for g in G for q in polys(g)]); land = polys(drawn_land())
    free = [q for q in land if q.area > 2e-3 and q.bounds[1] > -60 and not len(owned.query(q, 'intersects'))]
    print('topologia; terre senza provincia', len(free)); topology('topology.json', G, .022, 500, free); topology('topology-hi.json', G, .0035, 2000, free)

    # ── laghi e fiumi ──
    compact('lakes', ([feat(g.simplify(.004), r=int(p['scalerank'] or 0)) for g, p in lakes if g.area > 2e-3]))
    riv = [(shape(f['geometry']), f['properties']) for f in load_ne('ne_10m_rivers_lake_centerlines') if f['geometry']]
    lo, hi = [], []
    for g, p in [(g, p) for g, p in riv if not g.is_empty]:
        r = river_rank(p); nm = RIVER_IT.get(p.get('name_en')) or RIVER_IT.get(p.get('name')) or sent(p.get('name') or ''); nm = '' if '?' in nm else ' '.join(nm.split())
        (lo if r <= RIVER_BARRIER else hi).append(feat(g.simplify(.004 if r <= RIVER_BARRIER else .006), r=r, name=nm))
    compact('rivers', (lo)); compact('rivers-hi', (hi))

    # ── copertura del suolo per le trame ravvicinate ──
    import rasterio.features
    from rasterio.transform import from_origin
    from scipy import ndimage as ndi
    t = np.load(WORK / 'terrain.npy'); f = 3
    ok = (np.load(WORK / 'land.npy') > 0) & (np.load(WORK / 'lake.npy') == 0)
    lab = {0: 'field', 1: 'forest', 2: 'forest', 3: 'rock', 4: 'desert', 5: 'jungle', 6: 'tundra'}
    ne = np.load(WORK / 'ne2.npy').astype(np.int16); gr = ne[1] - ne[0]
    t = np.where((t == 2) & (gr < 12), np.where(gr < -6, 4, 0), t)  # colline: secondo la vegetazione
    H, Wd = GH // f, GW // f
    dens = {k: ndi.gaussian_filter(((t == k) & ok).reshape(H, f, Wd, f).mean((1, 3)).astype(np.float32), 1.6) for k in (0, 1, 2, 3, 4, 5, 6)}
    # tre canali (campi, alberi, sabbia) in un'immagine piccola: il resto è roccia. La costa resta alle tessere.
    ch = [dens[0], dens[1] + dens[2] + dens[5], dens[4]]
    tot = sum(dens.values()) + 1e-3
    im = np.stack([ndi.zoom(np.where(tot > .02, c / tot, 0), .5, order=1) for c in ch], -1)
    im = np.stack([ndi.grey_dilation(im[..., i], (5, 5)) for i in range(3)], -1)
    Image.fromarray((np.clip(im, 0, 1) * 255).astype(np.uint8)).save(GEO / 'cover.webp', quality=82, method=6)
    print('  cover.webp', im.shape, (GEO / 'cover.webp').stat().st_size)

    # ── strade secondarie: solo quelle lontane dagli assi del grafo (già disegnati dal client) ──
    nav = [LineString(e['geom']) for e in W['nav']['edges'] if e['mode'] == 'land' and max(abs(a[0] - b[0]) for a, b in zip(e['geom'], e['geom'][1:])) < 180]
    nt = STRtree(nav); cls = {'Major Highway': 0, 'Beltway': 0, 'Secondary Highway': 1, 'Bypass': 1}
    grp = defaultdict(list)
    for f in load_ne('ne_10m_roads'):
        c = cls.get(f['properties']['type'])
        if c is None or not f['geometry']: continue
        g = shape(f['geometry']); near = nt.query(g, 'dwithin', .045)
        if len(near): g = g.difference(shapely.union_all([shapely.buffer(nav[k].intersection(box(*g.buffer(.2).bounds)), .042, quad_segs=2) for k in near]))
        for q in getattr(g, 'geoms', [g]):
            if q.length > .12: grp[c, int(q.centroid.x // 12), int(q.centroid.y // 12)].append(q)
    rd = []
    for (c, _, _), l in grp.items():
        m = linemerge(l)
        for q in getattr(m, 'geoms', [m]):
            if q.length > .16: rd.append(feat(q.simplify(.008), c=c))
    compact('roads', (rd))
    rl = defaultdict(list)
    for f in load_ne('ne_10m_railroads'):
        if f['geometry'] and (f['properties']['scalerank'] or 9) <= 6:
            for q in getattr(shape(f['geometry']), 'geoms', [shape(f['geometry'])]): rl[int(q.centroid.x // 12), int(q.centroid.y // 12)].append(q)
    compact('rails', ([feat(q.simplify(.012)) for l in rl.values() for q in getattr(linemerge(l), 'geoms', [linemerge(l)]) if q.length > .35]))

    # ── aree urbane ──
    # l'area della città (id = indice in world.cities) porta c = livello; un agglomerato con più città appartiene alla maggiore
    of = {}
    for c, u in sorted(zip(W['cities'], F['urbans']), key=lambda t: t[0]['population']):
        if u is not None: of[int(u)] = c
    uf = []
    for n, f in enumerate(load_ne('ne_10m_urban_areas')):
        c = of.get(n)
        if not f['geometry'] or not c and f['properties']['area_sqkm'] <= 9: continue
        q = feat(shape(f['geometry']).simplify(.004), a=round(f['properties']['area_sqkm'])); uf.append(q)
        if c: q['id'] = c['index']; q['properties']['c'] = c['tier']
    print('  città con area urbana', len(of)); compact('urban', (uf))

    # ── città minori, aeroporti, porti ──
    feats = []
    cs = np.array([c['pos'] for c in W['cities']] + [p['center'] for p in W['provinces']])  # le città giocabili hanno il loro simbolo
    for f in load_ne('ne_10m_populated_places'):
        p = f['properties']; xy = f['geometry']['coordinates']
        if (np.abs(cs - xy).max(1) < .06).any(): continue
        pop = p['POP_MAX'] or 0
        feats.append({'type': 'Feature', 'properties': {'k': 'town', 'name': san(p['NAME_IT'] or p['NAME']), 'pop': pop}, 'geometry': {'type': 'Point', 'coordinates': rnd(xy)}})
    for f in load_ne('ne_10m_airports'):
        p = f['properties']; mil = 'military' in (p['type'] or ''); xy = f['geometry']['coordinates']
        feats.append({'type': 'Feature', 'properties': {'k': 'air', 'mil': int(mil), 'r': p['scalerank'], 'a': (hash(p['iata_code'] or p['name'] or '') if False else sum(map(ord, p['name'] or 'x')) * 37) % 180}, 'geometry': {'type': 'Point', 'coordinates': rnd(xy)}})
    for f in load_ne('ne_10m_ports'):
        feats.append({'type': 'Feature', 'properties': {'k': 'port', 'r': f['properties']['scalerank']}, 'geometry': {'type': 'Point', 'coordinates': rnd(f['geometry']['coordinates'])}})
    for x, y, road, a in json.loads((WORK / 'crossings.json').read_text()):  # varchi della griglia di navigazione sui fiumi
        feats.append({'type': 'Feature', 'properties': {'k': 'cross', 'r': road, 'a': a}, 'geometry': {'type': 'Point', 'coordinates': [x, y]}})
    compact('places', (feats))

    # ── etichette ──
    lab = []
    byn = defaultdict(list)
    for p in W['provinces']: byn[p['nationId']].append(p['index'])
    for n in W['nations']:
        bb = n['bbox']; c = n['center']; name = san(n['name'].upper())
        diag = max(bb[2] - bb[0], (bb[3] - bb[1]))
        gs = [G[i].simplify(.03) for i in byn[n['id']] if hav(W['provinces'][i]['label'], c) < diag * 111 * .75 or n['id'] == 'RUS']
        u = shapely.union_all(gs) if gs else G[byn[n['id']][0]]
        if n['id'] == 'USA': u = u.intersection(box(-126, 24, -66, 50))
        if n['id'] == 'RUS': u = u.intersection(box(30, 41, 179, 74))
        pts, pt, L = spine(u, len(name))
        k = L * math.cos(0) * 512 / 360 / (len(name) * .72 + .5) if L else 0
        k = max(k, .25)
        g = {'type': 'LineString', 'coordinates': rc(pts)} if pts else {'type': 'Point', 'coordinates': rnd(pt)}
        lab.append({'type': 'Feature', 'properties': {'k': 'nation', 'id': n['id'], 'name': name, 's': round(k, 3)}, 'geometry': g})
    def area(g, kind, name, rank, sp=1.0, tight=.75):
        pts, pt, L = spine(g, len(name) * sp, tight)
        if not pts: return
        lab.append({'type': 'Feature', 'properties': {'k': kind, 'name': name, 'r': rank, 's': round(min(L * 512 / 360 / (len(name) * .62 * sp + .5), 14), 3)}, 'geometry': {'type': 'LineString', 'coordinates': rc(pts)}})
    for f in load_ne('ne_10m_geography_marine_polys'):
        p = f['properties']; nm = sent(p.get('name_it') or p.get('name'))
        if p['featurecla'] in ('river', 'reef') or not nm or p['name'] in ('SOUTHERN OCEAN',): continue
        if p['name'] == 'North Pacific Ocean': nm = 'Oceano Pacifico'
        g = shape(f['geometry']);
        area(g, 'ocean' if p['featurecla'] == 'ocean' else 'sea', nm, p['scalerank'], 1.45 if p['scalerank'] <= 1 else 1.15, .62)
    for f in load_ne('ne_10m_geography_regions_polys'):
        p = f['properties']; c = p['FEATURECLA']; nm = sent(p.get('NAME_IT') or p.get('NAME'))
        kind = {'Range/mtn': 'range', 'Desert': 'desert', 'Plateau': 'land', 'Plain': 'land', 'Basin': 'land', 'Lowland': 'land', 'Island': 'island', 'Island group': 'island', 'Peninsula': 'land', 'Wetlands': 'land', 'Delta': 'land'}.get(c)
        if not kind or not nm or p['SCALERANK'] > 6 or nm in ('Penisola iberica', 'Pianura nordeuropea', 'Western Plateau', 'Central Lowlands', 'Punjab') or shape(f['geometry']).centroid.y < -60: continue
        area(shape(f['geometry']), kind, nm, p['SCALERANK'], 1.1, .85)
    for f in load_ne('ne_10m_geography_regions_elevation_points'):
        p = f['properties']
        if p['featurecla'] == 'mountain' and p['scalerank'] <= 7: lab.append({'type': 'Feature', 'properties': {'k': 'peak', 'name': sent(p['name_it'] or p['name']), 'e': int(p['elevation']), 'r': p['scalerank']}, 'geometry': {'type': 'Point', 'coordinates': rnd(f['geometry']['coordinates'])}})
    write('labels.geojson', fc(lab))
    for old in ('cover.geojson',): (GEO / old).unlink(missing_ok=True)


if __name__ == '__main__': build()
