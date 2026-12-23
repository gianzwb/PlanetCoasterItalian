"""Province giocabili: unità amministrative NE → fusione contigua / divisione lungo il rilievo → copertura topologica senza buchi."""
import pickle, re, sys
from collections import defaultdict
import numpy as np
import rasterio.features
import shapely
from rasterio.transform import from_origin
from scipy import ndimage as ndi
from shapely.geometry import shape, Point, MultiPolygon, Polygon, box
from shapely.ops import unary_union, polygonize
from shapely.strtree import STRtree
from skimage.graph import MCP_Geometric
from common import *
from config import *
from splits import GROUPS, SEEDS


def clean_name(n):
    n = (n or '').strip()
    if n in UNIT_NAMES:
        return UNIT_NAMES[n]
    art = r"(della|delle|dello|degli|dell'|dei|del|di|d')"
    n = re.sub(rf"^(regione autonoma|repubblica autonoma|repubblica|territorio|governatorato|voivodato|regione|provincia|contea|distretto|dipartimento|atollo|stato|comunità|baliato|prefettura|divisione|quartiere|autonoma|oblast'?)\s+{art}\s*", '', n, flags=re.I)
    n = re.sub(rf"^{art}(?<=')\s*|^(della|delle|dello|degli|dei|del)\s+", '', n)
    n = re.sub(r'^(regione|atollo|governatorato|provincia|divisione|stato|canton|capitale|autonoma)\s+(?=[A-Z])', '', n, flags=re.I)
    n = n.strip("' ")
    n = re.sub(r'\b(settentrionale|meridionale|orientale|occidentale|centrale)\b', lambda m: m[0].capitalize(), n)
    return n[:1].upper() + n[1:]


def polys(g):
    if g is None or g.is_empty:
        return []
    return [p for p in (g.geoms if hasattr(g, 'geoms') else [g]) for p in (polys(p) if hasattr(p, 'geoms') else [p]) if p.geom_type == 'Polygon']


def km2(g):
    """Area approssimata in km² (proiezione equivalente cilindrica)."""
    return shapely.transform(g, lambda c: np.column_stack([np.radians(c[:, 0]) * R, np.sin(np.radians(c[:, 1])) * R])).area


class Unit:
    __slots__ = ('nation', 'names', 'region', 'geom', 'area', 'pop', 'parts', 'keep', 'full')

    def __init__(s, nation, names, region, geom, pop, keep=False):
        s.nation, s.names, s.region, s.geom, s.pop, s.keep = nation, names, region, geom, pop, keep
        s.area = km2(geom)


def load_units():
    places = []
    for f in load_ne('ne_10m_populated_places'):
        p = f['properties']
        places.append(dict(name=p['NAME_IT'] or p['NAME'], pop=max(p['POP_MAX'] or 0, 0), x=f['geometry']['coordinates'][0], y=f['geometry']['coordinates'][1],
                           cap=p['FEATURECLA'] == 'Admin-0 capital', rank=p['SCALERANK'], a3=p['ADM0_A3'], adm1=(p['FEATURECLA'] or '').startswith('Admin-1')))
    ptree = STRtree([Point(p['x'], p['y']) for p in places])
    raw = []
    for f in load_ne('ne_10m_admin_1_states_provinces'):
        p = f['properties']
        a3 = p['adm0_a3']
        nm = UNIT_FIX.get((a3, p['name'])) or p['name_it'] or p['name']
        if a3 in DROP or nm in DROP_UNITS or (nm is None):
            continue
        nat = UNIT_NATION.get((a3, nm)) or ATTACH.get(a3, a3)
        reg = REGION_FIX.get((a3, p['region']), p['region'])
        if a3 in ('CUW', 'ABW') or nm == 'Bonaire':
            nm, reg = 'Caraibi olandesi', 'Caraibi olandesi'
        elif a3 in ATTACH:
            reg = {'HKG': 'Hong Kong', 'MNP': 'Guam', 'CYN': None}.get(a3, nm if a3 not in ('IMN', 'JEY', 'GGY', 'ESB', 'WSB') else None)
            if a3 in ('GRL', 'PYF', 'NCL', 'HKG', 'MNP', 'GUM', 'GIB', 'FLK', 'FRO', 'PRI', 'VIR', 'MAC'):
                nm = reg = {'GRL': 'Groenlandia', 'PYF': 'Polinesia francese', 'NCL': 'Nuova Caledonia', 'HKG': 'Hong Kong', 'MNP': 'Guam', 'GUM': 'Guam', 'GIB': 'Gibilterra', 'FLK': 'Isole Falkland', 'FRO': 'Fær Øer', 'PRI': 'Porto Rico', 'VIR': 'Porto Rico', 'MAC': 'Hong Kong'}[a3]
        if nm in ('Martinica', 'Guadalupa'):
            nm, reg = 'Antille francesi', 'Antille francesi'
        reg = UNIT_REGION.get((a3, nm), reg)
        g = shape(f['geometry'])
        if not g.is_valid:
            g = shapely.make_valid(g)
        g = MultiPolygon(polys(g))
        cp = sum(places[i]['pop'] for i in ptree.query(g, 'contains'))
        raw.append(Unit(nat, [('~' if a3 in HIDDEN else nm, 0)], None if a3 in HIDDEN else reg, g, cp))
    # popolazione nazionale ripartita tra città note e superficie
    cinfo = {}
    for f in load_ne('ne_10m_admin_0_countries'):
        p = f['properties']
        cinfo[p['ADM0_A3']] = p
    by = defaultdict(list)
    for u in raw:
        by[u.nation].append(u)
    for n, us in by.items():
        tot = float(cinfo[n]['POP_EST'] or 1e5)
        cs, ar = sum(u.pop for u in us) or 1, sum(u.area for u in us)
        for u in us:
            u.pop = tot * (0.72 * u.pop / cs + 0.28 * min(u.area, ar) ** 0.7 / sum(v.area ** 0.7 for v in us))
            u.names = [(u.names[0][0], u.pop)]
    return by, places, cinfo


def seed_list(t):
    """'Nome@lng,lat; …' → [(nome, lng, lat)]"""
    out = []
    for q in t.split(';'):
        n, xy = q.strip().rsplit('@', 1); x, y = map(float, xy.split(',')); out.append((n, x, y))
    return out


_rivers = None


def river_lines():
    global _rivers
    if _rivers is None:
        g = [shape(f['geometry']) for f in load_ne('ne_10m_rivers_lake_centerlines') if f['geometry'] and (f['properties']['scalerank'] or 9) <= 7]
        _rivers = (g, STRtree(g))
    return _rivers


def rounded(regions, step):
    """Toglie i gradini della griglia a una partizione: ogni arco fra due nodi è ammorbidito a estremi fissi, poi le facce sono ricostruite. Il risultato resta senza buchi."""
    frame = unary_union(regions).boundary
    net = unary_union([g.boundary for g in regions]).difference(frame)
    out = [frame]
    for l in shapely.get_parts(shapely.line_merge(net)):
        c = np.asarray(shapely.segmentize(l, step * 1.01).coords); ring = l.is_closed
        for _ in range(9):
            m = (np.roll(c[:-1], 1, 0) + 2 * c[:-1] + np.roll(c[:-1], -1, 0)) / 4 if ring else None
            if ring: c = np.vstack([m, m[:1]])
            else: c[1:-1] = (c[:-2] + 2 * c[1:-1] + c[2:]) / 4
        out.append(shapely.LineString(c).simplify(step * .22))
    faces = list(shapely.get_parts(shapely.polygonize([unary_union(out)]))); tree = STRtree(regions); own = [[] for _ in regions]
    for f in faces: own[int(tree.nearest(f.representative_point()))].append(f)
    return [unary_union(g) if g else MultiPolygon() for g in own]


def split_unit(u, seeds, places):
    """Divide un'unità tra i semi (nome, lng, lat); con un intero li sceglie da sé (superficie e città). I confini seguono crinali e fiumi."""
    x0, y0, x1, y1 = u.geom.bounds
    if x1 - x0 > 180:  # attraversa l'antimeridiano: lavora sul lato principale, il resto va al pezzo più vicino
        ps = polys(u.geom); e = [p for p in ps if p.bounds[0] > 0]; w = [p for p in ps if p.bounds[0] <= 0]
        east = sum(p.area for p in e) > sum(p.area for p in w); main, rest = (e, w) if east else (w, e)
        out = split_unit(Unit(u.nation, u.names, u.region, MultiPolygon(main), u.pop), seeds, places)
        far = max(out, key=lambda q: q.geom.bounds[2]) if east else min(out, key=lambda q: q.geom.bounds[0])
        far.geom = MultiPolygon(polys(far.geom) + rest); far.area = km2(far.geom)
        return out
    r0, c0 = cell(x0 - 0.3, min(89.9, y1 + 0.3)); r1, c1 = cell(min(179.99, x1 + 0.3), y0 - 0.3)
    if x0 - 0.3 < -180: c0 = 0
    st = max(1, math.ceil(max(r1 - r0, c1 - c0) / 520))
    el, ro = RAST['elev'][r0:r1 + 1:st, c0:c1 + 1:st], RAST['rough'][r0:r1 + 1:st, c0:c1 + 1:st]
    h, w = el.shape
    tr = from_origin(c0 / RES - 180, 90 - r0 / RES, st / RES, st / RES)
    mask = rasterio.features.rasterize([(u.geom, 1)], (h, w), transform=tr, dtype='uint8', all_touched=True) > 0
    cosl = math.cos(math.radians((y0 + y1) / 2))
    ins = [p for p in places if x0 <= p['x'] <= x1 and y0 <= p['y'] <= y1 and u.geom.covers(Point(p['x'], p['y']))]
    toxy = lambda x, y: (((x + 180) * RES - c0) / st * cosl, ((90 - y) * RES - r0) / st)
    rr, cc = np.nonzero(mask); pts = np.column_stack([cc * cosl, rr]).astype(float)
    rng = np.random.default_rng(7)
    auto = isinstance(seeds, int)
    if auto:  # k-medie pesate su superficie e città, poi la città più importante di ciascuna zona
        k, q, wt = seeds, pts, np.ones(len(pts))
        if ins:
            cp = np.array([toxy(p['x'], p['y']) for p in ins]); cw = np.array([max(p['pop'], 2000) for p in ins], float) ** 0.6
            q = np.vstack([pts, cp]); wt = np.concatenate([wt, cw / cw.sum() * len(wt) * 0.5])
        best = None
        for _ in range(12):
            cen = q[rng.choice(len(q), k, replace=False, p=wt / wt.sum())]
            for _ in range(40):
                d = ((q[:, None] - cen[None]) ** 2).sum(2); a = d.argmin(1)
                cen = np.array([np.average(q[a == i], axis=0, weights=wt[a == i]) if (a == i).any() else cen[i] for i in range(k)])
            e = (wt * d.min(1)).sum()
            if best is None or e < best[0]: best = (e, cen)
        rad = math.sqrt(mask.sum() * cosl / k / math.pi); start, taken = [], set()
        for c in best[1]:
            cand = [(p['pop'] / (1 + (np.hypot(*(cp[i] - c)) / rad) ** 2 * 3), i) for i, p in enumerate(ins) if np.hypot(*(cp[i] - c)) < rad * 0.9 and i not in taken]
            if cand: i = max(cand)[1]; taken.add(i); start.append(cp[i])
            else: start.append(c)
    else:
        start = [toxy(x, y) for _, x, y in seeds]
    def oct(sig):
        n = ndi.gaussian_filter(rng.random((h, w)), sig); return (n - n.mean()) / (n.std() + 1e-9)
    noise = np.exp(.75 * oct(2.2) + .55 * oct(6))  # confini mossi anche in pianura, mai rettilinei
    cost = noise * (1 + np.clip(ro / 350, 0, 5) + np.clip(el / 2500, 0, 2))
    riv, rtree = river_lines()
    near = [riv[i] for i in rtree.query(box(x0, y0, x1, y1))]
    if near: cost[rasterio.features.rasterize([(g, 1) for g in near], (h, w), transform=tr, dtype='uint8', all_touched=True) > 0] += 9
    cost[~mask] = 30
    lab, bestc = np.zeros((h, w), 'int32'), np.full((h, w), np.inf)
    for i, q in enumerate(start):
        j = ((pts - np.asarray(q)) ** 2).sum(1).argmin()  # sulla terra dell'unità
        cum, _ = MCP_Geometric(cost, sampling=(1, cosl)).find_costs([(int(rr[j]), int(cc[j]))])
        m = cum < bestc; bestc[m] = cum[m]; lab[m] = i + 1
    lab = ndi.median_filter(lab, 7)
    cells = defaultdict(list)
    for g, v in rasterio.features.shapes(lab, transform=tr): cells[int(v)].append(shape(g))
    keys = sorted(cells)
    cov = rounded([unary_union(cells[i]) for i in keys], st / RES)
    pieces, left = [], u.geom
    for j, g in enumerate(cov):
        pieces += [(keys[j] - 1, p) for p in polys(shapely.make_valid(left.intersection(g)))]
    # ritagli staccati dal corpo principale (rive opposte di un fiordo, anse): al vicino con cui confinano di più
    core = {}
    for n, (i, p) in enumerate(pieces):
        if i not in core or p.area > pieces[core[i]][1].area: core[i] = n
    tree = STRtree([p for _, p in pieces]); own = [i for i, _ in pieces]
    for n in sorted(range(len(pieces)), key=lambda n: -pieces[n][1].area):
        i, p = pieces[n]
        if core[i] == n: continue
        sh = defaultdict(float)
        for m in tree.query(p, 'intersects'):
            if m != n: sh[own[m]] += p.boundary.intersection(pieces[m][1].boundary).length
        sh = {a: b for a, b in sh.items() if b > 1e-6}
        if sh and (i not in sh or p.area < .15 * pieces[core[i]][1].area): own[n] = max(sh, key=sh.get)
    units, ctot = [], sum(p['pop'] for p in ins) or 1
    base = clean_name(u.names[0][0]); used = set()
    for i in sorted(set(own)):
        g = MultiPolygon([p for (_, p), o in zip(pieces, own) if o == i])
        v = Unit(u.nation, u.names, u.region if u.region in KEEP else u.names[0][0], g, 0)
        q = [p for p in ins if g.covers(Point(p['x'], p['y']))]
        v.pop = u.pop * (0.6 * sum(p['pop'] for p in q) / ctot + 0.4 * v.area / u.area)
        if not auto: nm = seeds[i][0]
        else:
            nm = None
            for p in sorted(q, key=lambda p: -p['pop']):
                if p['name'] not in used: nm = p['name']; break
            if nm is None:
                dx, dy = (g.centroid.x - (x0 + x1) / 2) * cosl, g.centroid.y - (y0 + y1) / 2
                b = re.sub(r' (Settentrionale|Meridionale|Orientale|Occidentale|Centrale)$', '', base)
                nm = b + ' ' + (('Orientale' if dx > 0 else 'Occidentale') if abs(dx) > abs(dy) else ('Settentrionale' if dy > 0 else 'Meridionale'))
                if nm in used or nm == base: nm = b + ' Interna'
        used.add(nm); v.names = [(nm, v.pop)]
        units.append(v)
    return units


def merge_down(us, target, rnames):
    """Fusione golosa contigua fino a `target` unità; prima dentro la stessa regione reale."""
    # copie della stessa unità (territori composti)
    seen = {}
    for u in list(us):
        k = (u.names[0][0], u.region)
        if u.region and u.names[0][0] == u.region and k in seen:
            v = seen[k]; v.geom = unary_union([v.geom, u.geom]); v.pop += u.pop; v.area += u.area; v.names = [(v.names[0][0], v.pop)]; us.remove(u)
        else: seen[k] = u
    A, P = sum(u.area for u in us) / target, sum(u.pop for u in us) / target
    regs = defaultdict(int)
    for u in us: regs[u.region] += 1
    w = lambda u: 0.55 * (u.area / A) ** 0.75 + 0.45 * (u.pop / P) ** 0.75
    n = len(us)
    alive = set(range(n))
    tree = STRtree([u.geom for u in us])
    share = defaultdict(dict)
    pairs = tree.query([u.geom for u in us], 'intersects')
    for i, j in zip(*pairs):
        if i < j:
            L = us[i].geom.boundary.intersection(us[j].geom.boundary).length
            if L > 1e-6: share[i][j] = share[j][i] = L
    keepr = lambda u: u.keep or u.region in KEEP or any(nm in KEEP for nm, _ in u.names)
    dist = {}
    def nearest(i, same):
        b = None
        for j in alive:
            if j == i or (keepr(us[j]) and not (us[i].region and us[i].region == us[j].region)): continue
            if us[i].region in KEEP and us[j].region != us[i].region: continue
            if same and not same_reg(us[i], us[j]): continue
            k = (min(i, j), max(i, j))
            if k not in dist: dist[k] = us[i].geom.distance(us[j].geom)
            if b is None or dist[k] < b[0]: b = (dist[k], j)
        return b
    def same_reg(a, b):
        return a.region is None or b.region is None or a.region == b.region
    def join(i, j):  # i dentro j
        a, b = us[i], us[j]
        b.geom = unary_union([a.geom, b.geom]); b.pop += a.pop; b.area += a.area; b.names += a.names
        if a.region != b.region: b.region = b.region if b.region and (not a.region or b.pop > 2 * a.pop) else (b.region or a.region)
        alive.discard(i)
        for k, L in list(share[i].items()):
            share[k].pop(i, None)
            if k != j and k in alive:
                share[j][k] = share[k][j] = share[j].get(k, 0) + L
        for k in list(dist):
            if i in k or j in k: del dist[k]
    phase = 0
    while len(alive) > target:
        done = False
        for i in sorted(alive, key=lambda i: w(us[i])):
            if keepr(us[i]) and not (us[i].region in KEEP and any(us[j].region == us[i].region for j in alive if j != i)): continue
            same = phase == 0
            nb = [j for j in share[i] if j in alive and (same_reg(us[i], us[j]) if same else True) and not (us[i].region in KEEP and us[j].region != us[i].region) and not (keepr(us[j]) and us[j].region != us[i].region)]
            if nb:
                per = us[i].geom.length
                j = min(nb, key=lambda j: w(us[j]) * (1.6 - min(1, 2.2 * share[i][j] / per)))
            else:
                q = nearest(i, same)
                if not q or (q[0] > 1.5 and w(us[i]) > 0.15) : continue
                if share[i] and same: continue
                j = q[1]
            join(i, j); done = True
            break
        if not done:
            if phase == 0: phase = 1
            else: break
        elif phase == 1: pass
    out = []
    for i in alive:
        u = us[i]
        nm = sorted([t for t in u.names if t[0] != '~'], key=lambda t: -t[1]) or [(u.nation, 1)]
        rn = None
        if rnames is not None and u.region and regs[u.region] and len(nm) >= regs[u.region]:
            rn = rnames.get(u.region, u.region if u.nation in ('ITA', 'FRA', 'ESP') else None)
        if rn is None:
            a = clean_name(nm[0][0])
            rn = a
            if len(nm) == 2:
                b = clean_name(nm[1][0])
                if len(a) + len(b) <= 24 and b != a: rn = f"{a} {'ed' if b[:1] in 'Ee' else 'e'} {b}"
        u.names = [(rn, u.pop)]
        out.append(u)
    return out


def region_merge(us, rnames, target):
    """Per i Paesi con regioni reali: fonde prima completamente ogni regione, se bastano per raggiungere l'obiettivo."""
    regs = {u.region for u in us}
    if len(regs) < target or len(us) - len(regs) < 3: return us
    by = defaultdict(list)
    for u in us: by[u.region or ('?', id(u))].append(u)
    out = []
    for r, g in by.items():
        if len(g) == 1:
            u = g[0]
            if isinstance(r, str) and r in rnames: u.names = [(rnames[r], u.pop)]
            out.append(u); continue
        v = Unit(g[0].nation, [(rnames.get(r) or (r if g[0].nation in ('ITA', 'FRA', 'ESP') else clean_name(max(g, key=lambda u: u.pop).names[0][0])), sum(u.pop for u in g))], r, unary_union([u.geom for u in g]), sum(u.pop for u in g))
        out.append(v)
    return out


def drawn_land():
    """La terra disegnata dalle tessere: la costa di riferimento per tutto (vedi tiles.mask)."""
    return unary_union([shapely.make_valid(shape(f['geometry'])) for n in ('ne_10m_land', 'ne_10m_minor_islands') for f in load_ne(n)])


def coverage(us, others):
    """Arrangiamento unico di confini e costa disegnata: confini condivisi identici, niente fessure, niente terra in mare.

    `others`: terre non giocabili, che restano senza provincia. La terra che NE lascia fuori dalle unità va alla provincia adiacente o più vicina."""
    geoms = [u.geom for u in us]; n = len(geoms); g_all = geoms + others
    coast = drawn_land()
    faces = np.array(polys_all(polygonize(shapely.union_all([g.boundary for g in g_all] + [coast.boundary], grid_size=1e-5))), dtype=object)
    rp = shapely.point_on_surface(faces)
    own = np.full(len(faces), -1)
    for f, u in zip(*STRtree(g_all).query(rp, 'within')):
        if own[f] < 0 or u < own[f]: own[f] = u
    cp = polys(coast); on = np.zeros(len(faces), bool)
    on[STRtree(cp).query(rp, 'within')[0]] = True
    area = shapely.area(faces)
    spill = km2_sum(faces[(own >= 0) & (own < n) & ~on]); lost = [i for i in range(len(faces)) if on[i] and own[i] < 0]
    print(f'  facce {len(faces)}; unità fuori dalla costa: {spill:.0f} km² tolti; terra senza unità: {km2_sum(faces[lost]):.0f} km² in {len(lost)} facce')
    # vicinato tra facce
    idx = np.nonzero(on)[0]; ft = STRtree(faces[idx]); todo = set(lost)
    a, b = ft.query(faces[lost], 'intersects'); nb = defaultdict(list)
    for i, j in zip(a, b):
        i, j = lost[i], idx[j]
        if i != j:
            L = faces[i].boundary.intersection(faces[j].boundary).length
            if L > 1e-7: nb[i].append((j, L))
    while todo:
        done = []
        for i in todo:
            sh = defaultdict(float)
            for j, L in nb[i]:
                if own[j] >= 0: sh[own[j]] += L
            if sh: done.append((i, max(sh, key=sh.get)))
        if not done: break
        for i, o in done: own[i] = o; todo.discard(i)
    ut, far = STRtree(g_all), 0
    for i in todo:  # isole che le unità non hanno: alla provincia più vicina entro 0,6°
        j = ut.query_nearest(faces[i], max_distance=.6, all_matches=False)
        if len(j): own[i] = j[0]
        else: far += 1
    print(f'  isole assegnate {len(todo) - far}, non giocabili {far}')
    for k, u in enumerate(us):
        f = faces[(own == k) & on]
        u.geom = MultiPolygon(polys(shapely.make_valid(shapely.union_all(f)))) if len(f) else MultiPolygon()
    return [u for u in us if not u.geom.is_empty]


def polys_all(gs):
    return [p for g in gs for p in polys(g)]


def km2_sum(gs):
    return float(sum(km2(g) for g in gs))


def tidy(us):
    """Pezzi di una provincia chiusi tra province altrui e minuscoli: al vicino connazionale con il confine più lungo."""
    P = [(k, p) for k, u in enumerate(us) for p in polys(u.geom)]; own = [k for k, _ in P]
    tree = STRtree([p for _, p in P]); big = {}
    for n, (k, p) in enumerate(P):
        if k not in big or p.area > P[big[k]][1].area: big[k] = n
    moved = 0
    for n, (k, p) in enumerate(P):
        if n == big[k] or km2(p) > min(2500, .12 * us[k].area): continue
        sh = defaultdict(float)
        for m in tree.query(p, 'touches'):
            if us[own[m]].nation == us[k].nation: sh[own[m]] += p.boundary.intersection(P[m][1].boundary).length
        sh.pop(k, None)
        if sh and max(sh.values()) > .25 * p.length: own[n] = max(sh, key=sh.get); moved += 1
    for k, u in enumerate(us):
        q = [p for (_, p), o in zip(P, own) if o == k]; u.geom = MultiPolygon(polys(unary_union(q))); u.area = km2(u.geom)
    print('  ritagli riuniti ai vicini:', moved)


def trim_far(u):
    ps = sorted(polys(u.geom), key=lambda p: -p.area)
    m = ps[0]; tot = sum(p.area for p in ps)
    c = m.representative_point().coords[0]
    keep = [p for p in ps if p is m or p.area > 0.04 * tot or hav(p.representative_point().coords[0], c) < 700 + 1.2 * math.sqrt(u.area)]
    u.geom = MultiPolygon(keep)


RAST = {}


def nation_units(job):
    """Le province di una nazione (in un processo separato)."""
    nat, us, places = job
    if not RAST: RAST.update((n, np.load(WORK / f'{n}.npy', mmap_mode='r')) for n in ('elev', 'rough'))
    log, tgt, rn = [], TARGET.get(nat, 1), REGION_NAMES.get(nat)
    if rn is not None and nat not in SEEDS: us = region_merge(us, rn, tgt)
    for nm, t in SEEDS.get(nat, {}).items():
        m = [u for u in us if u.names[0][0] == nm]
        if not m: log.append(f'  !! divisione: unità assente {nat} {nm}'); continue
        big = max(m, key=lambda u: u.area); us.remove(big); sd = seed_list(t)
        for n, x, y in sd:
            if (d := big.geom.distance(Point(x, y))) > .5: log.append(f'  !! seme fuori: {nat} {n} {d:.1f}°')
        us += split_unit(big, sd, places)
    n0 = len(us)
    if nat in GROUPS:
        rest = [u for u in us if u.names[0][0] == '~']  # enclavi (San Marino, Vaticano): nella provincia che le circonda
        for nm, t in GROUPS[nat]:
            g = [u for u in us if u.names[0][0] in t.split(', ')]
            if len(g) != len(t.split(', ')): log.append(f'  !! gruppo incompleto: {nm} {[u.names[0][0] for u in g]}')
            for u in g: us.remove(u)
            us.append(Unit(nat, [(nm, sum(u.pop for u in g))], nm, unary_union([u.geom for u in g]), sum(u.pop for u in g)))
        for r in rest:
            us.remove(r); v = min(us, key=lambda u: (u.geom.distance(r.geom), -u.geom.boundary.intersection(r.geom.boundary).length)); v.geom = unary_union([v.geom, r.geom]); v.pop += r.pop
    us = merge_down(us, tgt, rn)
    bad = set()
    while len(us) < tgt:  # troppo poche unità reali: divide la più estesa e popolosa
        A, P = sum(u.area for u in us), sum(u.pop for u in us)
        c = [u for u in us if id(u) not in bad and u.area > 2500]
        if not c: break
        big = max(c, key=lambda u: (.75 * u.area / A + .25 * u.pop / P) * (0.3 if u.keep else 1))
        q = split_unit(big, 2, places)
        if len(q) < 2: bad.add(id(big)); continue
        us.remove(big); us += q
    cnt = defaultdict(list)
    for u in us: cnt[clean_name(u.names[0][0])].append(u)
    for nm, g in cnt.items():
        for u in sorted(g, key=lambda u: -u.area)[1:]:
            big = max(v.area for v in g)
            q = [p for p in places if u.geom.covers(Point(p['x'], p['y']))]
            city = next((p['name'] for p in sorted(q, key=lambda p: -p['pop']) if p['name'] not in cnt), nm)
            u.names = [(DUP_NAMES.get((nat, nm)) or f'Città di {nm}' if u.area < big / 8 else f'{city} (città)' if city == nm else city, u.pop)]
    for u in us:
        nm = clean_name(u.names[0][0]); u.names = [(NAME_FIX.get((nat, nm)) or NAME_FIX.get((nat, u.names[0][0])) or nm, u.pop)]; trim_far(u)
    log.append(f'{nat}: {n0} → {len(us)}  ' + ', '.join(u.names[0][0] for u in us))
    return us, log


def build():
    import multiprocessing as mp
    by, places, cinfo = load_units()
    allu = []
    with mp.get_context('fork').Pool(2) as pool:
        for us, log in pool.imap(nation_units, [(n, by[n], places) for n in sorted(by)]):
            print('\n'.join(log), flush=True); allu += us
    print('totale', len(allu))
    others = [shapely.make_valid(shape(f['geometry'])) for f in load_ne('ne_10m_admin_1_states_provinces') if f['properties']['adm0_a3'] in DROP or (f['properties']['name_it'] or f['properties']['name']) in DROP_UNITS]
    allu = coverage(allu, others); tidy(allu)
    out = [dict(nation=u.nation, name=u.names[0][0], geom=u.geom, pop=u.pop, area=u.area) for u in allu]
    pickle.dump(dict(provs=out, places=places, cinfo=cinfo), open(WORK / 'provinces.pkl', 'wb'))
    g = [o['geom'] for o in out]
    print('copertura valida:', shapely.coverage_is_valid(g), len(out))


if __name__ == '__main__':
    build()
