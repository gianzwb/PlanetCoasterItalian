"""Mosaico DEM (Web Mercator z7) e griglie di analisi a 1/30°: quota, rilievo, copertura del suolo, terra/mare."""
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image
import rasterio, rasterio.enums, rasterio.features, rasterio.transform
from shapely.geometry import shape
from common import *

Image.MAX_IMAGE_PIXELS = None
MW, MH = 128 * 256, DEM_ROWS * 256
MERC = WORK / 'dem_merc.npy'


def _col(x):
    out = np.zeros((MH, 256), np.float32)
    for y in range(DEM_ROWS):
        a = np.asarray(Image.open(DEM / '7' / f'{x}_{y}.png').convert('RGB'), np.float32)
        out[y * 256:(y + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    return x, out


def mosaic():
    if MERC.exists():
        return
    m = np.lib.format.open_memmap(str(MERC) + '.part', 'w+', np.float32, (MH, MW))
    with ProcessPoolExecutor() as ex:
        for x, c in ex.map(_col, range(128)):
            m[:, x * 256:(x + 1) * 256] = c
    m.flush()
    os.replace(str(MERC) + '.part', MERC)


TR = rasterio.transform.from_origin(-180, 90, 1 / RES, 1 / RES)


def equirect():
    if (WORK / 'elev.npy').exists():
        return
    m = np.load(MERC, mmap_mode='r')
    elev = np.zeros((GH, GW), np.float32)
    rough = np.zeros((GH, GW), np.float32)
    lat = 90 - (np.arange(GH) + 0.5) / RES
    s = np.sin(np.radians(np.clip(lat, -85.05, 85.05)))
    yy = (0.5 - np.log((1 + s) / (1 - s)) / (4 * np.pi)) * MW
    x0 = ((np.arange(GW * 3) + 0.5) / 3 / GW * MW).astype(int) % MW
    for r in range(GH):
        y = yy[r]
        if y >= MH - 2:
            break
        h = max(1.0, (yy[min(GH - 1, r + 1)] - yy[max(0, r - 1)]) / 2)
        ys = np.clip(np.linspace(y - h / 2, y + h / 2, 4).astype(int), 0, MH - 1)
        b = np.stack([m[q][x0] for q in ys]).reshape(4, GW, 3)
        elev[r] = b.mean((0, 2))
        rough[r] = b.max((0, 2)) - b.min((0, 2))
    np.save(WORK / 'elev.npy', elev)
    np.save(WORK / 'rough.npy', rough)


def landmask():
    if (WORK / 'land.npy').exists():
        return
    geoms = [shape(f['geometry']) for n in ('ne_10m_land', 'ne_10m_minor_islands') for f in load_ne(n)]
    land = rasterio.features.rasterize(((g, 1) for g in geoms), (GH, GW), transform=TR, dtype='uint8')
    lakes = [shape(f['geometry']) for f in load_ne('ne_10m_lakes') if f['geometry'] and (f['properties']['scalerank'] or 0) <= 4]
    lk = rasterio.features.rasterize(((g, 1) for g in lakes), (GH, GW), transform=TR, dtype='uint8')
    np.save(WORK / 'land.npy', land)
    np.save(WORK / 'lake.npy', lk)


def landcover():
    """Colori di NE2 senza rilievo, ridotti alla griglia di analisi."""
    if (WORK / 'ne2.npy').exists():
        return
    p = next((RASTER / 'lc').glob('*.tif'))
    with rasterio.open(p) as ds:
        a = ds.read(out_shape=(3, GH, GW), resampling=rasterio.enums.Resampling.average)
    np.save(WORK / 'ne2.npy', a.astype(np.uint8))


def build():
    WORK.mkdir(parents=True, exist_ok=True)
    mosaic(); equirect(); landmask(); landcover()


if __name__ == '__main__':
    build()
