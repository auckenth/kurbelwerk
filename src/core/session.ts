import { Block, expand, fractionAt, FREE_FRACTION, Step, Workout } from './workout';
import { PowerStats } from './metrics';

export interface Sample {
  /** Unix-Zeit in Sekunden */
  ts: number;
  power: number | null;
  cadence: number | null;
  hr: number | null;
  speed: number | null;
  target: number | null;
  /** DFA α1 der letzten zwei Minuten */
  a1?: number | null;
}

/** Abschnitt auf der Zeitachse, Leistung in Watt */
export interface Piece {
  start: number; dur: number;
  from: number | null; to: number | null;
  /** Anteil der FTP für die Zonenfarbe */
  frac: number | null;
  state: 'done' | 'current' | 'next';
  /** Gleiche Nummer = gleicher Abschnitt, auch wenn die FTP darin geändert wurde */
  seg: number;
}

export interface Lap { start: number; end: number }

export type Phase = 'ready' | 'riding' | 'paused' | 'ended';

const COOLDOWN: Step = { dur: 0, from: FREE_FRACTION, to: FREE_FRACTION, text: 'Ausrollen' };

/** Ablauf einer Einheit im Sekundentakt. Kennt weder Bluetooth noch Oberfläche. */
export class Session {
  blocks: Block[];
  phase: Phase = 'ready';
  /** Position: Block, Wiederholung, Schritt, Sekunden im Schritt */
  b = 0; r = 0; s = 0; t = 0;
  /** gefahrene Sekunden ohne Pausen */
  elapsed = 0;
  ftp: number;
  samples: Sample[] = [];
  laps: Lap[] = [];
  stats = new PowerStats();
  /** true, sobald alle geplanten Abschnitte gefahren sind */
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

  get block(): Block | null { return this.planDone ? null : this.blocks[this.b]; }
  get step(): Step { return this.planDone ? COOLDOWN : this.blocks[this.b].steps[this.s]; }

  get targetFraction(): number | null {
    return this.planDone ? FREE_FRACTION : fractionAt(this.step, this.t);
  }
  get targetWatts(): number | null {
    const f = this.targetFraction;
    return f == null ? null : Math.round(f * this.ftp);
  }

  /** Nächster Abschnitt oder null am Ende */
  get nextStep(): Step | null {
    if (this.planDone) return null;
    const b = this.blocks[this.b];
    if (this.s + 1 < b.steps.length) return b.steps[this.s + 1];
    if (this.r + 1 < b.reps) return b.steps[0];
    return this.blocks[this.b + 1]?.steps[0] ?? null;
  }

  ride() { if (this.phase === 'ready' || this.phase === 'paused') this.phase = 'riding'; }
  pause() { if (this.phase === 'riding') this.phase = 'paused'; }

  /** Eine gefahrene Sekunde aufzeichnen und im Plan weitergehen. */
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

  /** Zurück an den Anfang des vorhergehenden Abschnitts; im ersten Abschnitt an dessen Anfang. */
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

  /** FTP ab jetzt ändern; bereits Gefahrenes bleibt unverändert. */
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

  /** Noch geplante Schritte; der aktuelle beginnt bei skipT */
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

  /** Gefahrene, aktuelle und kommende Abschnitte für die Grafik */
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

  /** TSS bezieht sich auf die FTP aus intervals.icu, damit der Wert zur hochgeladenen Fahrt passt. */
  get tssDone() { return this.stats.tss(this.baseFtp); }

  /** Voraussichtlicher Gesamtwert: Gefahrenes plus verbleibender Plan */
  get tssTotal() {
    const s = this.stats.clone();
    for (const { step, skipT } of this.upcoming())
      for (let t = skipT; t < step.dur; t++) s.add((fractionAt(step, t) ?? FREE_FRACTION) * this.ftp);
    return s.tss(this.baseFtp);
  }
}

/** Geplanter TSS einer Einheit */
export const plannedTss = (w: Workout) => new Session(w, 250).tssTotal;
