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

describe('Auto-Pause', () => {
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

  it('startet nur von Hand, auch wenn schon getreten wird', () => {
    hub.reading = { power: 150, cadence: 85, speed: 8 };
    pass(30);
    expect(r.session.phase).toBe('ready');
    expect(r.session.samples.length).toBe(0);
    r.togglePause();
    pass(5);
    expect(r.session.phase).toBe('riding');
    expect(r.session.elapsed).toBe(5);
  });
  it('wartet nach dem Start aufs Lostreten', () => {
    r.togglePause();
    pass(10);
    expect(r.autoPaused).toBe(true);
    hub.reading = { power: 150, cadence: 85, speed: 8 };
    pass(2);
    expect(r.session.phase).toBe('riding');
  });
  it('pausiert beim Aufhören und läuft beim Weitertreten weiter', () => {
    hub.reading = { power: 150, cadence: 85, speed: 8 };
    r.togglePause();
    pass(20);
    expect(r.session.phase).toBe('riding');
    // Schwungrad läuft aus: Leistung wird noch gemeldet, die Kurbel steht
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
  it('bleibt bei gedrückter Pause stehen, auch wenn weitergetreten wird', () => {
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
  it('führt den Widerstand im Torque-Modus bei jedem Messwert sofort nach', () => {
    hub.reading = { power: 125, cadence: 90, speed: 8 };
    r.setMode('TORQUE');
    r.togglePause();
    pass(5);
    expect(hub.send).toHaveBeenLastCalledWith({ kind: 'power', watts: 125 });
    hub.reading = { power: 125, cadence: 108, speed: 9 };
    hub.onData();
    expect(hub.send).toHaveBeenLastCalledWith({ kind: 'power', watts: 150 });
  });
  it('funktioniert mit Trainern, die nie eine Trittfrequenz melden', () => {
    hub.reading = { power: 150, cadence: 0, speed: 8 };
    r.togglePause();
    pass(5);
    expect(r.session.phase).toBe('riding');
    hub.reading = { power: 0, cadence: 0, speed: 0 };
    pass(4);
    expect(r.session.phase).toBe('paused');
  });
});

describe('Vorhergehender Abschnitt', () => {
  const ride = (s: Session, n: number) => { s.ride(); for (let i = 0; i < n; i++) s.tick({ ts: 1000 + s.elapsed, power: 200, cadence: 90, hr: 120, speed: 8 }); };
  it('geht über Wiederholungen und Blöcke zurück und hängt die Zeit wieder an', () => {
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
  it('holt nach dem Planende den letzten Abschnitt zurück', () => {
    const s = new Session(workout, 250);
    ride(s, 250);
    expect(s.planDone).toBe(true);
    s.previous();
    expect(s.planDone).toBe(false);
    expect([s.b, s.s, s.t]).toEqual([2, 0, 0]);
  });
});

describe('DFA α1', () => {
  let seed = 1;
  const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const series = (n: number, f: () => number) => Array.from({ length: n }, () => 450 + f());
  it('unterscheidet unkorrelierte und stark korrelierte Schlagfolgen', () => {
    expect(dfaAlpha1(series(4000, () => 5 * gauss()))!.alpha).toBeGreaterThan(0.45);
    expect(dfaAlpha1(series(4000, () => 5 * gauss()))!.alpha).toBeLessThan(0.65);
    let w = 0;
    expect(dfaAlpha1(series(2000, () => (w = 0.999 * w + 0.5 * gauss())))!.alpha).toBeCloseTo(1.5, 0);
  });
  it('teilt verpasste, verbindet doppelte und rückt verschobene Schläge zurecht', () => {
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
  it('springt bei fehlenden Schlägen nicht', () => {
    const rr = series(260, () => 5 * gauss());
    const plain = dfaAlpha1(rr)!;
    for (const i of [250, 200, 130, 50]) rr.splice(i, 2, rr[i] + rr[i + 1]);
    const dirty = dfaAlpha1(rr)!;
    expect(Math.abs(dirty.alpha - plain.alpha)).toBeLessThan(0.1);
    expect(dirty.artifacts).toBeCloseTo(4 / 256);
  });
  it('bleibt bei einem kurzen Pulseinbruch wie beim Trinken stabil', () => {
    const rr = series(260, () => 5 * gauss());
    const plain = dfaAlpha1(rr)!;
    // Auf der Testfahrt gemessen: 113 -> 87 -> 123 Schläge pro Minute
    const dip = [36, 44, 45, 60, 92, 120, 106, 97, 103, 142, 153, 242, 259, 287, 212, 162, 170, 148, 257, 248, 197, 146, 139, 125, 111, 106, 125, 190, 205, 177, 139, 191, 148, 135, 112, 116, 69, 44, 18];
    dip.forEach((d, i) => { rr[180 + i] += d; });
    expect(Math.abs(dfaAlpha1(rr)!.alpha - plain.alpha)).toBeLessThan(0.2);
  });
  it('braucht 90 Sekunden ohne Unterbrechung', () => {
    const beats = (from: number, n: number) => Array.from({ length: n }, (_, i) => [from + i * 0.5, 500] as [number, number]);
    expect(recentBeats(beats(0, 170))).toBeNull();
    expect(recentBeats(beats(0, 190))!.length).toBe(190);
    expect(recentBeats(beats(0, 300))!.length).toBe(240);
    expect(recentBeats([...beats(0, 300), ...beats(500, 100)])).toBeNull();
  });
});
