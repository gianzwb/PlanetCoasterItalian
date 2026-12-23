# Stato del progetto

## Funziona ed è stato provato
| Area | Verifica |
|---|---|
| Mappa: 186 nazioni, 1.286 province, confini reali, 4 livelli di dettaglio, nebbia di guerra | test sui dati, ispezione visiva, e2e |
| Movimento su strade, imbarco nei porti, rotte navali e canali, voli entro l'autonomia | test unitari, simulazioni di 45–60 giorni |
| Combattimento, artiglieria, raid, conquista, IA militare | test unitari, e2e (guerra Italia–Austria giocata dall'interfaccia) |
| Economia, costruzioni, produzione, ricerca, borsa, morale, eventi, giornale | test unitari, e2e, simulazioni |
| Diplomazia, trattati, coalizioni, paci negoziate, IA diplomatica | test unitari, simulazioni |
| Salvataggi (IndexedDB), ripresa identica dopo la ricarica | test, e2e |
| Interfaccia a 1440×900, 390×844, 360×740, 844×390 | e2e: niente debordi, bersagli ≥ 40 px, console pulita |
| Server REST + WebSocket con sessioni persistenti, SQLite e PostgreSQL | test di integrazione |
| Audio sintetizzato (28 suoni, musica, mare) | segnale misurato; **non** ascoltato da una persona |

## Manca o non è stato verificato
- **Multiplayer online**: il protocollo e le sessioni persistenti ci sono; mancano inviti, sala d'attesa e più giocatori nella stessa partita. L'interfaccia usa il motore locale.
- **Fluidità su dispositivi reali**: provato solo con rendering software, senza GPU. Pizzico e trascinamento non provati su un telefono vero.
- **Bilanciamento**: misurato con simulazioni, non con giocatori. Un giocatore passivo attaccato da una grande potenza viene sconfitto.
- **IA e nebbia di guerra**: l'IA valuta la forza terrestre nemica senza il limite della nebbia.
- **Docker**: file scritti ma immagine mai costruita (nessun demone disponibile).
- **Pipeline cartografica**: ogni passo è stato eseguito, ma mai tutta di seguito da cache vuota.
- **Mappa**: popolazione e PIL sono stime di gioco; alcuni confini provinciali sono sintetici; tra le tessere può vedersi una linea sottile allo zoom 9–10. Le scelte territoriali sono in `docs/MAP.md`.
- **Solo italiano**: testi non ancora predisposti per altre lingue.
