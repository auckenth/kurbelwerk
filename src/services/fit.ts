import { Encoder, Profile } from '@garmin/fitsdk';
import { PowerStats } from '../core/metrics';
import type { Ride } from './rides';

const avg = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : undefined);
const max = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => Math.max(x, y))) : undefined);
const strip = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
const date = (ts: number) => new Date(ts * 1000);

/** Erzeugt die FIT-Datei inklusive RR-Intervallen (hrv-Nachrichten). */
export function encodeFit(ride: Pick<Ride, 'samples' | 'rr' | 'laps' | 'ftp'>): Uint8Array {
  const { samples, rr } = ride;
  if (!samples.length) throw new Error('Keine Aufzeichnung vorhanden');
  const enc = new Encoder();
  const M = Profile.MesgNum as unknown as Record<string, number>;
  const put = (num: number, mesg: Record<string, unknown>) => { enc.onMesg(num, strip(mesg) as never); };
  const start = samples[0].ts;
  const end = samples[samples.length - 1].ts + 1;

  put(M.FILE_ID, { type: 'activity', manufacturer: 'development', product: 1, serialNumber: start, timeCreated: date(start) });
  put(M.DEVICE_INFO, { timestamp: date(start), deviceIndex: 0, manufacturer: 'development', product: 1, productName: 'Kurbelwerk' });
  put(M.SPORT, { sport: 'cycling', subSport: 'indoorCycling' });
  put(M.ZONES_TARGET, { functionalThresholdPower: Math.round(ride.ftp) });
  put(M.EVENT, { timestamp: date(start), event: 'timer', eventType: 'start' });

  let distance = 0;
  let rrPos = 0;
  /** Schreibt alle neuen Schläge bis zu diesem Zeitpunkt, je Nachricht höchstens fünf, Rest ungültig. */
  const writeBeats = (until: number) => {
    const fresh: (number | null)[] = [];
    for (; rrPos < rr.length && rr[rrPos][0] < until; rrPos++) fresh.push(Math.round(rr[rrPos][1]) / 1000);
    for (let i = 0; i < fresh.length; i += 5) {
      const time = fresh.slice(i, i + 5);
      while (time.length < 5) time.push(null);
      enc.onMesg(M.HRV, { time } as never);
    }
  };
  samples.forEach((s, i) => {
    if (i && s.ts - samples[i - 1].ts > 1) {
      put(M.EVENT, { timestamp: date(samples[i - 1].ts + 1), event: 'timer', eventType: 'stopAll' });
      put(M.EVENT, { timestamp: date(s.ts), event: 'timer', eventType: 'start' });
    }
    distance += s.speed ?? 0;
    put(M.RECORD, {
      timestamp: date(s.ts), power: s.power == null ? null : Math.round(s.power),
      cadence: s.cadence == null ? null : Math.round(s.cadence), heartRate: s.hr, speed: s.speed, distance,
    });
    writeBeats(s.ts + 1);
  });
  writeBeats(Infinity);
  put(M.EVENT, { timestamp: date(end), event: 'timer', eventType: 'stopAll' });

  const summary = (from: number, to: number) => {
    const part = samples.filter(s => s.ts >= from && s.ts < to);
    const stats = new PowerStats();
    part.forEach(s => stats.add(s.power ?? 0));
    const hr = part.flatMap(s => s.hr ?? []);
    const cad = part.flatMap(s => (s.cadence ? [s.cadence] : []));
    const mesg = {
      startTime: date(from), timestamp: date(to), totalElapsedTime: to - from, totalTimerTime: part.length,
      totalDistance: part.reduce((a, s) => a + (s.speed ?? 0), 0),
      avgPower: Math.round(stats.avg), maxPower: Math.round(stats.max), normalizedPower: Math.round(stats.np),
      totalWork: Math.round(stats.kj * 1000), avgHeartRate: avg(hr), maxHeartRate: max(hr),
      avgCadence: avg(cad), maxCadence: max(cad), sport: 'cycling', subSport: 'indoorCycling',
    };
    return { stats, mesg };
  };
  const laps = ride.laps.length ? ride.laps : [{ start, end }];
  laps.forEach((l, i) => put(M.LAP, {
    messageIndex: i, event: 'lap', eventType: 'stop', lapTrigger: 'manual', ...summary(l.start, l.end).mesg,
  }));
  const { stats, mesg } = summary(start, end);
  put(M.SESSION, {
    messageIndex: 0, event: 'session', eventType: 'stop', trigger: 'activityEnd', firstLapIndex: 0, numLaps: laps.length,
    thresholdPower: Math.round(ride.ftp), intensityFactor: stats.np / ride.ftp, trainingStressScore: stats.tss(ride.ftp), ...mesg,
  });
  put(M.ACTIVITY, {
    timestamp: date(end), totalTimerTime: samples.length, numSessions: 1, type: 'manual', event: 'activity', eventType: 'stop',
    // FIT-Zeit zählt ab 31.12.1989, hier in Ortszeit
    localTimestamp: end - 631065600 - date(end).getTimezoneOffset() * 60,
  });
  return enc.close();
}
