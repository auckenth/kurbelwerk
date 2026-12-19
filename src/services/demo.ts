import type { Step, Workout } from '../core/workout';
import { dayOffset, localDate, Plan } from './intervals';

const st = (min: number, from: number, to = from, cadence?: number, text?: string): Step =>
  ({ dur: Math.round(min * 60), from, to, ...(cadence ? { cadence } : {}), ...(text ? { text } : {}) });
const one = (s: Step) => ({ reps: 1, repeat: false, steps: [s] });

/** Beispielplan für den Demobetrieb */
export function demoPlan(): Plan {
  const w = (day: number, name: string, load: number, blocks: Workout['blocks']): Workout =>
    ({ id: `demo-${day}`, name, load, date: localDate(dayOffset(day)), blocks });
  return {
    fetchedAt: Date.now(), unstructured: [],
    workouts: [
      w(0, 'Schwelle 4 × 8 min', 78, [
        one(st(10, 0.45, 0.75, undefined, 'Einfahren')),
        { reps: 3, repeat: true, steps: [st(0.5, 1.15, 1.15, 105), st(0.5, 0.5)] },
        one(st(3, 0.55)),
        { reps: 4, repeat: true, steps: [st(8, 0.98, 0.98, 92, 'Ruhig bleiben, rund treten'), st(3, 0.5)] },
        one(st(8, 0.6, 0.4, undefined, 'Ausfahren')),
      ]),
      w(1, 'Grundlage mit Antritten', 52, [
        one(st(10, 0.45, 0.65)),
        { reps: 5, repeat: true, steps: [st(9, 0.68), st(0.25, 1.7, 1.7, 110), st(0.75, 0.5)] },
        one(st(8, 0.6, 0.45)),
      ]),
      w(2, 'VO2max 5 × 3 min', 66, [
        one(st(12, 0.45, 0.8)),
        { reps: 5, repeat: true, steps: [st(3, 1.18, 1.18, 100), st(3, 0.45)] },
        one(st(10, 0.55, 0.4)),
      ]),
    ],
  };
}
