import { useState } from 'preact/hooks';
import type { Mode } from '../core/control';
import type { Runner } from '../core/runner';
import { saveSettings, settings } from '../services/settings';
import { Chart } from './Chart';
import { FIELDS } from './fields';
import { clock, Dialog, SensorButton, zoneColor } from './parts';
import { changed, discardRide, finishRide, hub, state } from './state';

const MAX_FIELDS = 8;

function headline(r: Runner): { title: string; detail: string } {
  const s = r.session;
  if (s.phase === 'ready') {
    return hub.trainer.status === 'connected'
      ? { title: 'Lostreten zum Starten', detail: 'Die Aufzeichnung beginnt mit der ersten Umdrehung.' }
      : { title: 'Warte auf den Rollentrainer', detail: 'Trainer einschalten oder oben rechts koppeln.' };
  }
  if (s.phase === 'paused') return { title: 'Pause', detail: r.manualPause ? 'Weiter drücken zum Fortsetzen.' : hub.trainer.status === 'connected' ? 'Weitertreten zum Fortsetzen.' : 'Verbindung zum Trainer unterbrochen.' };
  if (s.planDone) return { title: 'Plan geschafft', detail: 'Locker ausrollen oder Einheit beenden.' };
  const st = s.step;
  const w = s.targetWatts;
  const what = w == null ? 'Frei fahren' : `${w} W`;
  const cadence = r.mode === 'SIM' || st.cadence ? ` bei ${r.referenceCadence} U/min` : '';
  return { title: `${what}${cadence}`, detail: st.text ?? '' };
}

export function Cockpit({ runner: r }: { runner: Runner }) {
  const [edit, setEdit] = useState(false);
  const s = r.session;
  const { title, detail } = headline(r);
  const block = s.block;
  const setMode = (m: Mode) => { saveSettings({ mode: m }); r.setMode(m); };
  const ask = (v: boolean) => { state.askEnd = v; changed(); };
  return (
    <main class="cockpit">
      <header class="bar">
        <button onClick={() => ask(true)}>Beenden</button>
        <div class="now-title grow">
          <span class="swatch" style={{ background: zoneColor(s.targetFraction) }} />
          <h1>{title}</h1><span class="detail">{hub.controlError ?? detail}</span>
        </div>
        <SensorButton role="trainer" compact />
        <SensorButton role="heart" compact />
      </header>

      <section class="fields" style={{ '--n': settings.fields.length }} onClick={() => setEdit(true)} role="button" tabIndex={0}
        aria-label="Infofelder anpassen" onKeyDown={e => { if (e.key === 'Enter') setEdit(true); }}>
        {settings.fields.map(id => {
          const f = FIELDS[id];
          if (!f) return null;
          const v = f.get(r);
          return (
            <div class="field" key={id}>
              <span class="field-name">{f.name}</span>
              <span class="field-main">{v.main}{v.unit && <small>{v.unit}</small>}</span>
              {v.progress != null ? <span class="progress"><i style={{ width: `${Math.min(100, v.progress * 100)}%` }} /></span>
                : <span class="field-sub">{v.sub}</span>}
            </div>
          );
        })}
      </section>

      <section class="controls">
        <div class="group" role="radiogroup" aria-label="Widerstandsmodus">
          {(['ERG', 'SIM'] as const).map(m => (
            <button key={m} role="radio" aria-checked={r.mode === m} class={r.mode === m ? 'on' : ''} onClick={() => setMode(m)}>{m}</button>
          ))}
        </div>
        <div class="group" aria-label="FTP für den Rest der Einheit">
          <button aria-label="FTP 10 Watt senken" onClick={() => r.act(x => x.adjustFtp(-10))}>−10</button>
          <button aria-label="FTP 1 Watt senken" onClick={() => r.act(x => x.adjustFtp(-1))}>−1</button>
          <span class="readout"><small>FTP</small><b>{s.ftp} W</b></span>
          <button aria-label="FTP 1 Watt erhöhen" onClick={() => r.act(x => x.adjustFtp(1))}>+1</button>
          <button aria-label="FTP 10 Watt erhöhen" onClick={() => r.act(x => x.adjustFtp(10))}>+10</button>
        </div>
        <div class="group" aria-label="Wiederholungen des aktuellen Intervalls">
          <button aria-label="Eine Wiederholung weniger" disabled={!s.canChangeReps(-1)} onClick={() => r.act(x => x.changeReps(-1))}>−1</button>
          <span class="readout"><small>Wiederholung</small><b>{block?.repeat ? `${s.r + 1} / ${block.reps}` : '--'}</b></span>
          <button aria-label="Eine Wiederholung mehr" disabled={!s.canChangeReps(1)} onClick={() => r.act(x => x.changeReps(1))}>+1</button>
        </div>
        <div class="group end">
          <button onClick={() => r.togglePause()}>{s.phase === 'riding' ? 'Pause' : s.phase === 'ready' ? 'Start' : 'Weiter'}</button>
          <button disabled={s.planDone} onClick={() => r.act(x => x.skip())}>Nächster Abschnitt</button>
        </div>
      </section>

      <Chart pieces={s.timeline()} samples={s.samples} elapsed={s.elapsed} total={s.total} ftp={s.ftp} live />

      {edit && <FieldDialog onClose={() => setEdit(false)} />}
      {state.askEnd && (
        <Dialog title="Einheit beenden?" onClose={() => ask(false)}>
          <p>{s.samples.length ? `${clock(s.elapsed)} gefahren, ${Math.round(s.tssDone)} TSS.` : 'Es wurde noch nichts aufgezeichnet.'}</p>
          <div class="actions">
            <button onClick={() => ask(false)}>Weiterfahren</button>
            {s.samples.length > 0 && <button class="danger" onClick={() => void discardRide()}>Verwerfen</button>}
            <button class="primary" onClick={() => void finishRide()}>{s.samples.length ? (hub.demo ? 'Beenden und speichern' : 'Beenden und hochladen') : 'Zum Plan'}</button>
          </div>
        </Dialog>
      )}
    </main>
  );
}

function FieldDialog({ onClose }: { onClose: () => void }) {
  const set = (fields: string[]) => { saveSettings({ fields }); changed(); };
  const cur = settings.fields.filter(id => FIELDS[id]);
  const toggle = (id: string) => {
    if (cur.includes(id)) { if (cur.length > 1) set(cur.filter(x => x !== id)); } else if (cur.length < MAX_FIELDS) set([...cur, id]);
  };
  const move = (i: number, d: number) => { const a = [...cur]; [a[i], a[i + d]] = [a[i + d], a[i]]; set(a); };
  return (
    <Dialog title="Infofelder" onClose={onClose} wide>
      <div class="field-edit">
        <div>
          <h3>Angezeigt</h3>
          {cur.map((id, i) => (
            <div class="row" key={id}><span class="grow">{FIELDS[id].name}</span>
              <button aria-label={`${FIELDS[id].name} nach vorn`} disabled={i === 0} onClick={() => move(i, -1)}>▲</button>
              <button aria-label={`${FIELDS[id].name} nach hinten`} disabled={i === cur.length - 1} onClick={() => move(i, 1)}>▼</button>
              <button disabled={cur.length === 1} onClick={() => toggle(id)}>Entfernen</button></div>
          ))}
        </div>
        <div>
          <h3>Verfügbar</h3>
          <div class="chips">{Object.entries(FIELDS).filter(([id]) => !cur.includes(id)).map(([id, f]) => (
            <button key={id} disabled={cur.length >= MAX_FIELDS} onClick={() => toggle(id)}>{f.name}</button>))}</div>
          {cur.length >= MAX_FIELDS && <p>Höchstens {MAX_FIELDS} Felder. Zuerst eines entfernen.</p>}
        </div>
      </div>
      <div class="actions"><button class="primary" onClick={onClose}>Fertig</button></div>
    </Dialog>
  );
}
