/** Bluetooth-Formate: Fitness Machine (FTMS), Cycling Power, Heart Rate. */
const uuid = (n: number) => `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;

export const FTMS = uuid(0x1826);
export const FTMS_FEATURE = uuid(0x2acc);
export const INDOOR_BIKE_DATA = uuid(0x2ad2);
export const CONTROL_POINT = uuid(0x2ad9);
export const MACHINE_STATUS = uuid(0x2ada);
export const CYCLING_POWER = uuid(0x1818);
export const POWER_MEASUREMENT = uuid(0x2a63);
export const HEART_RATE = uuid(0x180d);
export const HR_MEASUREMENT = uuid(0x2a37);

export interface BikeData { speed?: number; cadence?: number; power?: number }

export function parseIndoorBikeData(d: DataView): BikeData {
  const flags = d.getUint16(0, true);
  let o = 2;
  const out: BikeData = {};
  if (!(flags & 1)) { out.speed = d.getUint16(o, true) / 100 / 3.6; o += 2; }
  if (flags & 2) o += 2; // mittlere Geschwindigkeit
  if (flags & 4) { out.cadence = d.getUint16(o, true) / 2; o += 2; }
  if (flags & 8) o += 2; // mittlere Trittfrequenz
  if (flags & 16) o += 3; // Distanz
  if (flags & 32) o += 2; // Widerstandsstufe
  if (flags & 64) { out.power = d.getInt16(o, true); o += 2; }
  return out;
}

export interface FtmsFeatures { power: boolean; simulation: boolean }

export function parseFeatures(d: DataView): FtmsFeatures {
  const t = d.byteLength >= 8 ? d.getUint32(4, true) : 0;
  return { power: !!(t & (1 << 3)), simulation: !!(t & (1 << 13)) };
}

export interface HeartData { hr: number; rr: number[] }

/** RR-Intervalle in Millisekunden */
export function parseHeartRate(d: DataView): HeartData {
  const flags = d.getUint8(0);
  let o = 1;
  const hr = flags & 1 ? d.getUint16(o, true) : d.getUint8(o);
  o += flags & 1 ? 2 : 1;
  if (flags & 8) o += 2; // Energie
  const rr: number[] = [];
  if (flags & 16) for (; o + 1 < d.byteLength; o += 2) rr.push((d.getUint16(o, true) / 1024) * 1000);
  return { hr, rr };
}

export interface CrankData { revs: number; time: number }

/** Kurbelumdrehungen aus der Leistungsmessung, falls FTMS keine Trittfrequenz liefert */
export function parseCrank(d: DataView): CrankData | null {
  const flags = d.getUint16(0, true);
  if (!(flags & 32)) return null;
  let o = 4;
  if (flags & 1) o += 1;
  if (flags & 4) o += 2;
  if (flags & 16) o += 6;
  if (o + 4 > d.byteLength) return null;
  return { revs: d.getUint16(o, true), time: d.getUint16(o + 2, true) };
}

export function crankCadence(a: CrankData, b: CrankData): number | null {
  const dt = (b.time - a.time) & 0xffff;
  return dt === 0 ? null : (((b.revs - a.revs) & 0xffff) * 1024 * 60) / dt;
}

const view = (...bytes: number[]) => new DataView(new Uint8Array(bytes).buffer);
export const requestControl = () => view(0x00);
export const startTraining = () => view(0x07);

export function setTargetPower(watts: number): DataView {
  const d = view(0x05, 0, 0);
  d.setInt16(1, Math.max(0, Math.round(watts)), true);
  return d;
}

export function setSimulation(grade: number, crr: number, cwa: number): DataView {
  const d = new DataView(new ArrayBuffer(7));
  d.setUint8(0, 0x11);
  d.setInt16(1, 0, true); // Wind
  d.setInt16(3, Math.round(grade * 10000), true);
  d.setUint8(5, Math.round(crr * 10000));
  d.setUint8(6, Math.round(cwa * 100));
  return d;
}
