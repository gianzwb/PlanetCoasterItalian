# Global Dominion — architettura e contratti

Grand strategy in tempo reale, giocabile nel browser (desktop e smartphone). Interfaccia in **italiano**.

## Principi
1. **Motore puro e deterministico** (`packages/engine`): TypeScript senza DOM, senza `Date.now()` né `Math.random()` (usare `ctx.rng()`). Stato = JSON puro (`GameState`). Stesso seme + stessi comandi agli stessi tick = stesso stato.
2. **Un solo ingresso per le modifiche**: i `Command`. Li usano giocatore, IA e, in futuro, la rete. Nessuna scorciatoia per l'IA.
3. **Un solo protocollo** (`packages/shared/src/protocol.ts`), due trasporti: Web Worker (single player, predefinito, funziona da file statici) e WebSocket (`apps/server`). `GameSession` gira identica in entrambi.
4. **Passo fisso**: 1 tick = 2 minuti di gioco; 1x = 2 tick/s. Il rendering interpola tra gli aggiornamenti.
5. **Nebbia di guerra applicata dal motore**: il client riceve solo `ViewUpdate`, mai lo stato completo.
6. **Nessuna richiesta esterna a runtime**: dati, texture, font, suoni e icone sono file del progetto, caricati con percorsi relativi (`new URL('world/…', document.baseURI)`).
7. Dipendenze minime. Niente PostGIS: la geometria è statica e precalcolata; PostgreSQL serve ai salvataggi e alle sessioni.

## Flusso
```
tools/world ──► apps/client/public/world/{world.json, geo/*, tiles/*}
                          │
 UI ── Command ──► host ──► GameSession ──► GameEngine ──► sistemi (economia → militare)
 UI ◄─ store ◄── ViewUpdate ◄── ViewBuilder ◄──┘
```

## Cartelle e competenze (nessuno modifica file altrui: si chiede al proprietario o al leader)
| Percorso | Proprietario |
|---|---|
| `packages/shared/src/*` (contratti), `testing/`, `packages/engine/src/{core,host}`, `apps/client/src/{app,game/store,game/host,game/interaction,game/engine.worker}`, `apps/client/src/map/units`, `e2e/`, `docs/ARCHITECTURE.md`, `package.json` radice | **1 Leader** |
| `tools/world/`, `apps/client/public/world/`, `apps/client/src/map/` (tranne `units/`), `docs/MAP.md` | **2 Cartografia** |
| `packages/engine/src/military/`, `packages/engine/src/ai/military/`, `packages/shared/src/catalog/units.ts`, `packages/engine/test/military/`, `docs/MILITARY.md` | **3 Gameplay** |
| `apps/client/src/ui/`, `apps/client/src/styles/`, `apps/client/public/{units,flags,ui,fonts}/`, `tools/assets/`, `docs/UI.md` | **4 UI/UX** |
| `packages/engine/src/systems/`, `packages/engine/src/ai/economy/`, `packages/shared/src/catalog/{buildings,techs}.ts`, `packages/engine/test/systems/`, `apps/server/`, `apps/client/src/audio/`, `apps/client/src/game/saves.ts`, `docs/SYSTEMS.md` | **5 Backend** |

I tipi condivisi si possono **estendere** solo tramite il leader (messaggio), che li pubblica sul ramo d'integrazione.

Eccezione per il ciclo descritto in `docs/EVOLUZIONE.md`: `packages/engine/src/military/{air,fuel}.ts` e `planAir` (che esce da `orders.ts`) sono di **Backend**.

## Git
Ogni specialista lavora nel proprio worktree/ramo e committa spesso, solo sui propri percorsi. Il leader revisiona e fonde nel ramo d'integrazione `claude/dreamy-ptolemy-r4jk1s`. Per sincronizzarsi: `git merge claude/dreamy-ptolemy-r4jk1s`. Solo il leader fa push.

## Interfacce tra moduli
- `military/index.ts` esporta `militarySystems`, `militaryCommands`, `militaryQueries`, `spawnUnit`, `militaryView`, `militaryStrength`.
- `systems/index.ts` esporta `economySystems`, `economyCommands`, `provinceOutput`, `declareWar`.
- `core/helpers.ts`: relazioni, risorse, `unitLevel`, `captureProvince` (**unico** modo di cambiare proprietario; notifica `onProvinceCaptured`/`onNationDefeated`).
- Import tra `military` e `systems` solo tramite i rispettivi `index.ts`, e solo dentro funzioni (cicli ES sicuri).
- `init()` di ogni sistema prepara la nuova partita: `systems` → risorse, edifici, prezzi, relazioni, personalità; `military` → eserciti iniziali.

### Ripartizione di effetti comuni
| Effetto | Chi |
|---|---|
| Produzione completata → `spawnUnit` | systems |
| Mantenimento unità (denaro, cibo, petrolio) | systems, leggendo `state.armies` |
| Danni alle province (`buildingDamage`), conquista, `stats` militari | military |
| Morale, rivolte, saccheggio, punti vittoria, vittoria/sconfitta, sconfitta di nazioni | systems (`onProvinceCaptured`, `daily`) |
| Velocità su strada con `infrastructure`, difesa con `bunker`, cura con `hospital` | military legge `province.buildings` |
| IA: produzione, costruzioni, ricerca, mercato, diplomazia | systems (`ai/economy`) |
| IA: movimenti, attacchi, difesa, scelta dei fronti | military (`ai/military`) |

L'IA economica legge da `state.ai[nation].wantUnits` (`UnitTypeId[]`, scritto dall'IA militare) le unità desiderate.

## Dati geografici
- `world/world.json` = `WorldData`. Coordinate a 3–4 decimali, obiettivo < 4 MB.
- `world/geo/*.geojson`: il feature `id` numerico delle province coincide con `ProvinceStatic.index`; proprietà `{ id, nation }`. Il colore politico deriva dal **proprietario attuale** (`provinces[id].owner`) via feature-state.
- Ogni arco di navigazione ha geometria reale; i tratti di terra non attraversano il mare, quelli di mare non attraversano la terra.

## Sprite delle unità (4 → 1)
- `units/cards/<unitTypeId>.webp` — immagine 3/4 su sfondo trasparente, 480×300.
- `units/sprites.webp` + `units/sprites.json` — vista tattica dall'alto inclinata, 8 direzioni (0=N, 1=NE … 7=NO), celle 128×128: `{ "cell": 128, "cols": n, "units": { "<unitTypeId>": [x0, y0] } }` con le 8 direzioni consecutive in orizzontale a partire da x0 (indici di cella).
- `flags/<iso2>.svg` — bandiere.

## Direzione visiva
Riferimento d'esperienza: Conflict of Nations. Mappa dipinta, realistica, un po' desaturata, con rilievo ombreggiato e tinta politica leggera; mare blu-petrolio profondo. Interfaccia da sala operativa: superfici antracite/ardesia opache, bordi sottili, accento ambra per le azioni e rosso per l'ostile, testo chiaro, cifre tabulari. Barra superiore e inferiore sottili, un solo pannello contestuale alla volta, bersagli tattili ≥ 44 px. Codice, grafica e testi originali.

## Verifica
`npm run typecheck`, `npm test`, `npm run build`, `npm run e2e` (Playwright). Una funzione è completa solo dopo essere stata provata; ciò che manca va in `docs/STATUS.md`.
