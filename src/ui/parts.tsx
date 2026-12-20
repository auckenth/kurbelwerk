import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { DeviceState, Found, Role } from '../ble/hub';
import type { Piece } from '../core/session';
import { outline, Workout, zone } from '../core/workout';
import { T } from '../i18n';
import { Icon } from './Icon';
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

/** Simple preview: height = power, colour = zone */
export function Preview({ workout }: { workout: Workout }) {
  const bars = outline(workout);
  const total = bars.reduce((a, s) => a + s.dur, 0);
  const top = Math.max(1.2, ...bars.map(s => s.frac ?? 0));
  let t = 0;
  return (
    <svg class="preview" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {bars.map((s, i) => {
        const x = (t / total) * 100, h = ((s.frac ?? 0.4) / top) * 100;
        t += s.dur;
        return <rect key={i} x={x} y={100 - h} width={(s.dur / total) * 100 + 0.2} height={h} fill={zoneColor(s.frac)} />;
      })}
    </svg>
  );
}

export const pieceLabel = (p: Piece) => p.from == null || p.to == null ? T.free
  : Math.abs(p.from - p.to) < 3 ? `${Math.round(p.to)} W` : T.range(Math.round(p.from), Math.round(p.to));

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

const statusText = (d: DeviceState) =>
  d.status === 'connected' ? T.sensors.connected : d.status === 'connecting' ? T.sensors.connecting : T.sensors.none;

function Glyph({ role, status }: { role: Role; status: DeviceState['status'] }) {
  return <span class={`glyph ${status}`}><Icon name={role} /><i /></span>;
}

/** Connection status; tapping opens the device search */
export function SensorButton({ role, compact }: { role: Role; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const d = hub[role];
  return (
    <>
      <button class="sensor" onClick={() => setOpen(true)} aria-label={`${T.sensors[role]}: ${statusText(d)}`}>
        <Glyph role={role} status={d.status} />
        {!compact && <span>{T.sensors[role]}<small>{d.status === 'connected' ? d.device?.name : statusText(d)}</small></span>}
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
      .catch(() => setError(T.sensors.noBluetooth));
    return () => { void hub.stopScan(); };
  }, []);
  const others = found.filter(f => f.id !== d.device?.id);
  return (
    <Dialog title={T.sensors[role]} onClose={onClose}>
      {d.device && (
        <div class="row"><Glyph role={role} status={d.status} /><span class="grow"><b>{d.device.name}</b><small>{statusText(d)}</small></span>
          {!hub.demo && <button onClick={() => forget(role)}>{T.sensors.remove}</button>}</div>
      )}
      {role === 'trainer' && hub.controlError && <p class="error">{hub.controlError}. {T.sensors.closeOtherApps}</p>}
      {hub.demo ? <p>{T.sensors.simulated}</p>
        : error ? <p class="error">{error}</p>
          : others.length ? others.map(f => (
            <button class="row pick" key={f.id} onClick={() => { void hub.stopScan(); connect(role, { id: f.id, name: f.name }); onClose(); }}>
              <span class="grow"><b>{f.name}</b></span><span>{T.sensors.connect}</span>
            </button>))
            : <p>{role === 'trainer' ? T.sensors.searchTrainer : T.sensors.searchHeart}</p>}
      <div class="actions"><button onClick={onClose}>{T.close}</button></div>
    </Dialog>
  );
}

export function Header({ title, children }: { title: string; children?: ComponentChildren }) {
  return (
    <header class="bar">
      <button class="round" aria-label={T.back} onClick={() => go({ name: 'home' })}><Icon name="back" /></button>
      <h1>{title}</h1>
      <div class="grow" />
      {children}
    </header>
  );
}
