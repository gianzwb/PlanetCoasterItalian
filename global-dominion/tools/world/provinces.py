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
        nm = p['name_it'] or p['name']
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


def split_unit(u, k, places, elev, rough, land):
    """Divide un'unità in k parti: semi = città principali distanziate, confini = spartiacque di costo sul rilievo."""
    x0, y0, x1, y1 = u.geom.bounds
    if x1 - x0 > 180:  # attraversa l'antimeridiano: lavora sulla parte orientale
        ps = polys(u.geom)
        east = MultiPolygon([p for p in ps if p.bounds[0] > 0]); west = [p for p in ps if p.bounds[0] <= 0]
        v = Unit(u.nation, u.names, u.region, east, u.pop)
        out = split_unit(v, k, places, elev, rough, land)
        far = max(out, key=lambda q: q.geom.bounds[2])
        far.geom = MultiPolygon(polys(far.geom) + west); far.area = km2(far.geom)
        return out
    r0, c0 = cell(x0 - 0.3, min(89.9, y1 + 0.3)); r1, c1 = cell(min(179.99, x1 + 0.3), y0 - 0.3)
    if x0 - 0.3 < -180: c0 = 0
    st = max(1, int(max(r1 - r0, c1 - c0) / 700))
    el, ro = elev[r0:r1 + 1:st, c0:c1 + 1:st], rough[r0:r1 + 1:st, c0:c1 + 1:st]
    h, w = el.shape
    tr = from_origin(c0 / RES - 180, 90 - r0 / RES, st / RES, st / RES)
    mask = rasterio.features.rasterize([(u.geom, 1)], (h, w), transform=tr, dtype='uint8') > 0
    cosl = math.cos(math.radians((y0 + y1) / 2))
    rr, cc = np.nonzero(mask)
    pts = np.column_stack([cc * cosl, rr]).astype(float)
    ins = [p for p in places if u.geom.covers(Point(p['x'], p['y']))]
    rng = np.random.default_rng(7)
    # k-medie pesate su superficie + città
    wt = np.ones(len(pts))
    if ins:
        cp = np.array([[((p['x'] + 180) * RES - c0) / st * cosl, ((90 - p['y']) * RES - r0) / st] for p in ins])
        cw = np.array([max(p['pop'], 2000) for p in ins], float) ** 0.6
        pts = np.vstack([pts, cp]); wt = np.concatenate([wt, cw / cw.sum() * len(wt) * 0.5])
    best = None
    for _ in range(12):
        cen = pts[rng.choice(len(pts), k, replace=False, p=wt / wt.sum())]
        for _ in range(40):
            d = ((pts[:, None] - cen[None]) ** 2).sum(2); a = d.argmin(1)
            cen = np.array([np.average(pts[a == i], axis=0, weights=wt[a == i]) if (a == i).any() else cen[i] for i in range(k)])
        e = (wt * d.min(1)).sum()
        if best is None or e < best[0]: best = (e, cen)
    cen = best[1]
    rad = math.sqrt(mask.sum() * cosl / k / math.pi)
    seeds, taken = [], set()
    for c in cen:
        cand = [(p['pop'] / (1 + (np.hypot(*(cp[i] - c)) / rad) ** 2 * 3), i) for i, p in enumerate(ins) if np.hypot(*(cp[i] - c)) < rad * 0.9 and i not in taken] if ins else []
        seeds.append(max(cand)[1] if cand else c)
        if cand: taken.add(seeds[-1])
    noise = ndi.gaussian_filter(rng.random((h, w)), 6 / max(1, st) + 1); noise = (noise - noise.min()) / (np.ptp(noise) + 1e-9)
    cost = 1 + np.clip(ro / 350, 0, 5) + 1.8 * noise + np.clip(el / 2500, 0, 2)
    cost[~mask] += 25
    lab, bestc = np.zeros((h, w), 'int32'), np.full((h, w), np.inf)
    for i, s in enumerate(seeds):
        q = cp[s] if isinstance(s, (int, np.integer)) else s
        rc = (int(np.clip(q[1], 0, h - 1)), int(np.clip(q[0] / cosl, 0, w - 1)))
        cum, _ = MCP_Geometric(cost, sampling=(1, cosl)).find_costs([rc])
        m = cum < bestc; bestc[m] = cum[m]; lab[m] = i + 1
    lab = ndi.median_filter(lab, 7)
    cells = defaultdict(list)
    for g, v in rasterio.features.shapes(lab, transform=tr):
        cells[int(v)].append(shape(g))
    keys = sorted(cells)
    cov = shapely.coverage_simplify([unary_union(cells[i]) for i in keys], 0.05 * max(1, st))
    left = u.geom
    out = []
    for j, g in enumerate(cov):
        piece = left if j == len(cov) - 1 else left.intersection(g)
        if j < len(cov) - 1: left = left.difference(g)
        piece = MultiPolygon(polys(shapely.make_valid(piece)))
        if not piece.is_empty: out.append(piece)
    # frammenti minuscoli (isole tagliate): riassegnati al pezzo più vicino
    tot = u.area
    units = []
    for g in out:
        v = Unit(u.nation, u.names, u.region, g, u.pop * km2(g) / tot)
        cs = sum(p['pop'] for p in ins if g.covers(Point(p['x'], p['y'])))
        v.pop = u.pop * (0.6 * cs / (sum(p['pop'] for p in ins) or 1) + 0.4 * v.area / tot)
        units.append(v)
    # nomi direzionali
    base = clean_name(u.names[0][0])
    cx, cy = u.geom.centroid.coords[0]
    scale_x, scale_y = (x1 - x0) * cosl, y1 - y0
    used = set()
    if re.search(r'(entrionale|ridionale|dentale|entale|ntrale|Nord|Sud|Ovest|Est|Interna)$', base):
        for v in units:
            q = [p for p in ins if v.geom.covers(Point(p['x'], p['y']))]
            v.names = [('Regione di ' + max(q, key=lambda p: p['pop'])['name'] if q else base, v.pop)]
        return units
    for v in sorted(units, key=lambda v: -((v.geom.centroid.x - cx) ** 2 * cosl ** 2 + (v.geom.centroid.y - cy) ** 2)):
        dx, dy = (v.geom.centroid.x - cx) * cosl / scale_x, (v.geom.centroid.y - cy) / scale_y
        order = [('Orientale' if dx > 0 else 'Occidentale', abs(dx)), ('Settentrionale' if dy > 0 else 'Meridionale', abs(dy))]
        order.sort(key=lambda t: -t[1])
        opts = ['Centrale'] if order[0][1] < 0.09 else []
        opts += [order[0][0], order[1][0], 'Centrale', 'Interna']
        o = next(q for q in opts if q not in used); used.add(o)
        v.names = [(f'{base} {o}', v.pop)]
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
    if len(regs) < target: return us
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


def coverage(us):
    """Arrangiamento unico di tutte le linee: garantisce confini condivisi identici, niente fessure né sovrapposizioni."""
    geoms = [u.geom for u in us]
    lines = shapely.union_all([g.boundary for g in geoms], grid_size=1e-5)
    faces = list(polygonize(lines))
    tree = STRtree(geoms)
    own = np.full(len(faces), -1)
    for f, u in zip(*tree.query([p.representative_point() for p in faces], 'within')): own[f] = u
    # fessure: facce senza proprietario, minuscole e circondate da province
    ftree = STRtree(faces)
    un = [i for i in range(len(faces)) if own[i] < 0 and faces[i].area < 0.02]
    fixed = 0
    for i in un:
        p = faces[i]
        if p.area > 2e-3 and p.area / (p.length ** 2) > 0.02: continue  # vero lago/mare interno
        best = {}
        for j in ftree.query(p, 'touches'):
            if own[j] >= 0:
                L = p.boundary.intersection(faces[j].boundary).length
                best[own[j]] = best.get(own[j], 0) + L
        if best and sum(best.values()) > 0.6 * p.length:
            own[i] = max(best, key=best.get); fixed += 1
    parts = defaultdict(list)
    for i, o in enumerate(own):
        if o >= 0: parts[o].append(faces[i])
    print(f'  facce {len(faces)}, fessure chiuse {fixed}')
    for k, u in enumerate(us):
        u.geom = MultiPolygon(polys(unary_union(parts[k]))) if parts[k] else MultiPolygon()
    return [u for u in us if not u.geom.is_empty]


def trim_far(u):
    ps = sorted(polys(u.geom), key=lambda p: -p.area)
    m = ps[0]; tot = sum(p.area for p in ps)
    c = m.representative_point().coords[0]
    keep = [p for p in ps if p is m or p.area > 0.04 * tot or hav(p.representative_point().coords[0], c) < 700 + 1.2 * math.sqrt(u.area)]
    u.geom = MultiPolygon(keep)


def build():
    by, places, cinfo = load_units()
    elev, rough, land = (np.load(WORK / f'{n}.npy', mmap_mode='r') for n in ('elev', 'rough', 'land'))
    allu = []
    for nat in sorted(by):
        us = by[nat]
        tgt = TARGET.get(nat, 1)
        rn = REGION_NAMES.get(nat)
        if rn is not None: us = region_merge(us, rn, tgt)
        for nm, k in SPLIT.get(nat, {}).items():
            if k > 1:
                m = [u for u in us if u.names[0][0] == nm]
                if not m: print('  !! divisione: unità assente', nat, nm); continue
                us.remove(m[0]); us += split_unit(m[0], k, places, elev, rough, land)
        n0 = len(us)
        us = merge_down(us, tgt, rn)
        while len(us) < tgt:  # troppo poche unità reali: divide la più estesa
            big = max(us, key=lambda u: u.area * (0.3 if u.keep else 1))
            if big.area < 3000: break
            us.remove(big); us += split_unit(big, 2, places, elev, rough, land)
        # uniche
        cnt = defaultdict(list)
        for u in us: cnt[clean_name(u.names[0][0])].append(u)
        for nm, g in cnt.items():
            for u in sorted(g, key=lambda u: -u.area)[1:]:
                big = max(v.area for v in g)
                q = [p for p in places if u.geom.covers(Point(p['x'], p['y']))]
                city = max(q, key=lambda p: p['pop'])['name'] if q else nm
                u.names = [(DUP_NAMES.get((nat, nm)) or f'Città di {nm}' if u.area < big / 8 else f'{city} (città)' if city == nm else city, u.pop)]
        for u in us: trim_far(u)
        allu += us
        print(f'{nat}: {n0} → {len(us)}  ' + ', '.join(u.names[0][0] for u in us)[:400])
    print('totale', len(allu))
    allu = coverage(allu)
    out = [dict(nation=u.nation, name=clean_name(u.names[0][0]), geom=u.geom, pop=u.pop, area=km2(u.geom)) for u in allu]
    pickle.dump(dict(provs=out, places=places, cinfo=cinfo), open(WORK / 'provinces.pkl', 'wb'))
    g = [o['geom'] for o in out]
    print('copertura valida:', shapely.coverage_is_valid(g), len(out))


if __name__ == '__main__':
    build()
