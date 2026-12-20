/** Workout model and import of the structured workout from intervals.icu. */

export interface Step {
  /** Seconds */
  dur: number;
  /** Target power as a fraction of FTP at the start and end; null = no power target */
  from: number | null;
  to: number | null;
  /** Target cadence, if specified */
  cadence?: number;
  text?: string;
}

export interface Block {
  reps: number;
  /** The number of repeats can only be changed for repeat blocks. */
  repeat: boolean;
  steps: Step[];
}

export interface Workout {
  id: string;
  /** Calendar ID at intervals.icu, used to pair the ride */
  eventId?: number;
  name: string;
  /** Local date YYYY-MM-DD */
  date: string;
  description?: string;
  load?: number;
  blocks: Block[];
}

interface Value { value?: number; start?: number; end?: number; units?: string }
interface DocStep {
  duration?: number; distance?: number; reps?: number; steps?: DocStep[];
  ramp?: boolean; freeride?: boolean; maxeffort?: boolean;
  power?: Value; _power?: Value; cadence?: Value; text?: string;
}
export interface IcuEvent {
  id: number; name?: string; start_date_local: string; type?: string; category?: string;
  description?: string; icu_training_load?: number; icu_ftp?: number;
  workout_doc?: { ftp?: number; steps?: DocStep[] };
}

const mid = (v: Value): number | undefined =>
  v.value ?? (v.start != null && v.end != null ? (v.start + v.end) / 2 : v.start ?? v.end);

function target(s: DocStep, ftp: number): [number, number] | null {
  if (s.freeride || s.maxeffort) return null;
  let v: Value | undefined;
  let scale = 0;
  if (s._power && mid(s._power) != null) { v = s._power; scale = 1 / ftp; }
  else if (s.power && mid(s.power) != null) {
    const u = (s.power.units ?? '%ftp').toLowerCase();
    if (u === '%ftp') scale = 0.01;
    else if (u === 'w' || u === 'watts') scale = 1 / ftp;
    else return null;
    v = s.power;
  }
  if (!v) return null;
  if (s.ramp && v.start != null && v.end != null) return [v.start * scale, v.end * scale];
  const m = mid(v)! * scale;
  return [m, m];
}

function convertStep(s: DocStep, ftp: number): Step | null {
  // On the trainer, distance-only steps are converted to time at 30 km/h.
  const dur = Math.round(s.duration ?? (s.distance ? s.distance / (30 / 3.6) : 0));
  if (dur <= 0) return null;
  const t = target(s, ftp);
  const cad = s.cadence ? mid(s.cadence) : undefined;
  return {
    dur, from: t ? t[0] : null, to: t ? t[1] : null,
    ...(cad ? { cadence: Math.round(cad) } : {}),
    ...(s.text ? { text: s.text } : {}),
  };
}

function flatten(steps: DocStep[], ftp: number): Step[] {
  return steps.flatMap(s => {
    if (s.steps?.length) {
      const inner = flatten(s.steps, ftp);
      return Array.from({ length: Math.max(1, s.reps ?? 1) }, () => inner).flat();
    }
    const c = convertStep(s, ftp);
    return c ? [c] : [];
  });
}

const sameStep = (a: Step, b: Step) =>
  a.dur === b.dur && a.cadence === b.cadence &&
  Math.abs((a.from ?? -1) - (b.from ?? -1)) < 0.006 && Math.abs((a.to ?? -1) - (b.to ?? -1)) < 0.006;

/** Folds repeats that are written out one by one (A B A B A B) into a single block. */
export function foldRepeats(steps: Step[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < steps.length) {
    let best = { len: 0, reps: 1 };
    for (let len = 2; len <= 6 && i + 2 * len <= steps.length; len++) {
      let reps = 1;
      while (i + (reps + 1) * len <= steps.length &&
        steps.slice(i, i + len).every((s, k) => sameStep(s, steps[i + reps * len + k]))) reps++;
      if (reps > 1 && reps * len > best.reps * best.len) best = { len, reps };
    }
    if (best.reps > 1) {
      out.push({ reps: best.reps, repeat: true, steps: steps.slice(i, i + best.len) });
      i += best.reps * best.len;
    } else out.push({ reps: 1, repeat: false, steps: [steps[i++]] });
  }
  return out;
}

export function fromIntervals(ev: IcuEvent, fallbackFtp: number): Workout | null {
  const doc = ev.workout_doc;
  if (!doc?.steps?.length) return null;
  const ftp = doc.ftp || ev.icu_ftp || fallbackFtp;
  const blocks: Block[] = [];
  let single: Step[] = [];
  const flush = () => { blocks.push(...foldRepeats(single)); single = []; };
  for (const s of doc.steps) {
    if (s.steps?.length) {
      const steps = flatten(s.steps, ftp);
      if (!steps.length) continue;
      if ((s.reps ?? 1) > 1) {
        flush();
        blocks.push({ reps: s.reps!, repeat: true, steps });
      } else single.push(...steps);
    } else {
      const c = convertStep(s, ftp);
      if (c) single.push(c);
    }
  }
  flush();
  if (!blocks.length) return null;
  return {
    id: `icu-${ev.id}`, eventId: ev.id, name: ev.name ?? '',
    date: ev.start_date_local.slice(0, 10), description: ev.description,
    load: ev.icu_training_load, blocks,
  };
}

export const expand = (blocks: Block[]): Step[] =>
  blocks.flatMap(b => Array.from({ length: b.reps }, () => b.steps).flat());

export const duration = (w: Workout) => expand(w.blocks).reduce((a, s) => a + s.dur, 0);

export interface Bar { dur: number; frac: number | null }

/**
 * Simplified profile for small previews: ramps become flat, and very short segments
 * (such as 40/20) are merged into one bar at the height of the work intervals.
 */
export function outline(w: Workout): Bar[] {
  const steps = expand(w.blocks);
  const short = steps.reduce((a, s) => a + s.dur, 0) * 0.025;
  const out: (Bar & { short: boolean })[] = [];
  for (const s of steps) {
    const frac = s.from == null || s.to == null ? null : (s.from + s.to) / 2;
    const last = out[out.length - 1];
    const isShort = s.dur < short;
    if (last && isShort && last.short) {
      last.dur += s.dur;
      last.frac = Math.max(last.frac ?? 0, frac ?? 0);
    } else if (last && last.short === isShort && last.frac != null && frac != null && Math.abs(last.frac - frac) < 0.03) last.dur += s.dur;
    else out.push({ dur: s.dur, frac, short: isShort });
  }
  return out.map(({ dur, frac }) => ({ dur, frac }));
}

/** Assumption for segments without a power target */
export const FREE_FRACTION = 0.5;

export function fractionAt(s: Step, t: number): number | null {
  if (s.from == null || s.to == null) return null;
  return s.from + (s.to - s.from) * Math.min(1, Math.max(0, t / s.dur));
}

/** Power zone 1 to 7 according to Coggan */
export function zone(f: number): number {
  return f < 0.555 ? 1 : f < 0.755 ? 2 : f < 0.905 ? 3 : f < 1.055 ? 4 : f < 1.205 ? 5 : f < 1.505 ? 6 : 7;
}
