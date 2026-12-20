import type { Runner } from '../core/runner';
import { T } from '../i18n';
import { clock, zoneColor } from './parts';

export interface FieldValue {
  main: string;
  unit?: string;
  /** Second line */
  sub?: string;
  /** 0 to 1, shows a progress bar */
  progress?: number;
  /** Coloured dot in front of the second line */
  tone?: string;
}
interface Field { get: (r: Runner) => FieldValue }
export const fieldName = (id: string) => T.fields[id as keyof typeof T.fields];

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
/** Common interpretation: above 0.75 below the aerobic threshold, under 0.5 above the anaerobic one */
const dfaText = (a: number) => a >= 0.75 ? [T.sub.aerobic, 'var(--z2)'] : a >= 0.5 ? [T.sub.transition, 'var(--z4)'] : [T.sub.anaerobic, 'var(--z6)'];

const stepText = (from: number | null, to: number | null, ftp: number) =>
  from == null || to == null ? T.free : from === to ? `${Math.round(to * ftp)}` : `${Math.round(from * ftp)}–${Math.round(to * ftp)}`;

export const FIELDS: Record<string, Field> = {
  power: { get: r => powerField(r.hub.reading.power, r.session.ftp) },
  power3: { get: r => powerField(recent(r, 3), r.session.ftp) },
  target: { get: r => {
    const f = r.session.targetFraction;
    return { main: f == null ? T.free : num(r.session.targetWatts), unit: f == null ? '' : 'W', sub: f == null ? '' : `${Math.round(f * 100)} % FTP` };
  } },
  cadence: { get: r => ({ main: num(r.hub.reading.cadence), unit: T.rpm, sub: T.sub.target(r.referenceCadence) }) },
  hr: { get: r => ({ main: num(r.hub.heartRate), unit: 'bpm', sub: T.sub.average(num(mean(r, 'hr'))) }) },
  interval: { get: r => {
    const s = r.session;
    if (s.planDone) return { main: clock(s.t), sub: T.sub.coolDown };
    return { main: clock(s.t), sub: T.sub.of(clock(s.step.dur)), progress: s.t / s.step.dur };
  } },
  intervalLeft: { get: r => {
    const s = r.session;
    return s.planDone ? { main: '--', sub: T.sub.planDone } : { main: clock(s.step.dur - s.t), sub: T.sub.remaining, progress: s.t / s.step.dur };
  } },
  tss: { get: r => {
    const { tssDone, tssTotal } = r.session;
    return { main: num(tssDone), sub: T.sub.of(num(tssTotal)), progress: tssTotal ? tssDone / tssTotal : 0 };
  } },
  time: { get: r => {
    const { elapsed, total } = r.session;
    return { main: clock(elapsed), sub: T.sub.of(clock(total)), progress: total ? elapsed / total : 0 };
  } },
  next: { get: r => {
    const n = r.session.nextStep;
    return n ? { main: stepText(n.from, n.to, r.session.ftp), unit: n.from == null ? '' : 'W', sub: clock(n.dur) } : { main: '--', sub: T.sub.end };
  } },
  dfa: { get: r => {
    const d = r.dfa;
    if (!d) return { main: '--', sub: r.hub.heartRate == null ? T.sub.noHeart : T.sub.needs };
    if (d.artifacts > 0.05) return { main: d.alpha.toFixed(2), sub: T.sub.artifacts(Math.round(d.artifacts * 100)), tone: 'var(--muted)' };
    const [sub, tone] = dfaText(d.alpha);
    return { main: d.alpha.toFixed(2), sub, tone };
  } },
  hrv: { get: r => ({ main: num(r.hrv), unit: 'ms', sub: T.sub.last60 }) },
  np: { get: r => ({ main: num(r.session.stats.np), unit: 'W', sub: `IF ${(r.session.stats.np / r.session.baseFtp).toFixed(2)}` }) },
  avg: { get: r => ({ main: num(r.session.stats.avg), unit: 'W', sub: `Max ${num(r.session.stats.max)}` }) },
  work: { get: r => ({ main: num(r.session.stats.kj), unit: 'kJ' }) },
};
