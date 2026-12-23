import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SensorHub } from '../src/ble/hub';
import { dfaAlpha1, recentBeats, repair } from '../src/core/dfa';
import { Runner } from '../src/core/runner';
import { Session } from '../src/core/session';
import type { Step, Workout } from '../src/core/workout';

const step = (dur: number, f: number): Step => ({ dur, from: f, to: f });
const workout: Workout = {
  id: 'x', name: 'x', date: '2026-12-19',
  blocks: [
    { reps: 1, repeat: false, steps: [step(60, 0.5)] },
    { reps: 2, repeat: true, steps: [step(30, 1.1), step(30, 0.5)] },
    { reps: 1, repeat: false, steps: [step(60, 0.4)] },
  ],
};

describe('Auto pause', () => {
  const hub = {
    reading: { power: null as number | null, cadence: null as number | null, speed: null as number | null },
    heartRate: 120, features: { power: true, simulation: true }, send: vi.fn(), onData: () => {}, onRR: () => {},
  };
  let r: Runner;
  const pass = (s: number) => vi.advanceTimersByTime(s * 1000);
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_760_000_000_000 });
    hub.reading = { power: null, cadence: null, speed: null };
    r = new Runner(workout, 250, hub as unknown as SensorHub, 'ERG', { defaultCadence: 90 });
  });
  afterEach(() => { r.stop(); vi.useRealTimers(); });

  it('only starts manually, even if the rider is already pedalling', () => {
    hub.reading = { power: 150, cadence: 85, speed: 8 };
    pass(30);
    expect(r.session.phase).toBe('ready');
    expect(r.session.samples.length).toBe(0);
    r.togglePause();
    pass(5);
    expect(r.session.phase).toBe('riding');
    expect(r.session.elapsed).toBe(5);
  });
  it('waits for pedalling after the start', () => {
    r.togglePause();
    pass(10);
    expect(r.autoPaused).toBe(true);
    hub.reading = { power: 150, cadence: 85, speed: 8 };
    pass(2);
    expect(r.session.phase).toBe('riding');
  });
  it('pauses when pedalling stops and resumes with it', () => {
    hub.reading = { power: 150, cadence: 85, speed: 8 };
    r.togglePause();
    pass(20);
    expect(r.session.phase).toBe('riding');
    // The flywheel is coasting: power is still reported, the cranks are still
    hub.reading = { power: 60, cadence: 0, speed: 6 };
    pass(4);
    expect(r.session.phase).toBe('paused');
    expect(r.autoPaused).toBe(true);
    expect(hub.send).toHaveBeenLastCalledWith({ kind: 'grade', grade: 0 });
    const elapsed = r.session.elapsed;
    pass(60);
    expect(r.session.elapsed).toBe(elapsed);
    hub.reading = { power: 150, cadence: 80, speed: 8 };
    pass(2);
    expect(r.session.phase).toBe('riding');
  });
  it('stays paused after a manual pause, even if pedalling continues', () => {
    hub.reading = { power: 150, cadence: 85, speed: 8 };
    r.togglePause();
    pass(5);
    r.togglePause();
    pass(10);
    expect(r.session.phase).toBe('paused');
    expect(r.autoPaused).toBe(false);
    r.togglePause();
    pass(2);
    expect(r.session.phase).toBe('riding');
  });
  it('updates the resistance at once for every reading in torque mode', () => {
    hub.reading = { power: 125, cadence: 90, speed: 8 };
    r.setMode('TORQUE');
    r.togglePause();
    pass(5);
    expect(hub.send).toHaveBeenLastCalledWith({ kind: 'power', watts: 125 });
    hub.reading = { power: 125, cadence: 108, speed: 9 };
    hub.onData();
    expect(hub.send).toHaveBeenLastCalledWith({ kind: 'power', watts: 150 });
  });
  const watts = () => (hub.send.mock.lastCall![0] as { watts: number }).watts;
  it('raises the power gradually after the start and after a pause', () => {
    hub.reading = { power: 125, cadence: 90, speed: 8 };
    r.togglePause();
    expect(watts()).toBe(63);
    pass(5);
    expect(watts()).toBeGreaterThan(80);
    expect(watts()).toBeLessThan(125);
    pass(5);
    expect(watts()).toBe(125);
    hub.reading = { power: 0, cadence: 0, speed: 5 };
    pass(5);
    expect(r.autoPaused).toBe(true);
    hub.reading = { power: 60, cadence: 90, speed: 8 };
    pass(1);
    expect(watts()).toBe(63);
    pass(10);
    expect(watts()).toBe(125);
  });
  it('backs off in ERG mode when the cadence collapses and recovers with it', () => {
    hub.reading = { power: 125, cadence: 90, speed: 8 };
    r.togglePause();
    pass(12);
    hub.reading = { power: 125, cadence: 40, speed: 6 };
    hub.onData();
    expect(watts()).toBe(80);
    expect(r.easing).toBe(true);
    hub.reading = { power: 80, cadence: 60, speed: 7 };
    hub.onData();
    expect(watts()).toBe(125);
    expect(r.easing).toBe(false);
  });
  it('works with trainers that never report cadence', () => {
    hub.reading = { power: 150, cadence: 0, speed: 8 };
    r.togglePause();
    pass(5);
    expect(r.session.phase).toBe('riding');
    pass(5);
    expect(watts()).toBe(125);
    hub.reading = { power: 0, cadence: 0, speed: 0 };
    pass(4);
    expect(r.session.phase).toBe('paused');
  });
});

describe('Previous segment', () => {
  const ride = (s: Session, n: number) => { s.ride(); for (let i = 0; i < n; i++) s.tick({ ts: 1000 + s.elapsed, power: 200, cadence: 90, hr: 120, speed: 8 }); };
  it('goes back across repeats and blocks and adds the time again', () => {
    const s = new Session(workout, 250);
    ride(s, 200);
    expect([s.b, s.r, s.s, s.t]).toEqual([2, 0, 0, 20]);
    const before = s.total;
    s.previous();
    expect([s.b, s.r, s.s, s.t]).toEqual([1, 1, 1, 0]);
    expect(s.total).toBe(before + 30 + 20);
    s.previous(); s.previous(); s.previous(); s.previous(); s.previous();
    expect([s.b, s.r, s.s]).toEqual([0, 0, 0]);
    expect(s.timeline().reduce((a, p) => a + p.dur, 0)).toBe(s.total);
  });
  it('brings back the last segment after the end of the plan', () => {
    const s = new Session(workout, 250);
    ride(s, 250);
    expect(s.planDone).toBe(true);
    s.previous();
    expect(s.planDone).toBe(false);
    expect([s.b, s.s, s.t]).toEqual([2, 0, 0]);
  });
});

describe('Continue a ride', () => {
  const tick = (s: Session, n: number, from: number) => { s.ride(); for (let i = 0; i < n; i++) s.tick({ ts: from + i, power: 150 + (i % 60), cadence: 90, hr: 120, speed: 8 }); };
  it('goes on exactly as if the ride had never been cut off', () => {
    const a = new Session(workout, 250);
    tick(a, 70, 1000);
    a.changeReps(1); a.adjustFtp(-10);
    tick(a, 5, 1070);
    const saved = structuredClone({ progress: a.progress(), samples: a.samples });
    // Recorded after the position was saved
    saved.samples.push(saved.samples[0]);
    const b = new Session(workout, 250);
    b.restore(saved.progress, saved.samples);
    expect(b.phase).toBe('paused');
    for (const s of [a, b]) { tick(s, 60, 2000); s.end(); }
    expect(b.timeline()).toEqual(a.timeline());
    expect(b.laps).toEqual(a.laps);
    expect(b.samples).toEqual(a.samples);
    expect([b.tssDone, b.tssTotal, b.remaining]).toEqual([a.tssDone, a.tssTotal, a.remaining]);
  });
});

describe('DFA α1', () => {
  let seed = 1;
  const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const series = (n: number, f: () => number) => Array.from({ length: n }, () => 450 + f());
  it('tells uncorrelated from strongly correlated beats', () => {
    expect(dfaAlpha1(series(4000, () => 5 * gauss()))!.alpha).toBeGreaterThan(0.45);
    expect(dfaAlpha1(series(4000, () => 5 * gauss()))!.alpha).toBeLessThan(0.65);
    let w = 0;
    expect(dfaAlpha1(series(2000, () => (w = 0.999 * w + 0.5 * gauss())))!.alpha).toBeCloseTo(1.5, 0);
  });
  it('splits missed beats, merges double ones and straightens out misplaced ones', () => {
    const even = () => Array.from({ length: 40 }, () => 500);
    const total = (a: number[]) => a.reduce((x, y) => x + y, 0);
    for (const change of [[20, 2, 1000], [20, 3, 1500], [20, 1, 180, 320], [20, 2, 420, 580]]) {
      const [at, n, ...beats] = change, rr = even();
      rr.splice(at, n, ...beats);
      const fixed = repair(rr);
      expect(fixed.rr).toEqual(even());
      expect(total(fixed.rr)).toBe(total(rr));
      expect(fixed.artifacts).toBeGreaterThan(0);
    }
  });
  it('does not jump when beats are missing', () => {
    const rr = series(260, () => 5 * gauss());
    const plain = dfaAlpha1(rr)!;
    for (const i of [250, 200, 130, 50]) rr.splice(i, 2, rr[i] + rr[i + 1]);
    const dirty = dfaAlpha1(rr)!;
    expect(Math.abs(dirty.alpha - plain.alpha)).toBeLessThan(0.1);
    expect(dirty.artifacts).toBeCloseTo(4 / 256);
  });
  it('stays stable during a short heart rate dip such as when drinking', () => {
    const rr = series(260, () => 5 * gauss());
    const plain = dfaAlpha1(rr)!;
    // Measured on the test ride: 113 -> 87 -> 123 beats per minute
    const dip = [36, 44, 45, 60, 92, 120, 106, 97, 103, 142, 153, 242, 259, 287, 212, 162, 170, 148, 257, 248, 197, 146, 139, 125, 111, 106, 125, 190, 205, 177, 139, 191, 148, 135, 112, 116, 69, 44, 18];
    dip.forEach((d, i) => { rr[180 + i] += d; });
    expect(Math.abs(dfaAlpha1(rr)!.alpha - plain.alpha)).toBeLessThan(0.2);
  });
  it('needs 90 seconds without interruption', () => {
    const beats = (from: number, n: number) => Array.from({ length: n }, (_, i) => [from + i * 0.5, 500] as [number, number]);
    expect(recentBeats(beats(0, 170))).toBeNull();
    expect(recentBeats(beats(0, 190))!.length).toBe(190);
    expect(recentBeats(beats(0, 300))!.length).toBe(240);
    expect(recentBeats([...beats(0, 300), ...beats(500, 100)])).toBeNull();
  });
});
