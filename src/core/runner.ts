import type { SensorHub } from '../ble/hub';
import { Mode, resistance } from './control';
import { Dfa, dfaAlpha1, recentBeats } from './dfa';
import { rmssd } from './metrics';
import { Session } from './session';
import type { Workout } from './workout';

/** So lange darf die Kurbel stehen, bevor die Einheit pausiert. */
const AUTO_PAUSE_S = 3;
const MAX_GAP_S = 5;

/** Verbindet Einheit, Sensoren und Widerstandsregelung im Sekundentakt. */
export class Runner {
  readonly session: Session;
  /** [Unix-Zeit in s, RR in ms] */
  readonly rr: [number, number][] = [];
  /** Vom Fahrer gedrückte Pause endet nicht durch Weitertreten. */
  manualPause = false;
  private lastSecond = Math.floor(Date.now() / 1000);
  private idle = 0;
  private cadenceSeen = false;
  /** Wird alle 2 s aus den letzten zwei Minuten berechnet */
  dfa: Dfa | null = null;
  private timer: ReturnType<typeof setInterval>;
  onTick: () => void = () => {};

  constructor(
    readonly workout: Workout, ftp: number, readonly hub: SensorHub, public mode: Mode,
    private readonly opts: { defaultCadence: number },
  ) {
    this.session = new Session(workout, ftp);
    hub.onData = () => {
      this.poll();
      // Im Torque-Modus jedem Messwert sofort folgen, nicht erst im nächsten Sekundentakt
      if (this.mode === 'TORQUE' && this.session.phase === 'riding') this.steer();
    };
    hub.onRR = rr => {
      if (this.session.phase !== 'riding') return;
      const ts = Date.now() / 1000;
      for (const x of rr) this.rr.push([ts, x]);
    };
    // Auch eingehende Sensordaten treiben den Takt an, falls Android den Timer drosselt.
    this.timer = setInterval(() => this.poll(), 250);
  }

  get referenceCadence() { return this.session.step.cadence ?? this.opts.defaultCadence; }
  get autoPaused() { return this.session.phase === 'paused' && !this.manualPause; }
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
    if ((r.cadence ?? 0) > 25) this.cadenceSeen = true;
    // Die Leistung zählt nur ohne Trittfrequenz, denn ein auslaufendes Schwungrad meldet noch Watt.
    const pedalling = this.cadenceSeen && r.cadence != null ? r.cadence > 25 : (r.power ?? 0) > 25;
    if (pedalling) {
      this.idle = 0;
      // Gestartet wird nur von Hand; Treten beendet lediglich eine automatische Pause.
      if (this.autoPaused) s.ride();
    } else if (++this.idle >= AUTO_PAUSE_S) s.pause();
    if (ts % 2 === 0) {
      const beats = s.phase === 'riding' ? recentBeats(this.rr) : null;
      // Bleiben nach einem Pulseinbruch zu wenige Schläge übrig, gilt der letzte Wert weiter.
      this.dfa = beats && (dfaAlpha1(beats) ?? this.dfa);
    }
    s.tick({ ts, a1: this.dfa?.alpha ?? null, power: r.power, cadence: r.cadence, speed: r.speed, hr: this.hub.heartRate });
    this.steer();
  }

  private steer() {
    const s = this.session;
    if (s.phase !== 'riding') { this.hub.send({ kind: 'grade', grade: 0 }); return; }
    this.hub.send(resistance({
      mode: this.mode, watts: s.targetWatts, cadence: this.referenceCadence,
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
