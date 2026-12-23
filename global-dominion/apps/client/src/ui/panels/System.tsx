import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AUDIO_CHANNELS, audio, type AudioChannel } from '../../audio/index.ts';
import { deleteSave, listSaves, readSave, serverAvailable, serverUrl, setServerSync, writeSave } from '../../game/saves.ts';
import { DEFAULT_STRATEGIC, useGame, type MapStyle } from '../../game/store.ts';
import { usable } from '../lib/format.ts';
import { LOOK } from '../hud/MapLook.tsx';
import { tickToDay, type SaveMeta } from '@gd/shared';
import { STEPS, useSteps } from '../lib/tutorial.ts';
import { ask, useUi, type NotifyLevel, type Prefs } from '../lib/ui.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { Btn, Empty, Flag, H, IconBtn, Range, Segmented, Tabs, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';

/** Stessi pannelli dal menu iniziale e dentro la partita: cambia solo dove si torna. */
function useHost() {
  const playing = useGame((s) => s.phase === 'playing'), setMenu = useUi((s) => s.setMenu);
  return { playing, close: () => (playing ? useGame.getState().openPanel(null) : setMenu('title')), back: () => (playing ? useGame.getState().openPanel('more') : setMenu('title')) };
}
const say = (title: string, severity: 'good' | 'warning' = 'good', body?: string) => useGame.getState().toast({ severity, title, body });
const message = (e: unknown) => (e instanceof Error ? e.message : 'Operazione non riuscita.');
const when = (ms: number) => new Date(ms).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export async function openSave(id: string): Promise<void> {
  try { const s = await readSave(id); if (!s) throw new Error('Il salvataggio non esiste più.'); useGame.getState().loadGame(s); } catch (e) { say('Caricamento non riuscito', 'warning', message(e)); }
}
export function SavesPanel() {
  const { playing, close, back } = useHost(), [list, setList] = useState<SaveMeta[] | null>(null), [busy, setBusy] = useState(false), nation = useGame((s) => s.nationById[s.playerNationId ?? '']), day = useGame((s) => tickToDay(s.tick)), by = useGame((s) => s.nationById), [name, setName] = useState('');
  const refresh = useCallback(() => { listSaves().then(setList, (e) => { setList([]); say('Archivio non disponibile', 'warning', message(e)); }); }, []);
  useEffect(refresh, [refresh]);
  const label = name.trim() || `${nation?.name ?? 'Partita'}, giorno ${day}`;
  const save = async (over?: SaveMeta) => {
    if (busy || (over && !(await ask({ title: 'Sovrascrivere il salvataggio?', body: `«${over.name}» verrà sostituito dalla partita in corso.`, confirm: 'Sovrascrivi', danger: true })))) return;
    setBusy(true);
    try { const s = await useGame.getState().requestSave(over?.name ?? label, false); await writeSave(over ? { ...s, meta: { ...s.meta, id: over.id } } : s); setName(''); say('Partita salvata'); } catch (e) { say('Salvataggio non riuscito', 'warning', message(e)); }
    setBusy(false); refresh();
  };
  const load = async (m: SaveMeta) => { if (busy || (playing && !(await ask({ title: 'Caricare questa partita?', body: 'I progressi non salvati della partita in corso andranno persi.', confirm: 'Carica', danger: true })))) return; setBusy(true); await openSave(m.id); setBusy(false); };
  const drop = async (m: SaveMeta) => { if (await ask({ title: 'Eliminare il salvataggio?', body: `«${m.name}» non potrà essere recuperato.`, confirm: 'Elimina', danger: true })) { await deleteSave(m.id).catch((e) => say('Eliminazione non riuscita', 'warning', message(e))); refresh(); } };
  return (
    <Panel label="Salvataggi" title={playing ? 'Salvataggi' : 'Carica partita'} icon="saves" width={440} sheet="full" onClose={close} onBack={back} bodyClass="pb-3"
      tabs={playing && <form className="flex flex-none gap-2 border-b border-line p-2" onSubmit={(e) => { e.preventDefault(); void save(); }}><input className="field flex-1" maxLength={48} value={name} onChange={(e) => setName(e.target.value)} placeholder={label} aria-label="Nome del salvataggio" /><button type="submit" data-testid="save-new" className="btn btn-primary" disabled={busy}>Salva</button></form>}>
      {!list ? <p className="px-3 py-6 text-center text-dim">Lettura dell’archivio</p> : list.length ? <ul className="divide-y divide-line/60">{list.map((m) => <li key={m.id} className="flex items-center gap-3 py-2 pl-3 pr-1"><Flag iso2={by[m.nationId]?.iso2} w={36} /><button type="button" title={by[m.nationId]?.name} disabled={busy || !usable(m)} onClick={() => void load(m)} className="min-w-0 flex-1 text-left enabled:hover:text-amber2"><span className="block truncate font-medium">{m.name}</span><span className="block truncate text-[0.84rem] text-dim">Giorno {m.day} · {when(m.savedAt)}</span>{!usable(m) && <span className="block text-[0.84rem] leading-tight text-amber2">Versione precedente, non apribile</span>}</button>
        <Btn data-testid={`save-load-${m.id}`} disabled={busy || !usable(m)} onClick={() => void load(m)}>Carica</Btn>{playing && !m.auto && <IconBtn icon="saves" size={17} label="Sovrascrivi" disabled={busy || !usable(m)} onClick={() => void save(m)} />}<IconBtn icon="trash" size={17} label="Elimina" onClick={() => void drop(m)} /></li>)}</ul>
        : <Empty icon="saves">{playing ? 'Nessun salvataggio. Dai un nome alla partita e premi Salva.' : 'Nessun salvataggio su questo dispositivo.'}</Empty>}
    </Panel>
  );
}

const CHANNEL: Record<AudioChannel, { name: string; icon: IconName }> = { master: { name: 'Volume generale', icon: 'sound' }, music: { name: 'Musica', icon: 'play' }, ambience: { name: 'Ambiente', icon: 'anchor' }, effects: { name: 'Effetti militari', icon: 'battle' }, interface: { name: 'Interfaccia', icon: 'info' } };
function Volume({ c, muted }: { c: AudioChannel; muted: boolean }) {
  const [v, setV] = useState(() => Math.round(audio.getVolume(c) * 100));
  return <div className="grid grid-cols-[8.5rem_1fr_2.75rem] items-center gap-3"><span className="flex items-center gap-2"><Icon name={CHANNEL[c].icon} size={16} className="text-dim" />{CHANNEL[c].name}</span><Range label={CHANNEL[c].name} max={100} step={5} value={v} disabled={muted} onChange={(x) => { setV(x); audio.setVolume(c, x / 100); }} /><span className="num text-right text-dim">{v}%</span></div>;
}
function Switch({ on, onChange, label, hint, disabled }: { on: boolean; onChange(v: boolean): void; label: string; hint?: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} className="row-hit -mx-3 flex min-h-11 w-[calc(100%+1.5rem)] items-center gap-3 px-3 py-1.5 text-left disabled:opacity-50"><span className="min-w-0 flex-1"><span className="block font-medium">{label}</span>{hint && <span className="block text-[0.84rem] leading-snug text-dim">{hint}</span>}</span><span className={cx('relative h-5 w-10 flex-none border transition-colors', on ? 'border-amber2 bg-amber' : 'border-line2 bg-ink')}><i className={cx('absolute top-0.5 h-3.5 w-4 transition-[left]', on ? 'left-5 bg-[#1b1303]' : 'left-0.5 bg-dim')} /></span></button>;
}
export function SettingsPanel() {
  const { close, back } = useHost(), prefs = useUi((s) => s.prefs), setPrefs = useUi((s) => s.setPrefs), [muted, setMuted] = useState(audio.muted), [sync, setSync] = useState(() => serverUrl() !== null), [server, setServer] = useState<'?' | 'ok' | 'off'>('?');
  useEffect(() => { if (!sync) return; let on = true; setServer('?'); void serverAvailable().then((ok) => { if (on) setServer(ok ? 'ok' : 'off'); }); return () => { on = false; }; }, [sync]);
  const set = <K extends keyof Prefs>(k: K) => (v: Prefs[K]) => setPrefs({ [k]: v } as Partial<Prefs>);
  return (
    <Panel label="Impostazioni" title="Impostazioni" icon="settings" width={440} sheet="full" onClose={close} onBack={back}>
      <H>Audio</H><Switch label="Audio attivo" on={!muted} onChange={(v) => { audio.setMuted(!v); setMuted(!v); }} />{AUDIO_CHANNELS.map((c) => <Volume key={c} c={c} muted={muted} />)}
      <MapLook />
      <H>Interfaccia</H>
      <div className="flex items-center justify-between gap-3 py-1"><span className="font-medium">Dimensione del testo</span><Segmented className="w-52" label="Dimensione del testo" value={prefs.scale} onChange={set('scale')} options={[{ id: 0.9, label: 'Piccola' }, { id: 1, label: 'Media' }, { id: 1.15, label: 'Grande' }]} /></div>
      <Switch label="Riduci animazioni" on={prefs.reduceMotion} onChange={set('reduceMotion')} /><Switch label="Mostra i primi passi" hint="Un suggerimento alla volta durante la partita." on={prefs.tutorial} onChange={set('tutorial')} />
      <H>Notifiche</H><Segmented<NotifyLevel> label="Notifiche" value={prefs.notify} onChange={set('notify')} options={[{ id: 'all', label: 'Tutte' }, { id: 'important', label: 'Importanti' }, { id: 'none', label: 'Nessuna' }]} />
      <Switch label="Pausa sugli allarmi" hint="A velocità superiore a 1× il tempo si ferma se ti dichiarano guerra o perdi una provincia." on={prefs.pauseOnDanger} onChange={set('pauseOnDanger')} />
      <H>Salvataggi</H><Switch label="Copia sul server" hint={sync ? (server === 'ok' ? 'Server raggiungibile: i salvataggi vengono copiati anche lì.' : server === 'off' ? 'Server non raggiungibile: i salvataggi restano su questo dispositivo.' : 'Verifica del server.') : 'Facoltativa. Senza, i salvataggi restano su questo dispositivo.'} on={sync} onChange={(v) => { setServerSync(v); setSync(v); }} />
    </Panel>
  );
}

/** Colori della mappa: politica o strategica, con tinte a scelta. */
function MapLook() {
  const style = useGame((s) => s.mapStyle), c = useGame((s) => s.strategicColors), setStyle = useGame((s) => s.setMapStyle), set = useGame((s) => s.setStrategicColors), custom = JSON.stringify(c) !== JSON.stringify(DEFAULT_STRATEGIC);
  return <>
    <H>Mappa</H>
    <Segmented<MapStyle> label="Colori della mappa" testid="look" value={style} onChange={setStyle} options={[{ id: 'political', label: 'Politica' }, { id: 'strategic', label: 'Strategica' }]} />
    <p className="mt-1 text-[0.84rem] leading-snug text-dim">{style === 'political' ? 'Ogni nazione ha il proprio colore.' : 'I territori hanno il colore del loro rapporto con te.'}</p>
    <h4 className="mt-3 font-medium">Colori della mappa strategica</h4>
    <Switch label="Usa il colore nazionale" hint="Per il tuo territorio, al posto del colore qui sotto." on={c.ownNational} onChange={(v) => set({ ownNational: v })} />
    <ul className="grid grid-cols-2 gap-x-4">{LOOK.map((l) => { const off = l.key === 'own' && c.ownNational; return <li key={l.key}><label className={cx('flex min-h-11 items-center gap-2.5', off ? 'opacity-45' : 'cursor-pointer')} title={l.hint}><input type="color" className="swatch" data-testid={`color-${l.key}`} disabled={off} value={c[l.key]} onChange={(e) => set({ [l.key]: e.target.value })} /><span className="min-w-0 leading-tight">{l.name}</span></label></li>; })}</ul>
    <Btn className="mt-1" data-testid="color-reset" disabled={!custom} onClick={() => set(null)}>Ripristina i colori</Btn>
  </>;
}

const KEYS: [string, string][] = [['Spazio', 'Pausa e ripresa'], ['0', 'Velocità 0,5×'], ['1 – 4', 'Velocità 1×, 2×, 4×, 8×'], ['V', 'Mappa politica o strategica'], ['C', 'Vai alla capitale'], ['M', 'Sposta le armate selezionate'], ['A', 'Attacca'], ['D', 'Difendi: trincera dove si trova'], ['P', 'Pattuglia'], ['R', 'Crea o modifica una rotta'], ['G', 'Raggruppa'], ['T', 'Ritira'], ['B', 'Rientra alla base'], ['S', 'Ferma'], ['Canc', 'Elimina la tappa scelta'], ['Esc', 'Annulla ordine o chiudi'], ['Maiusc + clic', 'Aggiungi alla selezione'], ['Maiusc + trascina', 'Seleziona un’area']];
const RULES: [IconName, string, ReactNode][] = [
  ['star', 'Come si vince', 'Ogni provincia vale punti vittoria, le capitali di più. Vince la nazione, o la coalizione, che raggiunge il traguardo indicato nella barra in alto.'],
  ['money', 'Economia', 'Le province producono ogni giorno risorse in base a tipo, morale e industria. Unità ed edifici consumano: se una risorsa finisce, efficienza e morale calano.'],
  ['province', 'Province e città', 'La provincia è il territorio: dà risorse, si conquista occupandone il centro e ospita industria, strade e bunker. Le città stanno dentro le province: producono unità e ospitano basi, ospedali e laboratori. Una provincia rurale non ha città.'],
  ['recruiting_office', 'Mobilitazione', 'Si produce solo nelle città. La fanteria nasce negli uffici reclutamento, i veicoli nelle basi militari, i velivoli nelle basi aeree, le navi in quelle navali. I livelli migliori vanno prima ricercati.'],
  ['attack', 'Combattimento', 'Ogni unità è forte contro alcuni bersagli e debole contro altri: guarda la sua scheda. Terreno, bunker, morale e livello spostano l’esito. L’artiglieria colpisce da lontano senza subire risposta.'],
  ['route', 'Rotte a tappe', 'Un’armata può seguire da sola una serie di tappe, anche a ciclo. Le tappe si aggiungono toccando la mappa, si trascinano, si riordinano e si cambiano durante la marcia. Una rotta salvata vale per qualunque armata.'],
  ['captured', 'Occupazione', 'Una provincia passa di mano quando truppe di terra ne raggiungono il centro senza più difensori. Navi e aerei non conquistano. Il morale dei territori occupati parte basso: lascia una guarnigione.'],
  ['eye', 'Nebbia di guerra', 'Vedi solo ciò che le tue unità, le province e gli alleati osservano. Il radar segnala contatti lontani senza rivelarne la composizione. Un’armata persa di vista resta segnata come ultimo avvistamento: la posizione non è aggiornata.'],
  ['anchor', 'Mare', 'Le truppe si imbarcano da sole passando da un porto, ma in mare sono vulnerabili.'],
  ['airport', 'Aviazione', 'Gli aerei volano alla velocità di crociera, consumano carburante e devono tornare a una base per rifornirsi. Prima di partire controlla la quota di carburante che resta al ritorno. Ogni sortita richiede preparazione.'],
  ['layers', 'Mappa strategica', 'Il pulsante a strati, tra i comandi della mappa, colora i territori in base al rapporto con te invece che per nazione. I colori si scelgono in Impostazioni.'],
];
export function HelpPanel() {
  const { close, back } = useHost(), done = useSteps((s) => s.done), reset = useSteps((s) => s.reset), [tab, setTab] = useState<'steps' | 'rules' | 'keys'>('steps'), next = STEPS.find((s) => !done.includes(s.id));
  return (
    <Panel label="Guida" title="Guida" icon="help" width={440} sheet="full" onClose={close} onBack={back} tabs={<Tabs value={tab} onChange={setTab} tabs={[{ id: 'steps', label: 'Primi passi' }, { id: 'rules', label: 'Regole' }, { id: 'keys', label: 'Comandi' }]} />}>
      {tab === 'steps' && <><ol className="-mx-3 divide-y divide-line/60">{STEPS.map((s) => { const ok = done.includes(s.id); return <li key={s.id} className={cx('flex gap-3 px-3 py-2.5', s === next && 'bg-amber/10')}><span className={cx('mt-px grid size-6 flex-none place-items-center border', ok ? 'border-good/60 text-good' : s === next ? 'border-amber text-amber2' : 'border-line2 text-faint')}>{ok ? <Icon name="check" size={15} /> : <span className="num leading-none">{STEPS.indexOf(s) + 1}</span>}</span><span><span className={cx('block font-medium', ok && 'text-dim')}>{s.title}</span>{!ok && <span className="block leading-snug text-dim">{s.hint}</span>}</span></li>; })}</ol><p className="mt-3 text-dim">Le voci si spuntano da sole mentre giochi.</p>{done.length > 0 && <Btn className="mt-2" onClick={reset}>Ricomincia i primi passi</Btn>}</>}
      {tab === 'rules' && <ul>{RULES.map(([i, t, b]) => <li key={t} className="flex gap-3 border-b border-line/60 py-3 last:border-0"><Icon name={i} size={22} className="mt-0.5 text-amber2" /><span><span className="cond block text-[1.12rem] font-semibold leading-tight">{t}</span><span className="mt-0.5 block leading-snug text-dim">{b}</span></span></li>)}</ul>}
      {tab === 'keys' && <><H>Tastiera e mouse</H><dl>{KEYS.map(([k, v]) => <div key={k} className="flex min-h-9 items-center gap-3 border-b border-line/60"><dt className="w-40 flex-none"><kbd className="num border border-line2 bg-ink px-2 py-0.5 text-[0.98rem]">{k}</kbd></dt><dd className="text-dim">{v}</dd></div>)}</dl><H>Schermo tattile</H><p className="leading-snug text-dim">Trascina per spostare la mappa, allarga con due dita per ingrandire. Tocca più volte un gruppo sovrapposto per scorrere le armate. Trascina verso l’alto l’intestazione di un pannello per aprirlo del tutto.</p></>}
    </Panel>
  );
}
