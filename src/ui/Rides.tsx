import { useMemo, useState } from 'preact/hooks';
import { PowerStats } from '../core/metrics';
import type { Piece } from '../core/session';
import { Ride, Service, SERVICE_NAME, SERVICES, upload, UploadState } from '../services/rides';
import { locale, T } from '../i18n';
import { Chart } from './Chart';
import { Icon } from './Icon';
import { clock, Dialog, Header } from './parts';
import { changed, go, removeRide, useApp } from './state';

const stateText = (s: UploadState['state']) => T.rides[s];

const stats = (r: Ride) => { const s = new PowerStats(); r.samples.forEach(x => s.add(x.power ?? 0)); return s; };

/** Target power as ridden, taken from the recording */
function recordedPieces(r: Ride): Piece[] {
  const out: Piece[] = [];
  r.samples.forEach((s, i) => {
    const p = out[out.length - 1];
    const slope = p && p.dur > 1 && p.from != null && p.to != null ? (p.to - p.from) / (p.dur - 1) : null;
    const fits = p && (s.target == null ? p.to == null
      : p.to != null && (p.dur === 1 ? Math.abs(s.target - p.to) < 3 : Math.abs(s.target - (p.from! + slope! * p.dur)) < 3));
    if (fits) { p.dur++; p.to = s.target; } else out.push({ start: i, dur: 1, from: s.target, to: s.target, frac: null, state: 'done', seg: out.length });
  });
  for (const p of out) p.frac = p.from == null || p.to == null ? null : (p.from + p.to) / 2 / r.ftp;
  return out;
}

function UploadRow({ ride, service }: { ride: Ride; service: Service }) {
  const u = ride.uploads[service];
  return (
    <div class="row">
      <span class="grow"><b>{SERVICE_NAME[service]}</b><small class={u.state === 'error' ? 'error' : ''}>{ride.demo ? T.rides.demo : u.error ?? stateText(u.state)}</small></span>
      {u.state === 'done' && u.url && <a class="button" href={u.url} target="_blank" rel="noreferrer">{T.rides.view}</a>}
      {!ride.demo && (u.state === 'error' || u.state === 'off' || u.state === 'pending') &&
        <button onClick={() => void upload(ride, service, changed)}>{T.rides.upload}</button>}
    </div>
  );
}

export function RideView({ id }: { id: string }) {
  const { rides } = useApp();
  const [ask, setAsk] = useState(false);
  const ride = rides.find(r => r.id === id);
  const calc = useMemo(() => (ride ? { s: stats(ride), pieces: recordedPieces(ride) } : null), [ride?.id]);
  if (!ride || !calc) return <main><Header title={T.rides.notFound} /></main>;
  const { s, pieces } = calc;
  const hr = ride.samples.flatMap(x => x.hr ?? []);
  const a1 = ride.samples.flatMap(x => x.a1 ?? []);
  const numbers: [string, string][] = [
    [T.rides.duration, clock(ride.samples.length)], ['TSS', String(Math.round(s.tss(ride.ftp)))],
    [T.fields.avg, `${Math.round(s.avg)} W`], ['Normalized Power', `${Math.round(s.np)} W`],
    [T.fields.work, `${Math.round(s.kj)} kJ`], [T.fields.hr, hr.length ? `${Math.round(hr.reduce((a, b) => a + b, 0) / hr.length)} bpm` : '--'],
    ['DFA α1', a1.length ? (a1.reduce((a, b) => a + b, 0) / a1.length).toFixed(2) : '--'],
    [T.rides.hrvData, ride.rr.length ? T.rides.beats(ride.rr.length) : T.rides.noBeats],
  ];
  return (
    <main class="ride">
      <Header title={ride.name}><button class="round quiet" aria-label={T.rides.delete} onClick={() => setAsk(true)}><Icon name="trash" /></button></Header>
      <div class="ride-top">
        <dl>{numbers.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <div class="uploads">{SERVICES.map(x => <UploadRow key={x} ride={ride} service={x} />)}</div>
      </div>
      <Chart pieces={pieces} samples={ride.samples} elapsed={ride.samples.length} total={ride.samples.length} ftp={ride.ftp} live={false} />
      {ask && (
        <Dialog title={T.rides.deleteTitle} onClose={() => setAsk(false)}>
          <p>{T.rides.deleteText}</p>
          <div class="actions"><button onClick={() => setAsk(false)}>{T.rides.keep}</button>
            <button class="danger" onClick={() => { void removeRide(ride.id); go({ name: 'rides' }); }}>{T.rides.confirmDelete}</button></div>
        </Dialog>
      )}
    </main>
  );
}

export function Rides() {
  const { rides } = useApp();
  const list = rides.filter(r => r.finished);
  return (
    <main class="scroll">
      <Header title={T.rides.title} />
      {!list.length && <p class="plain">{T.rides.empty}</p>}
      {list.map(r => (
        <button class="row pick" key={r.id} onClick={() => go({ name: 'ride', id: r.id })}>
          <span class="grow"><b>{r.name}</b><small>{new Date(r.start * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</small></span>
          <span>{clock(r.samples.length)}</span>
          <small>{r.demo ? 'Demo' : SERVICES.map(s => `${SERVICE_NAME[s]} ${stateText(r.uploads[s].state)}`).join(', ')}</small>
        </button>
      ))}
    </main>
  );
}
