import { UNITS, type UnitCategory, type UnitTypeId } from '@gd/shared';
import { flagUrl } from '../../app/packed.ts';

interface SpriteMeta { cell: number; cols: number; units: Partial<Record<UnitTypeId, [number, number]>> }
const url = (p: string) => new URL(p, document.baseURI).href;

let sheet: CanvasImageSource | null = null;
let meta: SpriteMeta | null = null;
let requested = false;
/** Carica l'atlante degli sprite una sola volta; `onReady` richiede un ridisegno. */
export function loadSprites(onReady: () => void): void {
  if (requested) return;
  requested = true;
  void fetch(url('units/sprites.json')).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((m: SpriteMeta) => {
    const img = new Image();
    img.onload = () => { sheet = brightenInfantry(img, m); meta = m; onReady(); };
    img.src = url('units/sprites.webp');
  }).catch(() => { requested = false; }); // senza atlante si usano i simboli
}
/** Alla scala della mappa i soldati sono una macchia scura: ingranditi e schiariti una volta sola, al caricamento. */
function brightenInfantry(img: HTMLImageElement, m: SpriteMeta): CanvasImageSource {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const g = c.getContext('2d');
  if (!g) return img;
  g.drawImage(img, 0, 0);
  for (const [id, cell] of Object.entries(m.units) as [UnitTypeId, [number, number]][]) {
    if (UNITS[id].category !== 'infantry' || id === 'mech_infantry') continue;
    for (let d = 0; d < 8; d++) {
      const n = m.cell, x = (cell[0] + d) * n, y = cell[1] * n, grow = id === 'infantry' || id === 'special_forces' ? 0.1 : 0;
      g.clearRect(x, y, n, n);
      g.filter = 'brightness(1.32) saturate(0.85)';
      g.drawImage(img, x + n * grow, y + n * grow, n * (1 - 2 * grow), n * (1 - 2 * grow), x, y, n, n);
      g.filter = 'none';
    }
  }
  return c;
}
/** Disegna lo sprite centrato in (x,y); false se non disponibile. */
export function drawSprite(g: CanvasRenderingContext2D, type: UnitTypeId, heading: number, x: number, y: number, size: number): boolean {
  const origin = meta?.units[type];
  if (!sheet || !meta || !origin) return false;
  const h = ((heading % 360) + 360) % 360, near = Math.round(h / 45), dir = near % 8;
  // l'atlante ha 8 direzioni: lo scarto (al più 22,5°) si ottiene ruotando, così le virate sono continue
  const rest = UNITS[type].category === 'infantry' ? 0 : ((h - near * 45) * Math.PI) / 180;
  g.save(); g.translate(x, y); if (rest) g.rotate(rest * 0.85);
  g.drawImage(sheet, (origin[0] + dir) * meta.cell, origin[1] * meta.cell, meta.cell, meta.cell, -size / 2, -size / 2, size, size);
  g.restore();
  return true;
}

const flags = new Map<string, HTMLCanvasElement | null>();
/** Bandiera rasterizzata 36×27, null finché non è pronta. */
export function flagBitmap(iso2: string, onReady: () => void): HTMLCanvasElement | null {
  const hit = flags.get(iso2);
  if (hit !== undefined) return hit;
  flags.set(iso2, null);
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = 36; c.height = 27;
    c.getContext('2d')!.drawImage(img, 0, 0, 36, 27);
    flags.set(iso2, c);
    onReady();
  };
  img.src = flagUrl(iso2);
  return null;
}

/** Simbolo tattico per categoria, in stile cartografia militare, dentro un riquadro w×h centrato in (x,y). */
export function drawSymbol(g: CanvasRenderingContext2D, type: UnitTypeId | null, x: number, y: number, w: number, h: number): void {
  const c: UnitCategory | null = type ? UNITS[type].category : null;
  const l = x - w / 2, r = x + w / 2, t = y - h / 2, b = y + h / 2;
  g.beginPath();
  switch (c) {
    case 'infantry': g.moveTo(l, t); g.lineTo(r, b); g.moveTo(r, t); g.lineTo(l, b); break;
    case 'armor': g.ellipse(x, y, w * 0.4, h * 0.3, 0, 0, Math.PI * 2); break;
    case 'support': g.arc(x, y, h * 0.22, 0, Math.PI * 2); g.fill(); break;
    case 'helicopter': g.moveTo(l + 2, t + 2); g.lineTo(r - 2, b - 2); g.lineTo(r - 2, t + 2); g.lineTo(l + 2, b - 2); g.closePath(); break;
    case 'aircraft': g.moveTo(x, t + 1); g.lineTo(x, b - 1); g.moveTo(l + 1, y + 1); g.lineTo(x, y - 2); g.lineTo(r - 1, y + 1); break;
    case 'drone': g.moveTo(l + 1, t + 2); g.lineTo(x, b - 2); g.lineTo(r - 1, t + 2); break;
    case 'ship': g.moveTo(l + 1, y); g.lineTo(r - 1, y); g.lineTo(r - 4, b - 1); g.lineTo(l + 4, b - 1); g.closePath(); g.moveTo(x, y); g.lineTo(x, t + 1); break;
    case 'submarine': g.ellipse(x, y + 1, w * 0.42, h * 0.22, 0, 0, Math.PI * 2); g.moveTo(x, y - 2); g.lineTo(x, t + 1); break;
    default: g.font = `700 ${h}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', x, y + 1); return;
  }
  g.stroke();
}
