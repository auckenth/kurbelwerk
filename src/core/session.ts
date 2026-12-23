import { Block, expand, fractionAt, FREE_FRACTION, Step, Workout } from './workout';
import { PowerStats } from './metrics';

export interface Sample {
  /** Unix time in seconds */
  ts: number;
  power: number | null;
  cadence: number | null;
  hr: number | null;
  speed: number | null;
  target: number | null;
  /** DFA α1 of the last two minutes */
  a1?: number | null;
}

/** Segment on the time axis, power in watts */
export interface Piece {
  start: number; dur: number;
  from: number | null; to: number | null;
  /** Fraction of FTP for the zone colour */
  frac: number | null;
  state: 'done' | 'current' | 'next';
  /** Same number = same segment, even if FTP was changed within it */
  seg: number;
}

export interface Lap { start: number; end: number }

/** Position within the workout, saved so that a ride can be continued after a crash */
export interface Progress {
  blocks: Block[];
  b: number; r: number; s: number; t: number;
  elapsed: number;
  ftp: number;
  planDone: boolean;
  laps: Lap[];
  donePieces: Piece[];
  pieceStart: number; pieceT: number; seg: number;
  lapStart: number | null;
}

export type Phase = 'ready' | 'riding' | 'paused' | 'ended';

const COOLDOWN: Step = { dur: 0, from: FREE_FRACTION, to: FREE_FRACTION, text: 'Ausrollen' };

/** Runs a workout second by second. Knows nothing about Bluetooth or the user interface. */
export class Session {
  blocks: Block[];
  phase: Phase = 'ready';
  /** Position: block, repeat, step, seconds within the step */
  b = 0; r = 0; s = 0; t = 0;
  /** Seconds ridden, without pauses */
  elapsed = 0;
  ftp: number;
  samples: Sample[] = [];
  laps: Lap[] = [];
  stats = new PowerStats();
  /** true as soon as all planned segments have been ridden */
  planDone = false;

  private donePieces: Piece[] = [];
  private pieceStart = 0;
  private pieceT = 0;
  private seg = 0;
  private lapStart: number | null = null;

  constructor(readonly workout: Workout, readonly baseFtp: number) {
    this.blocks = structuredClone(workout.blocks);
    this.ftp = baseFtp;
  }

  /** Copy of the current position; samples are stored separately. */
  progress(): Progress {
    const { blocks, b, r, s, t, elapsed, ftp, planDone, laps, donePieces, pieceStart, pieceT, seg, lapStart } = this;
    return structuredClone({ blocks, b, r, s, t, elapsed, ftp, planDone, laps, donePieces, pieceStart, pieceT, seg, lapStart });
  }

  /** Continues a saved ride; it stays paused until the rider starts it. */
  restore(p: Progress, samples: Sample[]) {
    Object.assign(this, structuredClone(p));
    this.samples = samples.slice(0, p.elapsed);
    this.stats = new PowerStats();
    for (const x of this.samples) this.stats.add(x.power ?? 0);
    this.phase = 'paused';
  }

  get block(): Block | null { return this.planDone ? null : this.blocks[this.b]; }
  get step(): Step { return this.planDone ? COOLDOWN : this.blocks[this.b].steps[this.s]; }

  get targetFraction(): number | null {
    return this.planDone ? FREE_FRACTION : fractionAt(this.step, this.t);
  }
  get targetWatts(): number | null {
    const f = this.targetFraction;
    return f == null ? null : Math.round(f * this.ftp);
  }

  /** Next segment, or null at the end */
  get nextStep(): Step | null {
    if (this.planDone) return null;
    const b = this.blocks[this.b];
    if (this.s + 1 < b.steps.length) return b.steps[this.s + 1];
    if (this.r + 1 < b.reps) return b.steps[0];
    return this.blocks[this.b + 1]?.steps[0] ?? null;
  }

  ride() { if (this.phase === 'ready' || this.phase === 'paused') this.phase = 'riding'; }
  pause() { if (this.phase === 'riding') this.phase = 'paused'; }

  /** Record one ridden second and move on in the plan. */
  tick(sample: Omit<Sample, 'target'>) {
    if (this.phase !== 'riding') return;
    this.lapStart ??= sample.ts;
    this.samples.push({ ...sample, target: this.targetWatts });
    this.stats.add(sample.power ?? 0);
    this.elapsed++;
    this.t++;
    if (!this.planDone && this.t >= this.step.dur) this.advance(sample.ts + 1);
  }

  skip() { if (!this.planDone && this.phase !== 'ended') this.advance(this.now()); }

  private now() {
    const last = this.samples[this.samples.length - 1];
    return last ? last.ts + 1 : 0;
  }

  private closePiece(state: 'done' | 'current' = 'done'): Piece | null {
    const dur = this.elapsed - this.pieceStart;
    if (dur <= 0) return null;
    const at = (t: number) => {
      const f = this.planDone ? FREE_FRACTION : fractionAt(this.step, t);
      return f == null ? null : f * this.ftp;
    };
    const from = at(this.pieceT), to = at(this.t);
    return {
      start: this.pieceStart, dur, from, to, state, seg: this.seg,
      frac: from == null || to == null ? null : (from + to) / 2 / this.ftp,
    };
  }

  /** Back to the start of the previous segment; in the first segment, to its own start. */
  previous() {
    if (this.phase === 'ended') return;
    this.leaveStep(this.now());
    if (this.planDone) {
      this.planDone = false;
      this.b = this.blocks.length;
    } else if (this.s > 0) { this.s--; return; }
    else if (this.r > 0) { this.r--; this.s = this.blocks[this.b].steps.length - 1; return; }
    if (this.b === 0) return;
    const b = this.blocks[--this.b];
    this.r = b.reps - 1;
    this.s = b.steps.length - 1;
  }

  private leaveStep(ts: number) {
    const p = this.closePiece();
    if (p) this.donePieces.push(p);
    this.pieceStart = this.elapsed;
    this.closeLap(ts);
    this.seg++;
    this.t = 0;
    this.pieceT = 0;
  }

  private advance(ts: number) {
    this.leaveStep(ts);
    const b = this.blocks[this.b];
    if (++this.s < b.steps.length) return;
    this.s = 0;
    if (++this.r < b.reps) return;
    this.r = 0;
    if (++this.b >= this.blocks.length) this.planDone = true;
  }

  private closeLap(ts: number) {
    if (this.lapStart != null && ts > this.lapStart) this.laps.push({ start: this.lapStart, end: ts });
    this.lapStart = null;
  }

  /** Change FTP from now on; what has been ridden stays unchanged. */
  adjustFtp(delta: number) {
    const next = Math.min(600, Math.max(50, this.ftp + delta));
    if (next === this.ftp) return;
    const p = this.closePiece();
    if (p) this.donePieces.push(p);
    this.pieceStart = this.elapsed;
    this.pieceT = this.t;
    this.ftp = next;
  }

  canChangeReps(delta: number): boolean {
    const b = this.block;
    if (!b?.repeat || this.phase === 'ended') return false;
    const n = b.reps + delta;
    return n >= this.r + 1 && n <= 99;
  }
  changeReps(delta: number) { if (this.canChangeReps(delta)) this.block!.reps += delta; }

  end() {
    if (this.phase === 'ended') return;
    this.closeLap(this.now());
    this.phase = 'ended';
  }

  /** Steps still planned; the current one starts at skipT */
  private upcoming(): { step: Step; skipT: number }[] {
    if (this.planDone) return [];
    const b = this.blocks[this.b];
    const list = [{ step: this.step, skipT: this.t }];
    for (let r = this.r; r < b.reps; r++)
      for (let s = r === this.r ? this.s + 1 : 0; s < b.steps.length; s++) list.push({ step: b.steps[s], skipT: 0 });
    for (const step of expand(this.blocks.slice(this.b + 1))) list.push({ step, skipT: 0 });
    return list;
  }

  get remaining(): number { return this.upcoming().reduce((a, u) => a + u.step.dur - u.skipT, 0); }
  get total(): number { return this.elapsed + this.remaining; }

  /** Ridden, current and upcoming segments for the chart */
  timeline(): Piece[] {
    const out = [...this.donePieces];
    const cur = this.closePiece('current');
    if (cur) out.push(cur);
    let start = this.elapsed;
    this.upcoming().forEach(({ step, skipT }, i) => {
      const f0 = fractionAt(step, skipT), f1 = fractionAt(step, step.dur), dur = step.dur - skipT;
      out.push({
        start, dur, state: i === 0 ? 'current' : 'next', seg: this.seg + i,
        from: f0 == null ? null : f0 * this.ftp, to: f1 == null ? null : f1 * this.ftp,
        frac: step.from == null || step.to == null ? null : (step.from + step.to) / 2,
      });
      start += dur;
    });
    return out;
  }

  /** TSS refers to the FTP from intervals.icu so that the value matches the uploaded ride. */
  get tssDone() { return this.stats.tss(this.baseFtp); }

  /** Expected total: what has been ridden plus the remaining plan */
  get tssTotal() {
    const s = this.stats.clone();
    for (const { step, skipT } of this.upcoming())
      for (let t = skipT; t < step.dur; t++) s.add((fractionAt(step, t) ?? FREE_FRACTION) * this.ftp);
    return s.tss(this.baseFtp);
  }
}

/** Planned TSS of a workout */
export const plannedTss = (w: Workout) => new Session(w, 250).tssTotal;
