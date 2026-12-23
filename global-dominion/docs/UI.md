# Interfaccia (apps/client/src/ui)

La mappa è la protagonista: una barra in alto, una in basso, **un solo pannello alla volta**. Nessuna richiesta esterna, nessuna finestra nativa del browser.

## Struttura
| Cartella | Contenuto |
|---|---|
| `GameUI.tsx` | radice: schermo di caricamento, menu, partita; scorciatoie da tastiera; tabella `PANELS` (PanelId → componente) |
| `components/` | `Icon.tsx` (icone e simboli tattici originali), `kit.tsx` (pulsanti, costi, barre, schede, cursori, conferma), `Panel.tsx` (contenitore di ogni pannello), `VirtualList.tsx` |
| `hud/` | `TopBar`, `BottomBar`, `Overlays` (ordine in corso, conferma di guerra, notifiche, comandi mappa) |
| `menu/` | caricamento, titolo, scelta della nazione, schermata finale |
| `panels/` | un file per area di gioco |
| `lib/` | `format` (numeri, date, etichette italiane), `hooks`, `rules` (motivi di blocco), `ui` (preferenze e `ask()`), `tutorial` |

## Regole
- **Il motore decide.** `lib/rules.ts` ripete le condizioni solo per spiegare in anticipo perché un'azione è bloccata; ogni requisito viene dal catalogo (`UNITS[..].requires`, `BUILDINGS`). Se una regola cambia nel motore va aggiornata anche qui. Lo stesso vale per la curva della borsa in `panels/Market.tsx`.
- **Tre disposizioni** (`useLayout`): `desktop` (pannelli ai lati; province e armate a destra, il resto a sinistra), `side` (telefono orizzontale), `sheet` (foglio dal basso con maniglia: compatto, metà, intero). In `sheet` e `side` il pannello armata sparisce mentre si sceglie una destinazione.
- **Prestazioni.** Lo store si aggiorna circa 5 volte al secondo: selettori stretti, `useShallow` per gli oggetti, `useLive(ms)` solo in chi mostra tempi, `VirtualList` per gli elenchi lunghi.
- **Camera.** Mai `mapApi.flyTo` diretto: `focusOn`/`focusBox` (`lib/camera.ts`) centrano nella parte di mappa non coperta. Chi copre la mappa lo dichiara con `data-cover="left|right|top|bottom"`.
- **Suoni.** L'interfaccia non chiama mai `audio.play()`: ci pensa `startGameAudio()`.
- **Conferme.** `await ask({ title, body, confirm })`; mai `window.confirm`.
- **Colori** (`styles/index.css`, `@theme`): ambra = azione principale, rosso = ostile o mancanza, verde = positivo, azzurro = alleati e informazioni.

## Notifiche (`lib/notes.ts`, `lib/notify.ts`)
Nello stesso luogo resta solo l'evento più importante; lo stesso evento in luoghi diversi diventa una voce sola («3 province conquistate»). Un allarme non viene mai nascosto da una buona notizia. Massimo 3 su desktop, 2 su telefono sotto la barra superiore, 1 in fondo se il foglio è a tutta altezza. L'elenco completo resta in Altro › Eventi.

## `data-testid` per le prove
`menu-<continue|new|load|settings|help>`, `nation-search`, `nation-row-<ISO3>`, `nation-start`, `speed-<0|1|2|4|8>` (0 = pausa/riprendi), `speed-menu` (barra compatta sotto 1240 px: aprirlo prima di scegliere la velocità), `nav-<pannello>` (barra in basso e voci di «Altro»), `panel`, `panel-close`, `toast`, `order-<move|attack|patrol|stop|back|split|merge>`, `build-<edificio>` e `produce-<unità>` (presenti solo se l'azione è possibile o mancano solo risorse), `research-<tecnologia>` seleziona e `research-start` avvia, `market-row-<risorsa>`, `market-tab-<buy|sell>` sceglie il verso, `market-amount`, `market-<buy|sell>` conferma, `save-new`, `save-load-<id>`, `war-confirm`, `war-cancel`, `exit-menu`, `dialog-ok`, `dialog-cancel`.

## Aggiungere un pannello
1. Aggiungere l'id a `PanelId` nello store. 2. Scrivere il componente con `<Panel label title onClose>`. 3. Registrarlo in `PANELS`. 4. Aggiungere la voce in `MORE` (`panels/World.tsx`) o in `BottomBar`.

## Grafica (tools/assets)
Unità modellate e rese da codice originale (three.js): `node render.mjs cards|sprites [id,…]` scrive `public/units`. `flags.mjs` e `fonts.mjs` copiano bandiere e font con le rispettive licenze (in `public/flags/LICENSE.txt` e `public/fonts/*-OFL.txt`). La cartella ha un `package.json` proprio: `npm install --workspaces=false`.
