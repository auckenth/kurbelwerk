import type { SensorHub } from '../ble/hub';
import { cadenceEase, lowCadence, Mode, rampEase, resistance } from './control';
import { Dfa, dfaAlpha1, recentBeats } from './dfa';
import { rmssd } from './metrics';
import { Progress, Sample, Session } from './session';
import type { Workout } from './workout';

/** How long the cranks may be still before the workout pauses. */
const AUTO_PAUSE_S = 3;
const MAX_GAP_S = 5;

/** What is needed to continue a ride that was cut off */
export interface Recording { progress: Progress; samples: Sample[]; rr: [number, number][] }

/** Connects workout, sensors and resistance control once per second. */
export class Runner {
  readonly session: Session;
  /** [Unix time in s, RR in ms] */
  readonly rr: [number, number][] = [];
  /** A pause set by the rider does not end when pedalling resumes. */
  manualPause = false;
  private lastSecond = Math.floor(Date.now() / 1000);
  private idle = 0;
  private cadenceSeen = false;
  /** Seconds pedalled since the last start or pause */
  private sinceStart = 0;
  /** Calculated every 2 s from the last two minutes */
  dfa: Dfa | null = null;
  private timer: ReturnType<typeof setInterval>;
  onTick: () => void = () => {};

  constructor(
    readonly workout: Workout, ftp: number, readonly hub: SensorHub, public mode: Mode,
    private readonly opts: { defaultCadence: number }, recording?: Recording,
  ) {
    this.session = new Session(workout, ftp);
    if (recording) {
      this.session.restore(recording.progress, recording.samples);
      this.rr.push(...recording.rr);
      // Continuing is just as manual as starting.
      this.manualPause = true;
    }
    hub.onData = () => {
      this.poll();
      // Follow every reading at once instead of waiting for the next one-second tick
      if (this.session.phase === 'riding') this.steer();
    };
    hub.onRR = rr => {
      if (this.session.phase !== 'riding') return;
      const ts = Date.now() / 1000;
      for (const x of rr) this.rr.push([ts, x]);
    };
    // Incoming sensor data also drives the clock in case Android throttles the timer.
    this.timer = setInterval(() => this.poll(), 250);
  }

  get referenceCadence() { return this.session.step.cadence ?? this.opts.defaultCadence; }
  get autoPaused() { return this.session.phase === 'paused' && !this.manualPause; }
  /** ERG is holding back because the cadence is too low. */
  get easing() { return this.session.phase === 'riding' && this.mode === 'ERG' && this.session.targetWatts != null && this.cadenceFactor < 1; }
  private get cadenceFactor() {
    const { cadence } = this.hub.reading;
    // Some trainers always report a cadence of 0.
    return cadence == null || !this.cadenceSeen ? 1 : cadenceEase(cadence, lowCadence(this.session.step.cadence));
  }
  get hrv() { return rmssd(this.rr.slice(-60).map(x => x[1])); }

  poll() {
    const now = Math.floor(Date.now() / 1000);
    const passed = now - this.lastSecond;
    if (passed <= 0) return;
    // Fill in short gaps; if the app was suspended for longer, that counts as a pause.
    const n = passed <= MAX_GAP_S ? passed : 1;
    this.lastSecond = now;
    for (let i = n - 1; i >= 0; i--) this.second(now - i);
    this.onTick();
  }

  private second(ts: number) {
    const s = this.session;
    if (s.phase === 'ended') return;
    const r = this.hub.reading;
    if ((r.cadence ?? 0) > 25) this.cadenceSeen = true;
    // Power only counts when there is no cadence, because a coasting flywheel still reports watts.
    const pedalling = this.cadenceSeen && r.cadence != null ? r.cadence > 25 : (r.power ?? 0) > 25;
    if (pedalling) {
      this.idle = 0;
      // Starting is always manual; pedalling only ends an automatic pause.
      if (this.autoPaused) { this.sinceStart = 0; s.ride(); }
    } else if (++this.idle >= AUTO_PAUSE_S) s.pause();
    if (ts % 2 === 0) {
      const beats = s.phase === 'riding' ? recentBeats(this.rr) : null;
      // If too few beats remain after a heart rate dip, the last value stays valid.
      this.dfa = beats && (dfaAlpha1(beats) ?? this.dfa);
    }
    s.tick({ ts, a1: this.dfa?.alpha ?? null, power: r.power, cadence: r.cadence, speed: r.speed, hr: this.hub.heartRate });
    this.steer();
    if (pedalling && s.phase === 'riding') this.sinceStart++;
  }

  private steer() {
    const s = this.session;
    if (s.phase !== 'riding') { this.hub.send({ kind: 'grade', grade: 0 }); return; }
    this.hub.send(resistance({
      mode: this.mode, watts: s.targetWatts, cadence: this.referenceCadence,
      ease: Math.min(rampEase(this.sinceStart), this.cadenceFactor),
    }, this.hub.reading));
  }

  togglePause() {
    const s = this.session;
    if (s.phase === 'riding') { this.manualPause = true; s.pause(); }
    else { this.manualPause = false; this.idle = this.sinceStart = 0; s.ride(); }
    this.steer();
    this.onTick();
  }
  setMode(m: Mode) { this.mode = m; this.steer(); this.onTick(); }
  act(f: (s: Session) => void) { f(this.session); this.steer(); this.onTick(); }

  stop() {
    clearInterval(this.timer);
    this.session.end();
    this.hub.onData = () => {};
    this.hub.onRR = () => {};
    this.hub.send({ kind: 'grade', grade: 0 });
  }
}
