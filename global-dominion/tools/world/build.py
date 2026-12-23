#!/usr/bin/env python3
"""Pipeline cartografica completa: `python tools/world/build.py [passo…]`.

Passi: download rasters provinces nav world geo validate tiles glyphs (senza argomenti: tutti). Vedi docs/MAP.md.
"""
import importlib, sys, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import common

STEPS = {'download': (common.__name__, 'download'), 'rasters': ('rasters', 'build'), 'provinces': ('provinces', 'build'), 'nav': ('nav', 'build'),
         'world': ('export_world', 'build'), 'geo': ('export_geo', 'build'), 'validate': ('validate', 'build'), 'tiles': ('tiles', 'build'), 'glyphs': ('glyphs', 'build')}

if __name__ == '__main__':
    for s in sys.argv[1:] or STEPS:
        t = time.time(); print(f'── {s}')
        m, f = STEPS[s]; getattr(importlib.import_module(m), f)()
        print(f'   {time.time() - t:.0f} s')
