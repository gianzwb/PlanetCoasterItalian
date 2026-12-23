import { deriveCities } from '@gd/shared/testing';
import type { NationStatic, NationTier, ProvinceStatic, ResourceId, Terrain, WorldData } from '@gd/shared';
import { BLOCS } from '../../src/systems/geopolitics.ts';

/** Mondo sintetico grande (~170 nazioni con sigle reali, griglia di province) per prove di durata e prestazioni. */
export function createBigWorld(): WorldData {
  const ids = [...new Set(BLOCS.flatMap((b) => b.members))], W = 45, provinces: ProvinceStatic[] = [], nations: NationStatic[] = [];
  const res: ResourceId[] = ['food', 'oil', 'materials', 'electronics', 'rareEarths', 'money', 'food', 'materials', 'manpower'], terr: Terrain[] = ['plains', 'forest', 'hills', 'mountains', 'desert', 'urban', 'swamp'];
  const nodes: WorldData['nav']['nodes'] = [];
  const cells: string[] = [];
  ids.forEach((id, i) => {
    const tier = (['USA', 'CHN', 'RUS'].includes(id) ? 1 : i % 9 === 2 ? 2 : i % 4 === 1 ? 3 : i % 3 === 0 ? 5 : 4) as NationTier, count = [0, 24, 12, 8, 6, 2][tier]!;
    const own: string[] = [];
    for (let k = 0; k < count; k++) {
      const index = provinces.length, pid = `${id}-${String(k + 1).padStart(2, '0')}`, pos: [number, number] = [(index % W) * 4 - 90, Math.floor(index / W) * 3 - 50], coastal = index % 5 === 0;
      const landNode = nodes.length; nodes.push({ id: landNode, pos, kind: 'land', provinceId: pid });
      const p: ProvinceStatic = {
        id: pid, index, nationId: id, name: pid, cityName: `Città ${pid}`, cityIds: [], center: pos, label: pos, bbox: [pos[0] - 1, pos[1] - 1, pos[0] + 1, pos[1] + 1], area: 30000, population: (k ? 1.5e6 : 5e6) * (6 - tier) / 2, terrain: terr[index % terr.length]!,
        isCapital: k === 0, isCity: k === 0 || k % 3 !== 2, cityTier: k === 0 ? (tier <= 3 ? 3 : 2) : k % 3 === 2 ? 0 : k % 4 === 0 ? 2 : 1, coastal, resource: res[(index * 7) % res.length]!, victoryPoints: k === 0 ? 10 : 3, adjacent: [], landNode, hasAirport: k < 3,
      };
      if (coastal) { p.portNode = nodes.length; nodes.push({ id: nodes.length, pos, kind: 'port', provinceId: pid }); }
      provinces.push(p); own.push(pid); cells.push(pid);
    }
    nations.push({ id, iso2: 'xx', name: id, nameEn: id, color: '#888888', continent: 'europe', tier, population: 1e7, gdp: [0, 2e7, 2.5e6, 5e5, 8e4, 5e3][tier]!, capitalProvinceId: own[0]!, provinceIds: own, center: [0, 0], bbox: [0, 0, 1, 1] });
  });
  provinces.forEach((p, i) => { for (const j of [i - 1, i + 1, i - W, i + W]) if (cells[j]) p.adjacent.push(cells[j]!); });
  return { version: 1, nations, provinces, cities: deriveCities(provinces), nav: { nodes, edges: [] } };
}
