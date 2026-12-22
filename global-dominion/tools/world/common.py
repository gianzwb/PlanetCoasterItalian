"""Percorsi, sorgenti e utilità comuni della pipeline cartografica."""
from __future__ import annotations
import json, math, os, subprocess, zipfile
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / '.cache'
NE = CACHE / 'ne'
RASTER = CACHE / 'raster'
DEM = CACHE / 'dem'
WORK = CACHE / 'work'
OUT = ROOT / 'apps/client/public/world'

NE_BASE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson'
NE_LAYERS = [
    'ne_10m_admin_1_states_provinces', 'ne_10m_admin_0_countries', 'ne_10m_populated_places', 'ne_10m_roads', 'ne_10m_railroads',
    'ne_10m_airports', 'ne_10m_ports', 'ne_10m_rivers_lake_centerlines', 'ne_10m_lakes', 'ne_10m_urban_areas', 'ne_10m_land',
    'ne_10m_minor_islands', 'ne_10m_glaciated_areas', 'ne_10m_geography_regions_polys', 'ne_10m_geography_marine_polys',
    'ne_10m_geography_regions_elevation_points', 'ne_50m_rivers_lake_centerlines',
]
RASTERS = {'lcsr': 'https://naturalearth.s3.amazonaws.com/10m_raster/NE2_HR_LC_SR_W.zip',
           'lc': 'https://naturalearth.s3.amazonaws.com/10m_raster/NE2_HR_LC.zip'}
DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/7/{x}/{y}.png'
DEM_Z, DEM_ROWS = 7, 93  # righe 0..92: fino a ~61°S

# Griglia di analisi equirettangolare: 1/30° (~3,7 km)
RES = 30
GW, GH = 360 * RES, 180 * RES


def load_ne(name: str):
    with open(NE / f'{name}.geojson', encoding='utf-8') as f:
        return json.load(f)['features']


def curl(url: str, dest: Path):
    if dest.exists() and dest.stat().st_size > 0:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + '.part')
    subprocess.run(['curl', '-sSfL', '--retry', '4', '-o', str(tmp), url], check=True)
    os.replace(tmp, dest)


def download():
    """Scarica tutte le sorgenti (riusa la cache)."""
    for n in NE_LAYERS:
        curl(f'{NE_BASE}/{n}.geojson', NE / f'{n}.geojson')
    for k, u in RASTERS.items():
        z = RASTER / u.rsplit('/', 1)[1]
        curl(u, z)
        if not list((RASTER / k).glob('*.tif')):
            (RASTER / k).mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(z) as zf:
                for m in zf.infolist():
                    if m.filename.lower().endswith('.tif'):
                        m.filename = Path(m.filename).name
                        zf.extract(m, RASTER / k)
    d = DEM / '7'
    d.mkdir(parents=True, exist_ok=True)
    todo = [(x, y) for x in range(128) for y in range(DEM_ROWS) if not (d / f'{x}_{y}.png').exists()]
    if todo:
        lst = DEM / 'list.txt'
        lst.write_text(''.join(f'url="{DEM_URL.format(x=x, y=y)}"\noutput="{d}/{x}_{y}.png"\n' for x, y in todo))
        subprocess.run(['curl', '-sSf', '--retry', '4', '--parallel', '--parallel-max', '32', '-K', str(lst)], check=True)


R = 6371.0


def hav(a, b):
    la1, la2 = math.radians(a[1]), math.radians(b[1])
    dla, dlo = la2 - la1, math.radians(b[0] - a[0])
    s = math.sin(dla / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin(dlo / 2) ** 2
    return 2 * R * math.asin(min(1, math.sqrt(s)))


def line_km(p):
    return sum(hav(p[i - 1], p[i]) for i in range(1, len(p)))


def cell(lng, lat):
    """(riga, colonna) nella griglia di analisi."""
    return min(GH - 1, max(0, int((90 - lat) * RES))), int((lng + 180) * RES) % GW


def cell_ll(r, c):
    return (c + 0.5) / RES - 180, 90 - (r + 0.5) / RES


def rnd(p, n=3):
    return [round(p[0], n), round(p[1], n)]
