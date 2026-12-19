import { describe, expect, it } from 'vitest';
import { Decoder, Stream } from '@garmin/fitsdk';
import { ResistanceControl } from '../src/core/control';
import { Session } from '../src/core/session';
import { duration, fromIntervals, IcuEvent } from '../src/core/workout';
import * as P from '../src/ble/protocol';
import { SimulatedRider } from '../src/ble/simulator';
import { encodeFit } from '../src/services/fit';

const event: IcuEvent = {
  id: 42, name: '3x2 min', start_date_local: '2026-12-19T00:00:00', type: 'Ride',
  workout_doc: {
    ftp: 250,
    steps: [
      { duration: 300, ramp: true, power: { start: 50, end: 75, units: '%ftp' }, _power: { value: 156, start: 125, end: 187.5 } },
      { reps: 3, steps: [
        { duration: 120, power: { value: 110, units: '%ftp' }, _power: { value: 275 }, cadence: { start: 95, end: 105, units: 'rpm' } },
        { duration: 60, power: { value: 50, units: '%ftp' } },
      ] },
      { duration: 60, freeride: true },
      { duration: 120, power: { start: 50, end: 60, units: '%ftp' } },
    ],
  },
};
const workout = () => fromIntervals(event, 200)!;
const sample = (ts: number, power = 200) => ({ ts, power, cadence: 90, hr: 140, speed: 9 });
const ride = (s: Session, n: number, from = 1_760_000_000) => {
  s.ride();
  const t0 = from + s.elapsed;
  for (let i = 0; i < n; i++) s.tick(sample(t0 + i));
};

describe('Import von intervals.icu', () => {
  it('übernimmt Rampen, Wiederholungen, Bereiche und Trittfrequenz', () => {
    const w = workout();
    expect(duration(w)).toBe(300 + 3 * 180 + 180);
    expect(w.blocks[0].steps[0]).toMatchObject({ from: 0.5, to: 0.75 });
    expect(w.blocks[1]).toMatchObject({ reps: 3, repeat: true });
    expect(w.blocks[1].steps[0].from).toBeCloseTo(1.1);
    expect(w.blocks[1].steps[0].cadence).toBe(100);
    expect(w.blocks[2].steps[0].from).toBeNull();
    expect(w.blocks[3].steps[0].from).toBeCloseTo(0.55);
  });
  it('erkennt ausgeschriebene Wiederholungen', () => {
    const on = { duration: 60, power: { value: 120, units: '%ftp' } }, off = { duration: 30, power: { value: 50, units: '%ftp' } };
    const w = fromIntervals({ ...event, workout_doc: { ftp: 250, steps: [{ duration: 100, power: { value: 60, units: '%ftp' } }, on, off, on, off, on, off] } }, 250)!;
    expect(w.blocks.map(b => b.reps)).toEqual([1, 3]);
  });
});

describe('Ablauf', () => {
  it('läuft durch alle Abschnitte und rollt danach aus', () => {
    const s = new Session(workout(), 250);
    const total = s.total;
    ride(s, total);
    expect(s.planDone).toBe(true);
    expect(s.laps.length).toBe(9);
    expect(s.targetWatts).toBe(125);
    expect(s.timeline().reduce((a, p) => a + p.dur, 0)).toBe(total);
  });
  it('ändert die FTP nur für den Rest', () => {
    const s = new Session(workout(), 250);
    ride(s, 310);
    expect(s.targetWatts).toBe(275);
    s.adjustFtp(-10);
    expect(s.targetWatts).toBe(264);
    ride(s, 10);
    const t = s.timeline();
    expect(t[0]).toMatchObject({ start: 0, dur: 300, from: 125, to: 187.5 });
    expect(t[1].from).toBeCloseTo(275);
    expect(t[2].from).toBeCloseTo(264);
    expect(t.reduce((a, p) => a + p.dur, 0)).toBe(s.total);
  });
  it('passt Wiederholungen an, aber nie unter die laufende', () => {
    const s = new Session(workout(), 250);
    expect(s.canChangeReps(1)).toBe(false);
    s.skip();
    const total = s.total;
    s.changeReps(1);
    expect(s.total).toBe(total + 180);
    s.changeReps(-1); s.changeReps(-1); s.changeReps(-1);
    expect(s.block!.reps).toBe(1);
    expect(s.canChangeReps(-1)).toBe(false);
  });
  it('springt weiter und verkürzt die Gesamtzeit', () => {
    const s = new Session(workout(), 250);
    ride(s, 100);
    const total = s.total;
    s.skip();
    expect(s.total).toBe(total - 200);
    expect(s.t).toBe(0);
    expect(s.step.dur).toBe(120);
  });
  it('eine Stunde bei FTP ergibt 100 TSS', () => {
    const s = new Session({ ...workout(), blocks: [{ reps: 1, repeat: false, steps: [{ dur: 3600, from: 1, to: 1 }] }] }, 250);
    expect(s.tssTotal).toBeCloseTo(100);
    s.ride();
    for (let i = 0; i < 1800; i++) s.tick(sample(i, 250));
    expect(s.tssDone).toBeCloseTo(50);
    expect(s.tssTotal).toBeCloseTo(100);
  });
});

describe('Widerstandsregelung', () => {
  const steady = (mode: 'ERG' | 'TORQUE', watts: number, reference: number, cadence: number | null) => {
    const c = new ResistanceControl();
    let cmd = c.update({ mode, watts, cadence: reference }, { power: 200, cadence, speed: 8 });
    for (let i = 0; i < 10; i++) cmd = c.update({ mode, watts, cadence: reference }, { power: 200, cadence, speed: 8 });
    return cmd;
  };
  it('ERG hält das Ziel unabhängig von der Trittfrequenz', () => {
    for (const cadence of [60, 90, 110]) expect(steady('ERG', 250, 90, cadence)).toEqual({ kind: 'power', watts: 250 });
  });
  it('Drehmoment: 200 W bei 80 U/min ergeben 250 W bei 100 U/min', () => {
    expect(steady('TORQUE', 200, 80, 80)).toEqual({ kind: 'power', watts: 200 });
    expect(steady('TORQUE', 200, 80, 100)).toEqual({ kind: 'power', watts: 250 });
    expect(steady('TORQUE', 200, 80, 60)).toEqual({ kind: 'power', watts: 150 });
  });
  it('folgt einem Wechsel der Trittfrequenz innerhalb weniger Sekunden', () => {
    const c = new ResistanceControl();
    const at = (cadence: number) => c.update({ mode: 'TORQUE', watts: 200, cadence: 80 }, { power: 200, cadence, speed: 8 });
    at(80); at(100); at(100);
    expect(Math.abs((at(100) as { watts: number }).watts - 250)).toBeLessThanOrEqual(2);
  });
  it('gilt am simulierten Trainer in jedem Gang', () => {
    for (const gear of [0.07, 0.13]) {
      const rider = new SimulatedRider();
      Object.assign(rider, { baseCadence: 100, gear, wobble: 0 });
      const c = new ResistanceControl();
      const tail: number[] = [];
      for (let i = 0; i < 80; i++) {
        const r = rider.step();
        rider.command = c.update({ mode: 'TORQUE', watts: 200, cadence: 80 }, r);
        if (i >= 40) tail.push(r.power);
      }
      expect(Math.abs(tail.reduce((x, y) => x + y) / tail.length - 250)).toBeLessThan(4);
    }
  });
  it('hält ohne Trittfrequenz die Zielleistung', () => {
    expect(steady('TORQUE', 200, 80, null)).toEqual({ kind: 'power', watts: 200 });
  });
});

describe('Bluetooth-Formate', () => {
  const dv = (...b: number[]) => new DataView(new Uint8Array(b).buffer);
  it('liest Indoor Bike Data', () => {
    // Geschwindigkeit 36 km/h, Trittfrequenz 90, Distanz, Leistung 250
    expect(P.parseIndoorBikeData(dv(0x54, 0, 0x10, 0x0e, 180, 0, 1, 0, 0, 250, 0))).toEqual({ speed: 10, cadence: 90, power: 250 });
  });
  it('liest Herzfrequenz mit RR-Intervallen', () => {
    expect(P.parseHeartRate(dv(0x10, 60, 0, 4, 0, 2))).toEqual({ hr: 60, rr: [1000, 500] });
    expect(P.parseHeartRate(dv(0x19, 60, 0, 9, 9, 0, 4))).toEqual({ hr: 60, rr: [1000] });
  });
  it('erzeugt Steuerbefehle', () => {
    expect([...new Uint8Array(P.setTargetPower(300).buffer)]).toEqual([5, 0x2c, 1]);
    expect([...new Uint8Array(P.setSimulation(-0.015, 0.004, 0.51).buffer)]).toEqual([0x11, 0, 0, 0x6a, 0xff, 40, 51]);
  });
  it('berechnet Trittfrequenz über den Zählerüberlauf', () => {
    expect(P.crankCadence({ revs: 65535, time: 65000 }, { revs: 0, time: (65000 + 683) & 0xffff })).toBeCloseTo(90, 0);
  });
});

describe('FIT-Datei', () => {
  it('enthält Leistung, HF, Runden, Pausen und RR-Intervalle', () => {
    const s = new Session(workout(), 250);
    const t0 = 1_760_000_000;
    ride(s, 310, t0);
    s.pause();
    s.ride();
    for (let i = 0; i < 50; i++) s.tick(sample(t0 + 400 + i));
    s.end();
    const rr = s.samples.map(x => [x.ts + 0.5, 857] as [number, number]);
    const bytes = encodeFit({ samples: s.samples, laps: s.laps, rr, ftp: 250 });
    const d = new Decoder(Stream.fromByteArray([...bytes]));
    expect(d.checkIntegrity()).toBe(true);
    const { messages: m, errors } = d.read() as unknown as { messages: Record<string, any[]>; errors: unknown[] };
    expect(errors).toEqual([]);
    expect(m.recordMesgs.length).toBe(360);
    expect(m.recordMesgs[0]).toMatchObject({ power: 200, cadence: 90, heartRate: 140 });
    const beats = m.hrvMesgs.flatMap(h => [h.time].flat()).filter(x => x != null);
    expect(beats.length).toBe(360);
    expect(beats[0]).toBeCloseTo(0.857, 3);
    expect(m.lapMesgs.length).toBe(2);
    expect(m.sessionMesgs[0]).toMatchObject({ sport: 'cycling', subSport: 'indoorCycling', avgPower: 200, totalTimerTime: 360, totalElapsedTime: 450 });
    expect(m.eventMesgs.map(e => e.eventType)).toEqual(['start', 'stopAll', 'start', 'stopAll']);
  });
});
