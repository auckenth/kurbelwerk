import { useState } from 'preact/hooks';
import type { Mode } from '../core/control';
import type { Runner } from '../core/runner';
import { saveSettings, settings } from '../services/settings';
import { Chart } from './Chart';
import { FIELDS } from './fields';
import { Icon } from './Icon';
import { clock, Dialog, SensorButton, zoneColor } from './parts';
import { changed, discardRide, finishRide, hub, state } from './state';

const MAX_FIELDS = 8;

function headline(r: Runner): { title: string; detail: string } {
  const s = r.session;
  const connected = hub.trainer.status === 'connected';
  if (s.phase === 'ready') {
    return connected ? { title: 'Bereit', detail: `${r.workout.name}, mit Start geht es los` }
      : { title: 'Warte auf den Rollentrainer', detail: 'Trainer einschalten oder rechts koppeln' };
  }
  if (s.phase === 'paused') {
    if (r.manualPause) return { title: 'Pausiert', detail: 'Mit Start geht es weiter' };
    return connected ? { title: 'Automatisch pausiert', detail: 'Weitertreten zum Fortsetzen' }
      : { title: 'Automatisch pausiert', detail: 'Verbindung zum Trainer unterbrochen' };
  }
  if (s.planDone) return { title: 'Plan geschafft', detail: 'Locker ausrollen oder beenden' };
  const st = s.step, w = s.targetWatts, next = s.nextStep;
  const cadence = r.mode === 'TORQUE' || st.cadence ? ` bei ${r.referenceCadence} U/min` : '';
  const then = next ? `Danach ${next.to == null ? 'frei' : `${Math.round(next.to * s.ftp)} W`} für ${clock(next.dur)}` : 'Letzter Abschnitt';
  return { title: `${w == null ? 'Frei fahren' : `${w} W`}${cadence}`, detail: st.text ?? then };
}

export function Cockpit({ runner: r }: { runner: Runner }) {
  const [edit, setEdit] = useState(false);
  const s = r.session;
  const { title, detail } = headline(r);
  const block = s.block;
  const riding = s.phase === 'riding';
  const setMode = (m: Mode) => { saveSettings({ mode: m }); r.setMode(m); };
  const ask = (v: boolean) => { state.askEnd = v; changed(); };
  return (
    <main class={`cockpit ${s.phase}`}>
      <header class="bar">
        <span class="swatch" style={{ background: s.phase === 'paused' ? 'var(--muted)' : zoneColor(s.targetFraction) }} />
        <div class="now-title grow" aria-live="polite"><h1>{title}</h1><span>{hub.controlError ?? detail}</span></div>
        <SensorButton role="trainer" compact />
        <SensorButton role="heart" compact />
      </header>

      <section class="fields" style={{ '--n': settings.fields.length - 1 }} onClick={() => setEdit(true)} role="button" tabIndex={0}
        aria-label="Infofelder anpassen" onKeyDown={e => { if (e.key === 'Enter') setEdit(true); }}>
        {settings.fields.map(id => {
          const f = FIELDS[id];
          if (!f) return null;
          const v = f.get(r);
          return (
            <div class="field" key={id}>
              <span class="field-name">{f.name}</span>
              <span class="field-main" style={{ '--chars': Math.max(3, v.main.length) }}>{v.main}{v.unit && <small>{v.unit}</small>}</span>
              <span class="field-sub">{v.tone !== undefined && <i class="dot" style={{ background: v.tone }} />}{v.sub}</span>
              {v.progress != null && <span class="progress"><i style={{ width: `${Math.min(100, v.progress * 100)}%` }} /></span>}
            </div>
          );
        })}
      </section>

      <section class="controls">
        <div class="switch" role="radiogroup" aria-label="Widerstandsmodus">
          {([['ERG', 'ERG'], ['TORQUE', 'Torque']] as const).map(([m, label]) => (
            <button key={m} role="radio" aria-checked={r.mode === m} onClick={() => setMode(m)}>{label}</button>
          ))}
        </div>
        <div class="transport">
          <button class="round" aria-label="Vorhergehender Abschnitt" onClick={() => r.act(x => x.previous())}><Icon name="previous" /></button>
          <button class="round play" aria-label={riding ? 'Pause' : 'Start'} onClick={() => r.togglePause()}><Icon name={riding ? 'pause' : 'play'} /></button>
          <button class="round" aria-label="Stop" onClick={() => ask(true)}><Icon name="stop" /></button>
          <button class="round" aria-label="Nächster Abschnitt" disabled={s.planDone} onClick={() => r.act(x => x.skip())}><Icon name="next" /></button>
        </div>
        <div class="stepper" role="group" aria-label="Wiederholungen des aktuellen Intervalls">
          <button aria-label="Eine Wiederholung weniger" disabled={!s.canChangeReps(-1)} onClick={() => r.act(x => x.changeReps(-1))}>−1</button>
          <span><small>Wdh.</small><b>{block?.repeat ? `${s.r + 1}/${block.reps}` : '--'}</b></span>
          <button aria-label="Eine Wiederholung mehr" disabled={!s.canChangeReps(1)} onClick={() => r.act(x => x.changeReps(1))}>+1</button>
        </div>
        <div class="stepper" role="group" aria-label="FTP für den Rest der Einheit">
          <button aria-label="FTP 10 Watt senken" onClick={() => r.act(x => x.adjustFtp(-10))}>−10</button>
          <button aria-label="FTP 1 Watt senken" onClick={() => r.act(x => x.adjustFtp(-1))}>−1</button>
          <span><small>FTP</small><b>{s.ftp} W</b></span>
          <button aria-label="FTP 1 Watt erhöhen" onClick={() => r.act(x => x.adjustFtp(1))}>+1</button>
          <button aria-label="FTP 10 Watt erhöhen" onClick={() => r.act(x => x.adjustFtp(10))}>+10</button>
        </div>
      </section>

      <Chart pieces={s.timeline()} samples={s.samples} elapsed={s.elapsed} total={s.total} ftp={s.ftp} live />

      {edit && <FieldDialog onClose={() => setEdit(false)} />}
      {state.askEnd && (
        <Dialog title="Einheit beenden?" onClose={() => ask(false)}>
          <p>{s.samples.length ? `${clock(s.elapsed)} gefahren, ${Math.round(s.tssDone)} TSS.` : 'Es wurde noch nichts aufgezeichnet.'}</p>
          <div class="actions">
            {s.samples.length > 0 && <button class="quiet danger" onClick={() => void discardRide()}>Verwerfen</button>}
            <button onClick={() => ask(false)}>Weiterfahren</button>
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
          <h3>Angezeigt, das erste Feld groß</h3>
          {cur.map((id, i) => (
            <div class="row" key={id}><span class="grow">{FIELDS[id].name}</span>
              <button class="round quiet" aria-label={`${FIELDS[id].name} nach vorn`} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" /></button>
              <button class="round quiet" aria-label={`${FIELDS[id].name} nach hinten`} disabled={i === cur.length - 1} onClick={() => move(i, 1)}><Icon name="down" /></button>
              <button class="round quiet" aria-label={`${FIELDS[id].name} entfernen`} disabled={cur.length === 1} onClick={() => toggle(id)}><Icon name="remove" /></button></div>
          ))}
        </div>
        <div>
          <h3>Hinzufügen</h3>
          <div class="chips">{Object.entries(FIELDS).filter(([id]) => !cur.includes(id)).map(([id, f]) => (
            <button key={id} disabled={cur.length >= MAX_FIELDS} onClick={() => toggle(id)}>{f.name}</button>))}</div>
          {cur.length >= MAX_FIELDS && <p>Höchstens {MAX_FIELDS} Felder. Zuerst eines entfernen.</p>}
        </div>
      </div>
      <div class="actions"><button class="primary" onClick={onClose}>Fertig</button></div>
    </Dialog>
  );
}
