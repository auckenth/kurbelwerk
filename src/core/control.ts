/** Derives the trainer command from target power and mode. */

/** ERG: fixed power. TORQUE: fixed torque, so power rises with cadence. */
export type Mode = 'ERG' | 'TORQUE';

export type Command =
  | { kind: 'power'; watts: number }
  /** grade as a fraction (0.01 = 1 %) */
  | { kind: 'grade'; grade: number };

export interface Reading { power: number | null; cadence: number | null; speed: number | null }

export interface Request {
  mode: Mode;
  /** null = no power target */
  watts: number | null;
  /** Cadence at which torque mode yields exactly the target power */
  cadence: number;
  /** Share of the target power in ERG mode, 1 = all of it */
  ease?: number;
}

/** Below this cadence ERG backs off, otherwise the resistance rises until the cranks stop. */
const LOW_CADENCE = 50;
const MIN_EASE = 0.3;
/** After a pause, ERG starts at half the target and reaches all of it after this many seconds. */
const RAMP_S = 8;

/** Cadence below which ERG backs off; lower if the workout itself asks for a low cadence. */
export const lowCadence = (planned?: number) => Math.min(LOW_CADENCE, 0.8 * (planned ?? Infinity));

/** Falls with the square of the cadence, so that the torque on the pedals drops as well. */
export const cadenceEase = (cadence: number, limit: number) =>
  Math.min(1, Math.max(MIN_EASE, (cadence / limit) ** 2));

/** Rises from one half to 1 in the first seconds after a start */
export const rampEase = (seconds: number) => Math.min(1, 0.5 + (0.5 * seconds) / RAMP_S);

/** Values for free riding with a simulated grade */
export const CRR = 0.004;
export const CWA = 0.51; // kg/m, air density times CdA; force = 0.5 * CWA * v²

/** Power at fixed torque: 200 W at 80 rpm become 250 W at 100 rpm. */
export const torquePower = (watts: number, reference: number, cadence: number) => (watts * cadence) / reference;

/** Command for the current reading; deliberately unsmoothed so that the resistance follows at once. */
export function resistance(req: Request, r: Reading): Command {
  if (req.watts == null) return { kind: 'grade', grade: 0.01 };
  if (req.mode === 'ERG') return { kind: 'power', watts: Math.round(req.watts * (req.ease ?? 1)) };
  if (r.cadence == null) return { kind: 'power', watts: Math.round(req.watts) };
  return { kind: 'power', watts: Math.round(torquePower(req.watts, req.cadence, r.cadence)) };
}
