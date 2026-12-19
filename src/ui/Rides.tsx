import { useMemo, useState } from 'preact/hooks';
import { PowerStats } from '../core/metrics';
import type { Piece } from '../core/session';
import { Ride, Service, SERVICE_NAME, SERVICES, upload, UploadState } from '../services/rides';
import { Chart } from './Chart';
import { Icon } from './Icon';
import { clock, Dialog, Header } from './parts';
import { changed, go, removeRide, useApp } from './state';

const STATE_TEXT: Record<UploadState['state'], string> = {
  pending: 'wartet', uploading: 'wird hochgeladen', done: 'hochgeladen', error: 'nicht hochgeladen', off: 'nicht verbunden',
};

const stats = (r: Ride) => { const s = new PowerStats(); r.samples.forEach(x => s.add(x.power ?? 0)); return s; };

/** Gefahrene Zielleistung aus der Aufzeichnung */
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
      <span class="grow"><b>{SERVICE_NAME[service]}</b><small class={u.state === 'error' ? 'error' : ''}>{ride.demo ? 'Demofahrten werden nicht hochgeladen' : u.error ?? STATE_TEXT[u.state]}</small></span>
      {u.state === 'done' && u.url && <a class="button" href={u.url} target="_blank" rel="noreferrer">Ansehen</a>}
      {!ride.demo && (u.state === 'error' || u.state === 'off' || u.state === 'pending') &&
        <button onClick={() => void upload(ride, service, changed)}>Hochladen</button>}
    </div>
  );
}

export function RideView({ id }: { id: string }) {
  const { rides } = useApp();
  const [ask, setAsk] = useState(false);
  const ride = rides.find(r => r.id === id);
  const calc = useMemo(() => (ride ? { s: stats(ride), pieces: recordedPieces(ride) } : null), [ride?.id]);
  if (!ride || !calc) return <main><Header title="Fahrt nicht gefunden" /></main>;
  const { s, pieces } = calc;
  const hr = ride.samples.flatMap(x => x.hr ?? []);
  const a1 = ride.samples.flatMap(x => x.a1 ?? []);
  const numbers: [string, string][] = [
    ['Fahrzeit', clock(ride.samples.length)], ['TSS', String(Math.round(s.tss(ride.ftp)))],
    ['Durchschnitt', `${Math.round(s.avg)} W`], ['Normalized Power', `${Math.round(s.np)} W`],
    ['Arbeit', `${Math.round(s.kj)} kJ`], ['Herzfrequenz', hr.length ? `${Math.round(hr.reduce((a, b) => a + b, 0) / hr.length)} bpm` : '--'],
    ['DFA α1', a1.length ? (a1.reduce((a, b) => a + b, 0) / a1.length).toFixed(2) : '--'],
    ['HRV-Daten', ride.rr.length ? `${ride.rr.length} Schläge` : 'keine'],
  ];
  return (
    <main class="ride">
      <Header title={ride.name}><button class="round quiet" aria-label="Fahrt löschen" onClick={() => setAsk(true)}><Icon name="trash" /></button></Header>
      <div class="ride-top">
        <dl>{numbers.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <div class="uploads">{SERVICES.map(x => <UploadRow key={x} ride={ride} service={x} />)}</div>
      </div>
      <Chart pieces={pieces} samples={ride.samples} elapsed={ride.samples.length} total={ride.samples.length} ftp={ride.ftp} live={false} />
      {ask && (
        <Dialog title="Fahrt löschen?" onClose={() => setAsk(false)}>
          <p>Die Aufzeichnung wird von diesem Gerät gelöscht. Bereits hochgeladene Aktivitäten bleiben bestehen.</p>
          <div class="actions"><button onClick={() => setAsk(false)}>Behalten</button>
            <button class="danger" onClick={() => { void removeRide(ride.id); go({ name: 'rides' }); }}>Löschen</button></div>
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
      <Header title="Fahrten" />
      {!list.length && <p class="plain">Noch keine Fahrten auf diesem Gerät. Beendete Einheiten erscheinen hier.</p>}
      {list.map(r => (
        <button class="row pick" key={r.id} onClick={() => go({ name: 'ride', id: r.id })}>
          <span class="grow"><b>{r.name}</b><small>{new Date(r.start * 1000).toLocaleString('de', { dateStyle: 'medium', timeStyle: 'short' })}</small></span>
          <span>{clock(r.samples.length)}</span>
          <small>{r.demo ? 'Demo' : SERVICES.map(s => `${SERVICE_NAME[s]} ${STATE_TEXT[r.uploads[s].state]}`).join(', ')}</small>
        </button>
      ))}
    </main>
  );
}
