import type { Block, Step, Workout } from '../core/workout';
import { dayOffset, localDate, Plan } from './intervals';

const st = (min: number, from: number, to = from, cadence?: number, text?: string): Step =>
  ({ dur: Math.round(min * 60), from, to, ...(cadence ? { cadence } : {}), ...(text ? { text } : {}) });
const one = (...steps: Step[]): Block[] => steps.map(s => ({ reps: 1, repeat: false, steps: [s] }));
const rep = (reps: number, ...steps: Step[]): Block => ({ reps, repeat: true, steps });

const UNITS: Record<string, [string, number, Block[]]> = {
  threshold: ['Schwelle 4 × 8 min', 78, [
    ...one(st(10, 0.45, 0.75, undefined, 'Einfahren')), rep(3, st(0.5, 1.15, 1.15, 105), st(0.5, 0.5)), ...one(st(3, 0.55)),
    rep(4, st(8, 0.98, 0.98, 80, 'Ruhig bleiben, rund treten'), st(3, 0.5)), ...one(st(8, 0.6, 0.4, undefined, 'Ausfahren')),
  ]],
  short: ['VO2max 40/20, 3 Serien', 72, [
    ...one(st(12, 0.45, 0.8)), rep(10, st(40 / 60, 1.2), st(20 / 60, 0.5)), ...one(st(5, 0.5)), rep(10, st(40 / 60, 1.2), st(20 / 60, 0.5)),
    ...one(st(5, 0.5)), rep(10, st(40 / 60, 1.2), st(20 / 60, 0.5)), ...one(st(10, 0.55, 0.4)),
  ]],
  base: ['Grundlage 2 h mit Tempo', 99, [...one(st(15, 0.5, 0.62), st(30, 0.67)), rep(3, st(15, 0.82), st(5, 0.62)), ...one(st(10, 0.55))]],
  sweet: ['Sweet Spot 2 × 15 + Grundlage', 106, [...one(st(15, 0.5, 0.75)), rep(2, st(15, 0.9), st(5, 0.55)), ...one(st(50, 0.66), st(15, 0.55))]],
  easy: ['Locker 1 h', 36, one(st(10, 0.5, 0.6), st(45, 0.62), st(5, 0.5))],
};
/** Offset from today in days, workout */
const DAYS: [number, string][] = [[-4, 'easy'], [-2, 'sweet'], [-1, 'easy'], [0, 'threshold'], [1, 'short'], [3, 'base'], [4, 'easy'], [5, 'sweet'], [7, 'base'], [8, 'threshold'], [10, 'short'], [12, 'easy']];

/** Sample plan for demo mode */
export function demoPlan(): Plan {
  return {
    fetchedAt: Date.now(), unstructured: [],
    workouts: DAYS.map(([day, key]): Workout => {
      const [name, load, blocks] = UNITS[key];
      return { id: `demo-${day}`, name, load, date: localDate(dayOffset(day)), blocks };
    }),
  };
}
