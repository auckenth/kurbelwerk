import { useState } from 'preact/hooks';
import type { Mode } from '../core/control';
import type { Runner } from '../core/runner';
import { saveSettings, settings } from '../services/settings';
import { Chart } from './Chart';
import { T } from '../i18n';
import { fieldName, FIELDS } from './fields';
import { Icon } from './Icon';
import { clock, Dialog, SensorButton, zoneColor } from './parts';
import { changed, discardRide, finishRide, hub, state } from './state';

const MAX_FIELDS = 8;

function headline(r: Runner): { title: string; detail: string } {
  const s = r.session;
  const connected = hub.trainer.status === 'connected';
  if (s.phase === 'ready') {
    return connected ? { title: T.cockpit.ready, detail: T.cockpit.readyDetail(r.workout.name) }
      : { title: T.cockpit.waiting, detail: T.cockpit.waitingDetail };
  }
  if (s.phase === 'paused') {
    if (r.manualPause) return { title: T.cockpit.paused, detail: T.cockpit.pausedDetail };
    return connected ? { title: T.cockpit.autoPaused, detail: T.cockpit.autoPausedDetail }
      : { title: T.cockpit.autoPaused, detail: T.cockpit.disconnected };
  }
  const eased = r.easing ? T.cockpit.easing : null;
  if (s.planDone) return { title: T.cockpit.planDone, detail: eased ?? T.cockpit.planDoneDetail };
  const st = s.step, w = s.targetWatts, next = s.nextStep;
  const cadence = r.mode === 'TORQUE' || st.cadence ? T.cockpit.atCadence(r.referenceCadence) : '';
  const then = next ? T.cockpit.next(next.to == null ? T.free : `${Math.round(next.to * s.ftp)} W`, clock(next.dur)) : T.cockpit.lastStep;
  return { title: `${w == null ? T.cockpit.freeRide : `${w} W`}${cadence}`, detail: eased ?? st.text ?? then };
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
        aria-label={T.cockpit.editFields} onKeyDown={e => { if (e.key === 'Enter') setEdit(true); }}>
        {settings.fields.map(id => {
          const f = FIELDS[id];
          if (!f) return null;
          const v = f.get(r);
          return (
            <div class="field" key={id}>
              <span class="field-name">{fieldName(id)}</span>
              <span class="field-main" style={{ '--chars': Math.max(3, v.main.length) }}>{v.main}{v.unit && <small>{v.unit}</small>}</span>
              <span class="field-sub">{v.tone !== undefined && <i class="dot" style={{ background: v.tone }} />}{v.sub}</span>
              {v.progress != null && <span class="progress"><i style={{ width: `${Math.min(100, v.progress * 100)}%` }} /></span>}
            </div>
          );
        })}
      </section>

      <section class="controls">
        <div class="switch" role="radiogroup" aria-label={T.cockpit.mode}>
          {([['ERG', 'ERG'], ['TORQUE', 'Torque']] as const).map(([m, label]) => (
            <button key={m} role="radio" aria-checked={r.mode === m} onClick={() => setMode(m)}>{label}</button>
          ))}
        </div>
        <div class="transport">
          <button class="round" aria-label={T.cockpit.previousStep} onClick={() => r.act(x => x.previous())}><Icon name="previous" /></button>
          <button class="round play" aria-label={riding ? T.cockpit.pause : T.cockpit.start} onClick={() => r.togglePause()}><Icon name={riding ? 'pause' : 'play'} /></button>
          <button class="round" aria-label={T.cockpit.stop} onClick={() => ask(true)}><Icon name="stop" /></button>
          <button class="round" aria-label={T.cockpit.nextStep} disabled={s.planDone} onClick={() => r.act(x => x.skip())}><Icon name="next" /></button>
        </div>
        <div class="stepper" role="group" aria-label={T.cockpit.repsGroup}>
          <button aria-label={T.cockpit.repLess} disabled={!s.canChangeReps(-1)} onClick={() => r.act(x => x.changeReps(-1))}>−1</button>
          <span><small>{T.cockpit.reps}</small><b>{block?.repeat ? `${s.r + 1}/${block.reps}` : '--'}</b></span>
          <button aria-label={T.cockpit.repMore} disabled={!s.canChangeReps(1)} onClick={() => r.act(x => x.changeReps(1))}>+1</button>
        </div>
        <div class="stepper" role="group" aria-label={T.cockpit.ftpGroup}>
          <button aria-label={T.cockpit.ftpChange(-10)} onClick={() => r.act(x => x.adjustFtp(-10))}>−10</button>
          <button aria-label={T.cockpit.ftpChange(-1)} onClick={() => r.act(x => x.adjustFtp(-1))}>−1</button>
          <span><small>FTP</small><b>{s.ftp} W</b></span>
          <button aria-label={T.cockpit.ftpChange(1)} onClick={() => r.act(x => x.adjustFtp(1))}>+1</button>
          <button aria-label={T.cockpit.ftpChange(10)} onClick={() => r.act(x => x.adjustFtp(10))}>+10</button>
        </div>
      </section>

      <Chart pieces={s.timeline()} samples={s.samples} elapsed={s.elapsed} total={s.total} ftp={s.ftp} live />

      {edit && <FieldDialog onClose={() => setEdit(false)} />}
      {state.askEnd && (
        <Dialog title={T.cockpit.endTitle} onClose={() => ask(false)}>
          <p>{s.samples.length ? T.cockpit.endText(clock(s.elapsed), Math.round(s.tssDone)) : T.cockpit.endEmpty}</p>
          <div class="actions">
            {s.samples.length > 0 && <button class="quiet danger" onClick={() => void discardRide()}>{T.discard}</button>}
            <button onClick={() => ask(false)}>{T.cockpit.keepRiding}</button>
            <button class="primary" onClick={() => void finishRide()}>{s.samples.length ? (hub.demo ? T.cockpit.endSave : T.cockpit.endUpload) : T.cockpit.toPlan}</button>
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
    <Dialog title={T.cockpit.fieldsTitle} onClose={onClose} wide>
      <div class="field-edit">
        <div>
          <h3>{T.cockpit.shown}</h3>
          {cur.map((id, i) => (
            <div class="row" key={id}><span class="grow">{fieldName(id)}</span>
              <button class="round quiet" aria-label={T.cockpit.forward(fieldName(id))} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" /></button>
              <button class="round quiet" aria-label={T.cockpit.backward(fieldName(id))} disabled={i === cur.length - 1} onClick={() => move(i, 1)}><Icon name="down" /></button>
              <button class="round quiet" aria-label={T.cockpit.removeField(fieldName(id))} disabled={cur.length === 1} onClick={() => toggle(id)}><Icon name="remove" /></button></div>
          ))}
        </div>
        <div>
          <h3>{T.cockpit.add}</h3>
          <div class="chips">{Object.keys(FIELDS).filter(id => !cur.includes(id)).map(id => (
            <button key={id} disabled={cur.length >= MAX_FIELDS} onClick={() => toggle(id)}>{fieldName(id)}</button>))}</div>
          {cur.length >= MAX_FIELDS && <p>{T.cockpit.maxFields(MAX_FIELDS)}</p>}
        </div>
      </div>
      <div class="actions"><button class="primary" onClick={onClose}>{T.cockpit.done}</button></div>
    </Dialog>
  );
}
