/** Berechnet aus Zielleistung und Modus den Befehl an den Rollentrainer. */

export type Mode = 'ERG' | 'SIM';
export type SimMethod = 'grade' | 'power';

export type Command =
  | { kind: 'power'; watts: number }
  /** grade als Anteil (0.01 = 1 %) */
  | { kind: 'grade'; grade: number };

export interface Reading { power: number | null; cadence: number | null; speed: number | null }

export interface Request {
  mode: Mode;
  /** null = ohne Leistungsziel */
  watts: number | null;
  cadence: number;
  simMethod: SimMethod;
}

/** Fahrmodell, das der Trainer bei FTMS-Simulation verwendet */
export const CRR = 0.004;
export const CWA = 0.51; // kg/m, Luftdichte mal cwA; Kraft = 0.5 * CWA * v²
const ROAD_DRAG = 0.5 * CWA;
const WEIGHT = 85 * 9.81;
const DEFAULT_RATIO = 30 / 3.6 / 90; // m/s je U/min
const MIN_GRADE = -0.1, MAX_GRADE = 0.2;

export const roadPower = (v: number, grade: number) => v * (WEIGHT * (grade + CRR) + ROAD_DRAG * v * v);
export const gradeFor = (watts: number, v: number) => (watts / v - ROAD_DRAG * v * v) / WEIGHT - CRR;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export class ResistanceControl {
  /** Geschwindigkeit je Trittfrequenz, also der eingelegte Gang */
  private ratio = DEFAULT_RATIO;
  private ratios: number[] = [];
  /** Korrektur für Gewicht und Modell des jeweiligen Trainers */
  private bias = 0;
  private lastBase = 0;
  private steady = 0;
  private powerAvg: number | null = null;
  private cadenceAvg: number | null = null;

  /** Einmal pro Sekunde aufrufen. */
  update(req: Request, r: Reading): Command {
    this.powerAvg = r.power == null ? null : this.powerAvg == null ? r.power : this.powerAvg + 0.25 * (r.power - this.powerAvg);
    this.cadenceAvg = r.cadence == null ? null : this.cadenceAvg == null ? r.cadence : this.cadenceAvg + 0.5 * (r.cadence - this.cadenceAvg);
    if (req.watts == null) return { kind: 'grade', grade: 0.01 };
    if (req.mode === 'ERG') return { kind: 'power', watts: Math.round(req.watts) };
    return req.simMethod === 'power' ? this.emulate(req.watts, req.cadence) : this.simulate(req.watts, req.cadence, r);
  }

  /**
   * Leistungskurve: Der Trainer bleibt technisch im ERG-Betrieb, das Ziel folgt aber
   * der Trittfrequenz wie auf einer Steigung. Unabhängig vom eingelegten Gang.
   */
  private emulate(watts: number, ref: number): Command {
    const vRef = DEFAULT_RATIO * ref;
    const v = DEFAULT_RATIO * (this.cadenceAvg && this.cadenceAvg > 20 ? this.cadenceAvg : ref);
    // Auf flachem Gefälle würde das Modell unter null fallen, daher Steigung mindestens 0.
    const g = Math.max(0, gradeFor(watts, vRef));
    const w = watts * (roadPower(v, g) / roadPower(vRef, g));
    return { kind: 'power', watts: Math.round(clamp(w, 20, Math.max(watts * 2.5, 100))) };
  }

  /** Echte Steigungssimulation: Steigung so wählen, dass bei Referenztrittfrequenz das Ziel anliegt. */
  private simulate(watts: number, ref: number, r: Reading): Command {
    const pedalling = (r.cadence ?? 0) > 40 && (r.speed ?? 0) > 1.5 && (r.power ?? 0) > 10;
    if (pedalling) {
      this.ratios.push(r.speed! / r.cadence!);
      if (this.ratios.length > 5) this.ratios.shift();
      const median = [...this.ratios].sort((a, b) => a - b)[this.ratios.length >> 1];
      if (this.ratios.length >= 3 && Math.abs(median / this.ratio - 1) > 0.03) this.ratio = median;
    } else this.ratios = [];

    const base = gradeFor(watts, this.ratio * ref);
    // Nach Zielwechsel oder Schalten erst einschwingen lassen, dann langsam nachregeln.
    this.steady = pedalling && Math.abs(base - this.lastBase) < 0.002 ? this.steady + 1 : 0;
    this.lastBase = base;
    if (this.steady > 6 && this.powerAvg != null) {
      const v = r.speed!;
      const error = roadPower(v, base) - this.powerAvg;
      this.bias = clamp(this.bias + clamp((0.06 * error) / (v * WEIGHT), -0.002, 0.002), -0.06, 0.06);
    }
    return { kind: 'grade', grade: clamp(base + this.bias, MIN_GRADE, MAX_GRADE) };
  }
}
