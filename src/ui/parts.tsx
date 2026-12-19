import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { DeviceState, Found, Role } from '../ble/hub';
import type { Piece } from '../core/session';
import { expand, Workout, zone } from '../core/workout';
import { connect, forget, go, hub } from './state';

export const clock = (s: number) => {
  const t = Math.max(0, Math.round(s)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
export const zoneColor = (f: number | null) => `var(--z${f == null ? 0 : zone(f)})`;

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, set] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => set({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...size };
}

/** Vorschaubild: Höhe = Leistung, Farbe = Zone */
export function Preview({ workout }: { workout: Workout }) {
  const { ref, w, h } = useSize<HTMLDivElement>();
  const steps = expand(workout.blocks);
  const total = steps.reduce((a, s) => a + s.dur, 0);
  const top = Math.max(1.1, ...steps.map(s => Math.max(s.from ?? 0, s.to ?? 0)));
  let t = 0;
  const y = (f: number | null) => h - ((f ?? 0.4) / top) * (h - 2);
  return (
    <div class="preview" ref={ref}>
      <svg width={w} height={h} role="img" aria-label={`Leistungsverlauf, ${clock(total)}`}>
        {w > 0 && steps.map((s, i) => {
          const x0 = (t / total) * w; t += s.dur;
          const x1 = (t / total) * w;
          const gap = x1 - x0 > 4 ? 1 : 0;
          const avg = s.from == null || s.to == null ? null : (s.from + s.to) / 2;
          return <path key={i} d={`M${x0},${h}V${y(s.from)}L${x1 - gap},${y(s.to)}V${h}Z`} fill={zoneColor(avg)} />;
        })}
        <line x1={0} x2={w} y1={y(1)} y2={y(1)} class="ftp-line" />
      </svg>
    </div>
  );
}

export const pieceLabel = (p: Piece) => p.from == null || p.to == null ? 'frei'
  : Math.abs(p.from - p.to) < 3 ? `${Math.round(p.to)} W` : `${Math.round(p.from)} bis ${Math.round(p.to)} W`;

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={ref} class={wide ? 'wide' : ''} onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === ref.current) onClose(); }}>
      <div class="dialog-body"><h2>{title}</h2>{children}</div>
    </dialog>
  );
}

const ROLE_NAME: Record<Role, string> = { trainer: 'Rollentrainer', heart: 'HF-Sensor' };
const statusText = (d: DeviceState) =>
  d.status === 'connected' ? 'verbunden' : d.status === 'connecting' ? 'wird gesucht' : 'nicht gekoppelt';

function StatusMark({ status }: { status: DeviceState['status'] }) {
  return (
    <svg class={`mark ${status}`} viewBox="0 0 16 16" aria-hidden="true">
      {status === 'connected' ? <><circle cx="8" cy="8" r="7" /><path d="M4.8 8.2l2.2 2.3 4.2-4.8" /></>
        : status === 'connecting' ? <circle cx="8" cy="8" r="6" />
          : <><circle cx="8" cy="8" r="6" /><path d="M4 12L12 4" /></>}
    </svg>
  );
}

/** Verbindungsstatus; Tippen öffnet die Gerätesuche */
export function SensorButton({ role, compact }: { role: Role; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const d = hub[role];
  return (
    <>
      <button class={`sensor ${compact ? 'compact' : ''}`} onClick={() => setOpen(true)} aria-label={`${ROLE_NAME[role]}: ${statusText(d)}`}>
        <StatusMark status={d.status} />
        <span><b>{compact ? (role === 'trainer' ? 'Trainer' : 'HF') : ROLE_NAME[role]}</b>
          {!compact && <small>{d.status === 'connected' ? d.device?.name : statusText(d)}</small>}</span>
      </button>
      {open && <DeviceDialog role={role} onClose={() => setOpen(false)} />}
    </>
  );
}

function DeviceDialog({ role, onClose }: { role: Role; onClose: () => void }) {
  const [found, setFound] = useState<Found[]>([]);
  const [error, setError] = useState<string | null>(null);
  const d = hub[role];
  useEffect(() => {
    if (hub.demo) return;
    hub.scan(role, f => setFound(l => [...l.filter(x => x.id !== f.id), f].sort((a, b) => b.rssi - a.rssi)))
      .catch(() => setError('Bluetooth ist nicht verfügbar. Bluetooth einschalten und der App die Berechtigung „Geräte in der Nähe“ geben.'));
    return () => { void hub.stopScan(); };
  }, []);
  const others = found.filter(f => f.id !== d.device?.id);
  return (
    <Dialog title={ROLE_NAME[role]} onClose={onClose}>
      {d.device && (
        <div class="row"><StatusMark status={d.status} /><span class="grow"><b>{d.device.name}</b><small>{statusText(d)}</small></span>
          {!hub.demo && <button onClick={() => forget(role)}>Entfernen</button>}</div>
      )}
      {role === 'trainer' && hub.controlError && <p class="error">{hub.controlError}. Andere Trainings-Apps schließen, die den Trainer steuern.</p>}
      {hub.demo ? <p>Im Demobetrieb sind die Sensoren simuliert.</p>
        : error ? <p class="error">{error}</p>
          : others.length ? others.map(f => (
            <button class="row pick" key={f.id} onClick={() => { void hub.stopScan(); connect(role, { id: f.id, name: f.name }); onClose(); }}>
              <span class="grow"><b>{f.name}</b></span><span>Verbinden</span>
            </button>))
            : <p>{role === 'trainer' ? 'Suche läuft. Zum Aufwecken kurz in die Pedale treten.' : 'Suche läuft. Gurt anlegen und Elektroden anfeuchten.'}</p>}
      <div class="actions"><button onClick={onClose}>Schließen</button></div>
    </Dialog>
  );
}

export function Header({ title, children }: { title: string; children?: ComponentChildren }) {
  return (
    <header class="bar">
      <button onClick={() => go({ name: 'home' })}>Zurück</button>
      <h1>{title}</h1>
      <div class="grow" />
      {children}
    </header>
  );
}
