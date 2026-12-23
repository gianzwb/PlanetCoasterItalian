"""Città: entità distinte dalle province. Selezione dai luoghi abitati NE, estensione dalle aree urbane."""
from collections import defaultdict
import numpy as np
import shapely
from shapely.geometry import shape, Point
from common import *


def threshold(pop):
    """Popolazione minima di una città: 200 000 abitanti, meno nei Paesi piccoli."""
    return min(200_000, max(25_000, .010 * pop))


def pick(places, cinfo, attach):
    """Indici dei luoghi che sono città. I sobborghi di una metropoli non fanno città a sé."""
    cand = []
    for k, q in enumerate(places):
        n = attach.get(q['a3'], q['a3']); c = cinfo.get(n) or cinfo.get(q['a3'])
        if q['cap'] or (c and q['pop'] >= threshold(float(c['POP_EST'] or 1e6))): cand.append(k)
    cand.sort(key=lambda k: (not places[k]['cap'], -places[k]['pop']))
    out, grid = [], defaultdict(list)
    for k in cand:
        q = places[k]; gx, gy = int(q['x'] // 1), int(q['y'] // 1); near = False
        w = 1 + int(.4 / max(.1, math.cos(math.radians(q['y']))))
        for a in range(gx - w, gx + w + 1):
            for b in (gy - 1, gy, gy + 1):
                for j in grid[a, b]:
                    o = places[j]; d = hav((q['x'], q['y']), (o['x'], o['y']))
                    if d < 14 or (d < 38 and q['pop'] < .16 * o['pop']): near = True
        if near and not q['cap']: continue
        out.append(k); grid[gx, gy].append(k)
    return out


def urban_shapes(places, chosen):
    """Area urbana NE di ogni città: il poligono che la contiene o il più vicino entro 7 km; ogni poligono va a una sola città, la più popolosa."""
    U = [(shape(f['geometry']), float(f['properties']['area_sqkm'] or 0)) for f in load_ne('ne_10m_urban_areas') if f['geometry']]
    tree = shapely.STRtree([u[0] for u in U]); taken = {}; out = {}
    for k in sorted(chosen, key=lambda k: -places[k]['pop']):
        q = places[k]; p = Point(q['x'], q['y'])
        hits = sorted((U[i][0].distance(p), -U[i][1], int(i)) for i in tree.query(p.buffer(.065)))
        for d, _, i in hits:
            if d > .065: break
            if i not in taken: taken[i] = k; out[k] = (i, U[i][1]); break
    return out, U


def fallback_area(pop): return max(6, round(pop / 4200))
