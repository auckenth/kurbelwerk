/** Running calculation of NP, IF and TSS (30 s average, fourth power). */
export class PowerStats {
  private window: number[] = [];
  private windowSum = 0;
  private sum4 = 0;
  private sum = 0;
  seconds = 0;
  max = 0;

  add(w: number) {
    this.window.push(w);
    this.windowSum += w;
    if (this.window.length > 30) this.windowSum -= this.window.shift()!;
    this.sum4 += (this.windowSum / this.window.length) ** 4;
    this.sum += w;
    this.seconds++;
    if (w > this.max) this.max = w;
  }

  clone(): PowerStats {
    const c = new PowerStats();
    Object.assign(c, this);
    c.window = [...this.window];
    return c;
  }

  get avg() { return this.seconds ? this.sum / this.seconds : 0; }
  get np() { return this.seconds ? (this.sum4 / this.seconds) ** 0.25 : 0; }
  get kj() { return this.sum / 1000; }
  tss(ftp: number) { return (this.seconds * (this.np / ftp) ** 2) / 36; }
}

/** RMSSD over the latest RR intervals; outliers above 20 % are discarded. */
export function rmssd(rr: number[]): number | null {
  let n = 0, s = 0;
  for (let i = 1; i < rr.length; i++) {
    const d = rr[i] - rr[i - 1];
    if (Math.abs(d) > rr[i - 1] * 0.2) continue;
    s += d * d; n++;
  }
  return n >= 20 ? Math.sqrt(s / n) : null;
}
