import { Decoder, Stream } from '@garmin/fitsdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SensorHub } from '../src/ble/hub';
import { parseHeartRate } from '../src/ble/protocol';
import { Runner } from '../src/core/runner';
import { encodeFit } from '../src/services/fit';

/** Liest die hrv-Nachrichten samt Füllwerten zurück. */
function readBack(bytes: Uint8Array) {
  const d = new Decoder(Stream.fromByteArray([...bytes]));
  expect(d.checkIntegrity()).toBe(true);
  const { messages, errors } = d.read() as unknown as { messages: Record<string, any[]>; errors: unknown[] };
  expect(errors).toEqual([]);
  const mesgs = messages.hrvMesgs.map(h => [h.time].flat() as (number | null)[]);
  return { mesgs, beats: mesgs.flat().filter(x => x != null).map(x => Math.round(x! * 1000)) };
}

/** Notification des Brustgurts (0x2A37): Flags mit RR-Bit, HF, RR in 1/1024 s */
function notification(hr: number, rr: number[]) {
  const d = new DataView(new ArrayBuffer(2 + rr.length * 2));
  d.setUint8(0, 0x10);
  d.setUint8(1, hr);
  rr.forEach((x, i) => d.setUint16(2 + i * 2, x, true));
  return d;
}

describe('RR-Intervalle vom Brustgurt bis in die FIT-Datei', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  afterEach(() => { vi.useRealTimers(); });

  function ride(hrAt: (t: number) => number, seconds: number, lost?: [number, number]) {
    vi.useFakeTimers({ now: 1_760_000_000_000 });
    const hub = {
      reading: { power: 200, cadence: 90, speed: 9 }, heartRate: null as number | null,
      features: { power: true, simulation: true }, send: () => {}, onData: () => {}, onRR: (_: number[]) => {},
    };
    const step = { dur: seconds + 60, from: 0.6, to: 0.6 };
    const r = new Runner({ id: 'x', name: 'x', date: '2026-12-20', blocks: [{ reps: 1, repeat: false, steps: [step] }] }, 250, hub as unknown as SensorHub, 'ERG', { defaultCadence: 90 });
    r.togglePause();
    const sent: number[] = [];
    let t = 0, expected = 0;
    while (t < seconds) {
      const hr = hrAt(t);
      const raw = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => Math.round((60 / hr) * 1024 + (rnd() - 0.5) * 6));
      const dur = raw.reduce((a, b) => a + b, 0) / 1024;
      vi.advanceTimersByTime(dur * 1000);
      t += dur;
      if (lost && t >= lost[0] && t < lost[1]) continue;
      const h = parseHeartRate(notification(Math.round(hr), raw));
      hub.heartRate = h.hr;
      hub.onRR(h.rr);
      sent.push(...raw.map(x => Math.round((x * 1000) / 1024)));
      expected += (hr / 60) * dur;
    }
    vi.advanceTimersByTime(1000);
    r.stop();
    return { sent, expected, seconds: t, file: readBack(encodeFit({ samples: r.session.samples, rr: r.rr, laps: [], ftp: 250 })) };
  }

  it('schreibt jeden Schlag genau einmal und in der richtigen Reihenfolge', () => {
    const { sent, expected, seconds, file } = ride(t => 120 + 60 * Math.sin(t / 90), 900);
    expect(file.beats).toEqual(sent);
    expect(Math.abs(file.beats.reduce((a, b) => a + b, 0) / 1000 / seconds - 1)).toBeLessThan(0.02);
    expect(Math.abs(file.beats.length / expected - 1)).toBeLessThan(0.02);
  });
  it('füllt Nachrichten mit ungültigen Werten auf, statt auf fünf Schläge zu warten', () => {
    const { mesgs } = ride(() => 75, 120).file;
    expect(mesgs.every(m => m.length === 5 && m[0] != null)).toBe(true);
    expect(mesgs.some(m => m[4] == null)).toBe(true);
  });
  it('wiederholt nach einem Verbindungsabbruch nichts', () => {
    const { sent, file } = ride(() => 140, 300, [100, 160]);
    expect(file.beats).toEqual(sent);
    const sum = file.beats.reduce((a, b) => a + b, 0) / 1000;
    expect(sum).toBeGreaterThan(235);
    expect(sum).toBeLessThan(245);
  });
  it('teilt mehr als fünf neue Schläge auf mehrere Nachrichten auf', () => {
    const samples = [{ ts: 1_760_000_000, power: 200, cadence: 90, hr: 150, speed: 9, target: 200 }];
    const rr = [401, 402, 403, 404, 405, 406, 407].map(x => [1_760_000_000.5, x] as [number, number]);
    const { mesgs, beats } = readBack(encodeFit({ samples: samples as never, rr, laps: [], ftp: 250 }));
    expect(beats).toEqual([401, 402, 403, 404, 405, 406, 407]);
    expect(mesgs.length).toBe(2);
    expect(mesgs[1].slice(2)).toEqual([null, null, null]);
  });
});
