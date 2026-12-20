import { Command, CRR, CWA } from '../core/control';

const roadPower = (v: number, grade: number) => v * (85 * 9.81 * (grade + CRR) + 0.5 * CWA * v * v);

/** Rider and trainer for demo mode. */
export class SimulatedRider {
  command: Command = { kind: 'grade', grade: 0 };
  baseCadence = 88;
  /** Gear: m/s per rpm */
  gear = 0.1;
  pedalling = true;
  /** Cadence variation, 0 = constant */
  wobble = 1;
  private t = 0;
  private power = 0;
  private cadence = 0;
  private hr = 92;
  private drift = 0;
  private lastNoise = 0;

  step() {
    this.t++;
    const wanted = this.pedalling ? this.baseCadence + this.wobble * (4 * Math.sin(this.t / 23) + 2 * Math.sin(this.t / 5)) : 0;
    this.cadence += 0.5 * (wanted - this.cadence);
    const v = this.cadence * this.gear;
    const goal = this.cadence < 20 ? 0 : this.command.kind === 'power'
      ? this.command.watts
      : Math.max(0, roadPower(v, this.command.grade));
    this.power += 0.5 * (goal - this.power);
    const jitter = this.power > 20 ? 5 * Math.sin(this.t * 1.7) + 3 * Math.sin(this.t * 2.9) : 0;
    const power = Math.max(0, Math.round(this.power + jitter));
    this.hr += 0.025 * (95 + this.power * 0.27 - this.hr);
    const rr: number[] = [];
    for (let sum = 0; sum + 30000 / this.hr < 1000;) {
      // With increasing load the beats lose their correlation and α1 drops.
      const load = Math.min(1, Math.max(0, (this.hr - 110) / 60));
      const noise = Math.random() - 0.5;
      this.drift = 0.96 * this.drift + 5 * (1 - load) * (Math.random() - 0.5);
      const x = 60000 / this.hr + this.drift + 6 * noise - 5 * load * this.lastNoise;
      this.lastNoise = noise;
      rr.push(x);
      sum += x;
    }
    return { power, cadence: Math.round(this.cadence * 2) / 2, speed: v, hr: Math.round(this.hr), rr };
  }
}
