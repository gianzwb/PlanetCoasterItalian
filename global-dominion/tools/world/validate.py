"""Controllo geometrico delle province SPEDITE al client (topologie già semplificate e quantizzate) contro la costa disegnata dalle tessere.

Misura: terra colorata in mare, terra scoperta, sovrapposizioni, fessure tra province, poligoni non validi, schegge.
Scrive tools/world/test/geometry.json, che i test vitest confrontano con i file (impronta) e con le soglie."""
import hashlib, pickle, sys
from collections import Counter
import numpy as np
import shapely
from shapely.geometry import LinearRing, MultiPolygon, Polygon, shape
from shapely.strtree import STRtree
from common import *
from config import DROP, DROP_UNITS
from provinces import drawn_land, km2, polys

REPORT = Path(__file__).resolve().parent / 'test/geometry.json'


def decode(name):
    """Topologia del client → poligoni per provincia."""
    raw = (OUT / 'geo' / name).read_bytes(); t = json.loads(raw); q = t['q']
    arcs = [np.cumsum(np.array(a).reshape(-1, 2), 0) / q for a in t['arcs']]
    def ring(r):
        o = []
        for a in r:
            c = arcs[a] if a >= 0 else arcs[~a][::-1]; o.append(c if not o else c[1:])
        return np.vstack(o)
    out = []
    for p in t['provinces']: out.append([Polygon(ring(r[0]), [ring(h) for h in r[1:]]) for r in p])
    use = Counter(a if a >= 0 else ~a for p in t['provinces'] for r in p for h in r for a in h)
    return out, t, hashlib.sha1(raw).hexdigest(), use


def tiles(g, step=10):
    """Taglia una geometria mondiale in riquadri: le differenze costano molto meno."""
    ps = polys(g); tr = STRtree(ps)
    for x in range(-180, 180, step):
        for y in range(-90, 90, step):
            b = shapely.box(x, y, x + step, y + step); i = tr.query(b, 'intersects')
            yield (x, y), b, (shapely.union_all([ps[k].intersection(b) for k in i]) if len(i) else None)


def check(name, tol, land, neutral):
    P, t, sha, use = decode(name)
    bad = [i for i, ps in enumerate(P) if not all(p.is_valid for p in ps)]
    allp = [shapely.make_valid(p) for ps in P for p in ps]; own = np.array([i for i, ps in enumerate(P) for _ in ps]); tr = STRtree(allp)
    L = {k: (b, g) for k, b, g in tiles(land)}; N = STRtree(neutral)
    spill = deep = miss = hole = over = 0.0; worst = []
    for k, (b, g) in L.items():
        i = tr.query(b, 'intersects')
        cut = [allp[j].intersection(b) for j in i]
        u = shapely.union_all(cut) if cut else MultiPolygon()
        over += max(0.0, sum(km2(c) for c in cut) - km2(u))
        if g is None: g = MultiPolygon()
        s = u.difference(g); spill += km2(s)
        d = s.difference(shapely.buffer(g, tol * 1.6)); a = km2(d) if not d.is_empty else 0
        deep += a
        if a > .5: worst.append((round(a, 1), [round(v, 2) for v in d.representative_point().coords[0]]))
        m = g.difference(u)
        n = N.query(b, 'intersects')
        if len(n): m = m.difference(shapely.union_all([neutral[j].intersection(b) for j in n]).buffer(1e-4))
        miss += km2(m)
        # buchi: terra scoperta più larga della tolleranza e circondata da province
        for q in polys(m.buffer(-tol * 1.6)):
            q = q.buffer(tol * 1.6); a = km2(q)
            if a > 3: hole += a; worst.append((round(-a, 1), [round(v, 2) for v in q.representative_point().coords[0]]))
    # schegge: pezzi molto sottili dentro la terra
    thin = 0
    for i, ps in enumerate(P):
        big = max(p.area for p in ps)
        thin += sum(1 for p in ps if p.area == big and 4 * math.pi * p.area / p.length ** 2 < .012)
    return dict(sha1=sha, provinces=len(P), polygons=len(allp), arcs=len(t['arcs']), vertices=int(sum(len(a) // 2 for a in t['arcs'])), arcsUsedMoreThanTwice=sum(v > 2 for v in use.values()), sharedArcs=sum(v == 2 for v in use.values()),
                invalid=len(bad), landKm2=round(sum(km2(p) for p in allp)), spillKm2=round(spill, 1), deepSpillKm2=round(deep, 2), uncoveredKm2=round(miss, 1), holesKm2=round(hole, 1), overlapKm2=round(over, 2), thinMainPieces=thin), sorted(worst, key=lambda t: -abs(t[0]))[:25]


def build():
    land = drawn_land()
    owned = shapely.union_all([g.buffer(1e-4) for g in pickle.load(open(WORK / 'final.pkl', 'rb'))['geoms']])
    neutral = [q for q in polys(land) if not owned.intersects(q)]  # isole senza provincia
    neutral += [shapely.make_valid(shape(f['geometry'])) for f in load_ne('ne_10m_admin_1_states_provinces') if f['properties']['adm0_a3'] in DROP or (f['properties']['name_it'] or f['properties']['name']) in DROP_UNITS]
    out = {}
    for n, tol in (('topology.json', .022), ('topology-hi.json', .0035)):
        out[n], w = check(n, tol, land, neutral); print(n, json.dumps(out[n], indent=1))
        print('  punti peggiori (km², posizione; negativo = scoperto):', w)
    out['neutralIslands'] = len(neutral)
    REPORT.write_text(json.dumps(out, indent=1) + '\n')


if __name__ == '__main__': build()
