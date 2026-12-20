import { BleClient } from '@capacitor-community/bluetooth-le';
import { Command, CRR, CWA, Reading } from '../core/control';
import { T } from '../i18n';
import * as P from './protocol';
import { SimulatedRider } from './simulator';

export type Role = 'trainer' | 'heart';
export type Status = 'none' | 'connecting' | 'connected';
export interface DeviceRef { id: string; name: string }
export interface Found extends DeviceRef { rssi: number }
export interface DeviceState { status: Status; device: DeviceRef | null; error?: string }

const STALE_MS = 4000;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const timed = <T>(v: T | null, at: number) => (Date.now() - at < STALE_MS ? v : null);

/** Keeps the connections to the trainer and HR sensor and reconnects after a dropout. */
export class SensorHub {
  trainer: DeviceState = { status: 'none', device: null };
  heart: DeviceState = { status: 'none', device: null };
  features: P.FtmsFeatures = { power: true, simulation: true };
  demo = false;
  /** Message shown when the trainer rejects commands */
  controlError: string | null = null;

  private bike = { power: null as number | null, cadence: null as number | null, speed: null as number | null };
  private bikeAt = 0;
  private cadenceAt = 0;
  private ftmsCadence = false;
  private crank: P.CrankData | null = null;
  private crankAt = 0;
  private hr: number | null = null;
  private hrAt = 0;
  private generation = { trainer: 0, heart: 0 };
  private ready: Promise<void> | null = null;
  private scanning = false;

  private wanted: Command | null = null;
  private lastSent = '';
  private sending = false;
  private needControl = false;
  sim: SimulatedRider | null = null;

  onChange: () => void = () => {};
  onData: () => void = () => {};
  onRR: (rr: number[]) => void = () => {};

  get reading(): Reading {
    return {
      power: timed(this.bike.power, this.bikeAt),
      speed: timed(this.bike.speed, this.bikeAt),
      cadence: timed(this.bike.cadence, this.cadenceAt),
    };
  }
  get heartRate() { return timed(this.hr, this.hrAt); }

  private init() {
    this.ready ??= BleClient.initialize({ androidNeverForLocation: true }).catch(e => { this.ready = null; throw e; });
    return this.ready;
  }

  async scan(role: Role, onFound: (d: Found) => void) {
    await this.init();
    await this.stopScan();
    this.scanning = true;
    await BleClient.requestLEScan(
      { services: [role === 'trainer' ? P.FTMS : P.HEART_RATE] },
      r => onFound({ id: r.device.deviceId, name: r.device.name || r.localName || T.sensors.unnamed, rssi: r.rssi ?? -100 }),
    );
  }
  async stopScan() {
    if (!this.scanning) return;
    this.scanning = false;
    await BleClient.stopLEScan().catch(() => {});
  }

  /** Connects and keeps trying until disconnect() is called or another device is chosen. */
  async connect(role: Role, device: DeviceRef) {
    const previous = this[role].device;
    const gen = ++this.generation[role];
    const active = () => gen === this.generation[role];
    if (previous) await BleClient.disconnect(previous.id).catch(() => {});
    let wait = 1500;
    while (active()) {
      this.set(role, { status: 'connecting', device, error: this[role].error });
      try {
        await this.init();
        let lost!: () => void;
        const gone = new Promise<void>(r => { lost = r; });
        await BleClient.connect(device.id, () => lost(), { timeout: 12000 });
        if (!active()) { await BleClient.disconnect(device.id).catch(() => {}); return; }
        if (role === 'trainer') await this.setupTrainer(device.id); else await this.setupHeart(device.id);
        if (!active()) return;
        this.set(role, { status: 'connected', device });
        wait = 1500;
        if (role === 'trainer') void this.flush();
        await gone;
      } catch (e) {
        if (!active()) return;
        this.set(role, { status: 'connecting', device, error: e instanceof Error ? e.message : String(e) });
        await BleClient.disconnect(device.id).catch(() => {});
      }
      await sleep(wait);
      wait = Math.min(wait * 1.5, 10000);
    }
  }

  async disconnect(role: Role) {
    this.generation[role]++;
    const d = this[role].device;
    this.set(role, { status: 'none', device: null });
    if (d && !this.demo) await BleClient.disconnect(d.id).catch(() => {});
  }

  private set(role: Role, s: DeviceState) { this[role] = s; this.onChange(); }

  private async setupTrainer(id: string) {
    this.ftmsCadence = false;
    this.crank = null;
    this.lastSent = '';
    this.controlError = null;
    try { this.features = P.parseFeatures(await BleClient.read(id, P.FTMS, P.FTMS_FEATURE)); } catch { /* keep the default assumption */ }
    await BleClient.startNotifications(id, P.FTMS, P.INDOOR_BIKE_DATA, v => {
      const b = P.parseIndoorBikeData(v);
      // Some trainers spread the values over several packets.
      if (b.power != null) this.bike.power = b.power;
      if (b.speed != null) this.bike.speed = b.speed;
      if (b.cadence != null) { this.bike.cadence = b.cadence; this.ftmsCadence = true; this.cadenceAt = Date.now(); }
      this.bikeAt = Date.now();
      this.onData();
    });
    await BleClient.startNotifications(id, P.FTMS, P.CONTROL_POINT, v => {
      if (v.byteLength < 3 || v.getUint8(0) !== 0x80) return;
      const op = v.getUint8(1), result = v.getUint8(2);
      const steering = op === 0x05 || op === 0x11;
      if (result === 1) { if (steering) this.controlError = null; return; }
      if (!steering) return; // some trainers do not support start
      this.controlError = T.sensors.rejected(`0x${op.toString(16)}`, result);
      // Repeat on the next tick, including the request for control
      this.lastSent = '';
      this.needControl = true;
      this.onChange();
    });
    // Optional: cadence from the power service in case FTMS does not provide it
    await BleClient.startNotifications(id, P.CYCLING_POWER, P.POWER_MEASUREMENT, v => {
      if (this.ftmsCadence) return;
      const c = P.parseCrank(v);
      if (!c) return;
      if (this.crank) {
        const rpm = P.crankCadence(this.crank, c);
        if (rpm != null && rpm < 250) { this.bike.cadence = rpm; this.cadenceAt = this.crankAt = Date.now(); }
        // While the cranks are still, the trainer just repeats the last counter value.
        else if (rpm == null && Date.now() - this.crankAt > 2000) { this.bike.cadence = 0; this.cadenceAt = Date.now(); }
      }
      this.crank = c;
      this.onData();
    }).catch(() => {});
    await BleClient.write(id, P.FTMS, P.CONTROL_POINT, P.requestControl());
    await BleClient.write(id, P.FTMS, P.CONTROL_POINT, P.startTraining()).catch(() => {});
    this.needControl = false;
  }

  private async setupHeart(id: string) {
    await BleClient.startNotifications(id, P.HEART_RATE, P.HR_MEASUREMENT, v => {
      const h = P.parseHeartRate(v);
      this.hr = h.hr > 0 ? h.hr : null;
      this.hrAt = Date.now();
      if (h.rr.length) this.onRR(h.rr);
    });
  }

  /** Queue a command; only the most recent one is ever sent. */
  send(cmd: Command) {
    this.wanted = cmd;
    if (this.sim) this.sim.command = cmd; else void this.flush();
  }

  private async flush() {
    const id = this.trainer.device?.id;
    if (this.sending || !id || this.trainer.status !== 'connected') return;
    this.sending = true;
    try {
      while (this.wanted) {
        let cmd: Command = this.wanted;
        // Without simulation support, all that is left for free riding is a fixed, easy power.
        if (cmd.kind === 'grade' && !this.features.simulation) cmd = { kind: 'power', watts: 100 };
        const key = cmd.kind === 'power' ? `p${cmd.watts}` : `g${Math.round(cmd.grade * 1000)}`;
        if (key === this.lastSent) break;
        this.lastSent = key;
        if (this.needControl) {
          this.needControl = false;
          await BleClient.write(id, P.FTMS, P.CONTROL_POINT, P.requestControl());
        }
        await BleClient.write(id, P.FTMS, P.CONTROL_POINT,
          cmd.kind === 'power' ? P.setTargetPower(cmd.watts) : P.setSimulation(cmd.grade, CRR, CWA));
      }
    } catch { this.lastSent = ''; } finally { this.sending = false; }
  }

  startDemo() {
    this.demo = true;
    const sim = (this.sim = new SimulatedRider());
    this.trainer = { status: 'connected', device: { id: 'demo-trainer', name: 'Demo trainer' } };
    this.heart = { status: 'connected', device: { id: 'demo-hr', name: 'Demo chest strap' } };
    setInterval(() => {
      const r = sim.step();
      this.bike = { power: r.power, cadence: r.cadence, speed: r.speed };
      this.hr = r.hr;
      this.bikeAt = this.cadenceAt = this.hrAt = Date.now();
      this.onRR(r.rr);
      this.onData();
    }, 1000);
    this.onChange();
  }
}
