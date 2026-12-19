/** Berechnet aus Zielleistung und Modus den Befehl an den Rollentrainer. */

/** ERG: feste Leistung. TORQUE: festes Drehmoment, die Leistung wächst mit der Trittfrequenz. */
export type Mode = 'ERG' | 'TORQUE';

export type Command =
  | { kind: 'power'; watts: number }
  /** grade als Anteil (0.01 = 1 %) */
  | { kind: 'grade'; grade: number };

export interface Reading { power: number | null; cadence: number | null; speed: number | null }

export interface Request {
  mode: Mode;
  /** null = ohne Leistungsziel */
  watts: number | null;
  /** Trittfrequenz, bei der im Drehmoment-Modus genau die Zielleistung anliegt */
  cadence: number;
}

/** Werte für freies Fahren mit simulierter Steigung */
export const CRR = 0.004;
export const CWA = 0.51; // kg/m, Luftdichte mal cwA; Kraft = 0.5 * CWA * v²

/** Leistung bei festem Drehmoment: 200 W bei 80 U/min ergeben 250 W bei 100 U/min. */
export const torquePower = (watts: number, reference: number, cadence: number) => (watts * cadence) / reference;

export class ResistanceControl {
  private cadence: number | null = null;

  /** Einmal pro Sekunde aufrufen. */
  update(req: Request, r: Reading): Command {
    // Leicht geglättet, damit einzelne Messwerte den Widerstand nicht springen lassen
    this.cadence = r.cadence == null ? null : this.cadence == null ? r.cadence : this.cadence + 0.7 * (r.cadence - this.cadence);
    if (req.watts == null) return { kind: 'grade', grade: 0.01 };
    if (req.mode === 'ERG' || this.cadence == null) return { kind: 'power', watts: Math.round(req.watts) };
    return { kind: 'power', watts: Math.round(torquePower(req.watts, req.cadence, this.cadence)) };
  }
}
