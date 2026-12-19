import { describe, expect, it, vi } from 'vitest';
import { Session } from '../src/core/session';
import { outline, Step, Workout } from '../src/core/workout';

vi.mock('../src/ui/parts', () => ({}));
const { averages } = await import('../src/ui/Chart');

const st = (dur: number, f: number): Step => ({ dur, from: f, to: f });
const workout = (...blocks: Workout['blocks']): Workout => ({ id: 'x', name: 'x', date: '', blocks });
const ride = (s: Session, n: number) => {
  s.ride();
  for (let i = 0; i < n; i++) s.tick({ ts: 1000 + s.elapsed, power: s.targetWatts, cadence: 90, hr: 100 + s.b * 10, speed: 8 });
};

describe('Durchschnitte im Diagramm', () => {
  const long = workout({ reps: 1, repeat: false, steps: [st(300, 0.5)] }, { reps: 1, repeat: false, steps: [st(300, 1)] });
  it('gibt jedem breiten Abschnitt Leistung und HF, dem laufenden den bisherigen Schnitt', () => {
    const s = new Session(long, 200);
    ride(s, 400);
    expect(averages(s.timeline(), s.samples, s.elapsed, 1)).toMatchObject([
      { start: 0, dur: 300, power: 100, hr: 100 }, { start: 300, dur: 100, power: 200, hr: 110 },
    ]);
  });
  it('teilt einen Abschnitt nicht, wenn darin die FTP geändert wurde', () => {
    const s = new Session(long, 200);
    ride(s, 100);
    s.adjustFtp(10);
    ride(s, 100);
    expect(averages(s.timeline(), s.samples, s.elapsed, 1)).toMatchObject([{ dur: 200, count: 1 }]);
  });
  it('fasst 40/20 zu einer Angabe zusammen', () => {
    const s = new Session(workout({ reps: 1, repeat: false, steps: [st(300, 0.5)] }, { reps: 10, repeat: true, steps: [st(40, 1.2), st(20, 0.5)] }, { reps: 1, repeat: false, steps: [st(300, 0.5)] }), 200);
    // Die angefangene Pause danach darf den Schnitt nicht verwässern.
    ride(s, 1000);
    const a = averages(s.timeline(), s.samples, s.elapsed, 0.4);
    expect(a.length).toBe(2);
    expect(a[1]).toMatchObject({ start: 300, dur: 600, count: 20 });
    expect(a[1].power).toBeCloseTo((240 * 40 + 100 * 20) / 60);
  });
});

describe('Vorschaubild', () => {
  it('zeigt 40/20 als einen Balken auf Belastungshöhe', () => {
    const bars = outline(workout({ reps: 1, repeat: false, steps: [st(900, 0.5)] }, { reps: 10, repeat: true, steps: [st(40, 1.2), st(20, 0.5)] }, { reps: 1, repeat: false, steps: [st(600, 0.5)] }));
    expect(bars).toEqual([{ dur: 900, frac: 0.5 }, { dur: 600, frac: 1.2 }, { dur: 600, frac: 0.5 }]);
  });
});
