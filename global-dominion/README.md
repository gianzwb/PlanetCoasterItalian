# Global Dominion

Strategia geopolitica e militare in tempo reale, per browser (desktop e smartphone). 186 nazioni, 2.625 province e 2.235 città su confini reali, 36 tipi di unità, economia, ricerca, diplomazia e IA.

## Avvio
    npm install
    npm run dev              # http://localhost:5173

| Comando | Cosa fa |
|---|---|
| `npm run build` | build statica in `apps/client/dist`, pubblicabile in qualunque sottocartella |
| `npm run build:packed` | come sopra in `dist-packed`, con poche centinaia di file |
| `npm test` / `npm run typecheck` | test unitari e d'integrazione / tipi |
| `npm run build && npm run e2e` | partita completa giocata in Chromium (serve Playwright) |
| `npm run server` | server opzionale: salvataggi e sessioni persistenti (SQLite, o PostgreSQL con `DATABASE_URL`) |

## Comandi di gioco
Spazio pausa · 1–4 velocità · M muovi · A attacca · P pattuglia · S ferma · Maiusc+trascina selezione multipla · Esc annulla.

## Documentazione
[Architettura](docs/ARCHITECTURE.md) · [Mappa](docs/MAP.md) · [Forze armate](docs/MILITARY.md) · [Sistemi e server](docs/SYSTEMS.md) · [Interfaccia](docs/UI.md) · [Stato e limiti](docs/STATUS.md)

## Crediti
Dati geografici: Natural Earth (pubblico dominio). Rilievo: Terrain Tiles (Mapzen, NASA SRTM, USGS, ETOPO1, GMTED2010, EU-DEM). Bandiere: flag-icons (MIT). Font: Barlow (OFL). Modelli dei mezzi, icone, suoni e codice sono originali.
