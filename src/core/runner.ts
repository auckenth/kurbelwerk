import type { SensorHub } from '../ble/hub';
import { Mode, ResistanceControl, SimMethod } from './control';
import { rmssd } from './metrics';
import { Session } from './session';
import type { Workout } from './workout';

const AUTO_PAUSE_S = 4;
const MAX_GAP_S = 5;

/** Verbindet Einheit, Sensoren und Widerstandsregelung im Sekundentakt. */
export class Runner {
  readonly session: Session;
  /** [Unix-Zeit in s, RR in ms] */
  readonly rr: [number, number][] = [];
  /** Vom Fahrer gedrückte Pause endet nicht durch Weitertreten. */
  manualPause = false;
  private control = new ResistanceControl();
  private lastSecond = Math.floor(Date.now() / 1000);
  private idle = 0;
  private timer: ReturnType<typeof setInterval>;
  onTick: () => void = () => {};

  constructor(
    readonly workout: Workout, ftp: number, readonly hub: SensorHub, public mode: Mode,
    private readonly opts: { simMethod: SimMethod; defaultCadence: number },
  ) {
    this.session = new Session(workout, ftp);
    hub.onData = () => this.poll();
    hub.onRR = rr => {
      if (this.session.phase !== 'riding') return;
      const ts = Date.now() / 1000;
      for (const x of rr) this.rr.push([ts, x]);
    };
    // Auch eingehende Sensordaten treiben den Takt an, falls Android den Timer drosselt.
    this.timer = setInterval(() => this.poll(), 250);
  }

  get referenceCadence() { return this.session.step.cadence ?? this.opts.defaultCadence; }
  get hrv() { return rmssd(this.rr.slice(-60).map(x => x[1])); }

  poll() {
    const now = Math.floor(Date.now() / 1000);
    const passed = now - this.lastSecond;
    if (passed <= 0) return;
    // Kurze Aussetzer auffüllen; war die App länger angehalten, gilt das als Pause.
    const n = passed <= MAX_GAP_S ? passed : 1;
    this.lastSecond = now;
    for (let i = n - 1; i >= 0; i--) this.second(now - i);
    this.onTick();
  }

  private second(ts: number) {
    const s = this.session;
    if (s.phase === 'ended') return;
    const r = this.hub.reading;
    if ((r.cadence ?? 0) > 25 || (r.power ?? 0) > 25) {
      this.idle = 0;
      if (!this.manualPause) s.ride();
    } else if (++this.idle >= AUTO_PAUSE_S) s.pause();
    s.tick({ ts, power: r.power, cadence: r.cadence, speed: r.speed, hr: this.hub.heartRate });
    this.steer();
  }

  private steer() {
    const s = this.session;
    if (s.phase !== 'riding') { this.hub.send({ kind: 'grade', grade: 0 }); return; }
    this.hub.send(this.control.update({
      mode: this.mode, watts: s.targetWatts, cadence: this.referenceCadence,
      simMethod: this.hub.features.simulation ? this.opts.simMethod : 'power',
    }, this.hub.reading));
  }

  togglePause() {
    const s = this.session;
    if (s.phase === 'riding') { this.manualPause = true; s.pause(); }
    else { this.manualPause = false; this.idle = 0; s.ride(); }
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
