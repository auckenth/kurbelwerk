import type { Runner } from '../core/runner';
import { clock, zoneColor } from './parts';

export interface FieldValue {
  main: string;
  unit?: string;
  /** Zweite Zeile */
  sub?: string;
  /** 0 bis 1, zeigt einen Fortschrittsbalken */
  progress?: number;
  /** Farbpunkt vor der zweiten Zeile */
  tone?: string;
}
interface Field { name: string; get: (r: Runner) => FieldValue }

const num = (v: number | null | undefined) => (v == null ? '--' : String(Math.round(v)));
const recent = (r: Runner, n: number) => {
  const p = r.session.samples.slice(-n).map(s => s.power ?? 0);
  return p.length ? p.reduce((a, b) => a + b, 0) / p.length : null;
};
const mean = (r: Runner, key: 'hr' | 'cadence') => {
  const v = r.session.samples.flatMap(s => (s[key] ? [s[key]!] : []));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const powerField = (p: number | null, ftp: number): FieldValue =>
  p == null ? { main: '--', unit: 'W', sub: '-- % FTP' } : { main: num(p), unit: 'W', sub: `${Math.round((p / ftp) * 100)} % FTP`, tone: zoneColor(p / ftp) };
/** Übliche Deutung: über 0,75 unter der aeroben, unter 0,5 über der anaeroben Schwelle */
const dfaText = (a: number) => a >= 0.75 ? ['aerob', 'var(--z2)'] : a >= 0.5 ? ['Übergang', 'var(--z4)'] : ['anaerob', 'var(--z6)'];

const stepText = (from: number | null, to: number | null, ftp: number) =>
  from == null || to == null ? 'frei' : from === to ? `${Math.round(to * ftp)}` : `${Math.round(from * ftp)}–${Math.round(to * ftp)}`;

export const FIELDS: Record<string, Field> = {
  power: { name: 'Leistung', get: r => powerField(r.hub.reading.power, r.session.ftp) },
  power3: { name: 'Leistung 3 s', get: r => powerField(recent(r, 3), r.session.ftp) },
  target: { name: 'Zielleistung', get: r => {
    const f = r.session.targetFraction;
    return { main: f == null ? 'frei' : num(r.session.targetWatts), unit: f == null ? '' : 'W', sub: f == null ? '' : `${Math.round(f * 100)} % FTP` };
  } },
  cadence: { name: 'Trittfrequenz', get: r => ({ main: num(r.hub.reading.cadence), unit: 'U/min', sub: `Ziel ${r.referenceCadence}` }) },
  hr: { name: 'Herzfrequenz', get: r => ({ main: num(r.hub.heartRate), unit: 'bpm', sub: `Schnitt ${num(mean(r, 'hr'))}` }) },
  interval: { name: 'Intervall', get: r => {
    const s = r.session;
    if (s.planDone) return { main: clock(s.t), sub: 'Ausrollen' };
    return { main: clock(s.t), sub: `von ${clock(s.step.dur)}`, progress: s.t / s.step.dur };
  } },
  intervalLeft: { name: 'Intervall Rest', get: r => {
    const s = r.session;
    return s.planDone ? { main: '--', sub: 'Plan geschafft' } : { main: clock(s.step.dur - s.t), sub: 'verbleiben', progress: s.t / s.step.dur };
  } },
  tss: { name: 'TSS', get: r => {
    const { tssDone, tssTotal } = r.session;
    return { main: num(tssDone), sub: `von ${num(tssTotal)}`, progress: tssTotal ? tssDone / tssTotal : 0 };
  } },
  time: { name: 'Gesamtzeit', get: r => {
    const { elapsed, total } = r.session;
    return { main: clock(elapsed), sub: `von ${clock(total)}`, progress: total ? elapsed / total : 0 };
  } },
  next: { name: 'Als Nächstes', get: r => {
    const n = r.session.nextStep;
    return n ? { main: stepText(n.from, n.to, r.session.ftp), unit: n.from == null ? '' : 'W', sub: clock(n.dur) } : { main: '--', sub: 'Ende' };
  } },
  dfa: { name: 'DFA α1', get: r => {
    const d = r.dfa;
    if (!d) return { main: '--', sub: r.hub.heartRate == null ? 'kein HF-Sensor' : 'braucht 2 min' };
    if (d.artifacts > 0.05) return { main: d.alpha.toFixed(2), sub: `${Math.round(d.artifacts * 100)} % Artefakte`, tone: 'var(--muted)' };
    const [sub, tone] = dfaText(d.alpha);
    return { main: d.alpha.toFixed(2), sub, tone };
  } },
  hrv: { name: 'HRV (RMSSD)', get: r => ({ main: num(r.hrv), unit: 'ms', sub: 'letzte 60 Schläge' }) },
  np: { name: 'Normalized Power', get: r => ({ main: num(r.session.stats.np), unit: 'W', sub: `IF ${(r.session.stats.np / r.session.baseFtp).toFixed(2)}` }) },
  avg: { name: 'Durchschnitt', get: r => ({ main: num(r.session.stats.avg), unit: 'W', sub: `Max ${num(r.session.stats.max)}` }) },
  work: { name: 'Arbeit', get: r => ({ main: num(r.session.stats.kj), unit: 'kJ' }) },
};
