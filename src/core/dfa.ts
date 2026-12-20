/**
 * DFA α1: kurzfristige Korrelation der RR-Intervalle (Boxgrößen 4 bis 16).
 *
 * Gegenüber dem Lehrbuchverfahren ist die Berechnung für die laufende Fahrt angepasst:
 * Boxen überlappen, jüngere zählen mehr, und kurze Pulseinbrüche (etwa beim Trinken)
 * bleiben außen vor, weil sie den Wert sonst zwei Minuten lang hochtreiben.
 */

const WINDOW_MS = 120_000;
/** Ab so viel zusammenhängender Aufzeichnung gibt es einen ersten Wert */
const MIN_MS = 90_000;
const MAX_GAP_S = 5;
/** Nach so vielen Sekunden zählt eine Box nur noch halb */
const HALF_LIFE_S = 40;
/** So weit darf der Puls kurzzeitig vom Umfeld abweichen, bevor die Stelle ausgeklammert wird */
const DIP = 0.06, DIP_PAD = 15, DIP_REF = 80;
const MIN_BEATS = 80;

export interface Dfa {
  alpha: number;
  /** Anteil korrigierter Schläge, 0 bis 1 */
  artifacts: number;
}

/** Zusammenhängende Schläge der letzten zwei Minuten; null, solange zu wenig da ist. */
export function recentBeats(rr: [number, number][]): number[] | null {
  const out: number[] = [];
  let sum = 0;
  for (let i = rr.length - 1; i >= 0 && sum < WINDOW_MS; i--) {
    // Nach Pause oder Verbindungsabbruch neu beginnen
    if (i < rr.length - 1 && rr[i + 1][0] - rr[i][0] > MAX_GAP_S) break;
    out.push(rr[i][1]);
    sum += rr[i][1];
  }
  return sum >= MIN_MS ? out.reverse() : null;
}

const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];

/** Teilt verpasste Schläge auf, verbindet doppelt erkannte und rückt verschobene zurecht. */
export function repair(raw: number[]): { rr: number[]; artifacts: number } {
  const rr: number[] = [];
  let bad = 0;
  for (let i = 0; i < raw.length; i++) {
    const near = [...raw.slice(Math.max(0, i - 5), i), ...raw.slice(i + 1, i + 6)];
    const m = median(near);
    // Bei unruhigem Puls mehr Abweichung zulassen
    const tol = Math.max(0.08 * m, 5 * median(near.map(v => Math.abs(v - m))));
    const x = raw[i], next = raw[i + 1];
    if (Math.abs(x - m) <= tol) { rr.push(x); continue; }
    bad++;
    const k = Math.round(x / m);
    if (k >= 2 && k <= 4 && Math.abs(x / k - m) <= tol) for (let j = 0; j < k; j++) rr.push(x / k);
    else if (next != null && Math.abs(x + next - m) <= tol) { rr.push(x + next); i++; }
    else if (next != null && Math.abs(x + next - 2 * m) <= tol) { rr.push((x + next) / 2, (x + next) / 2); i++; }
    else rr.push(m);
  }
  return { rr, artifacts: bad / raw.length };
}

/** Markiert Stellen, an denen der Puls kurz stark vom Umfeld abweicht, samt Rand. */
function dips(rr: number[]): Uint8Array {
  const skip = new Uint8Array(rr.length);
  rr.forEach((_, i) => {
    const here = median(rr.slice(Math.max(0, i - 2), i + 3));
    const around = median(rr.slice(Math.max(0, i - DIP_REF), i + DIP_REF + 1));
    if (Math.abs(here / around - 1) > DIP) skip.fill(1, Math.max(0, i - DIP_PAD), i + DIP_PAD + 1);
  });
  return skip;
}

/** Mittlerer quadrierter Abstand zur Ausgleichsgeraden in einer Box */
function residual(y: number[], start: number, n: number): number {
  const mx = (n - 1) / 2;
  let my = 0;
  for (let i = 0; i < n; i++) my += y[start + i];
  my /= n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - mx, dy = y[start + i] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }
  return Math.max(0, syy - (sxy * sxy) / sxx) / n;
}

/** null, wenn zu wenige brauchbare Schläge übrig bleiben */
export function dfaAlpha1(raw: number[]): Dfa | null {
  if (raw.length < MIN_BEATS) return null;
  const { rr, artifacts } = repair(raw);
  const skip = dips(rr);
  const used = rr.filter((_, i) => !skip[i]);
  if (used.length < MIN_BEATS) return null;
  const mean = used.reduce((a, b) => a + b, 0) / used.length;
  const y: number[] = [], skipped = [0], weight: number[] = [];
  rr.forEach((x, i) => { y.push((y[i - 1] ?? 0) + x - mean); skipped.push(skipped[i] + skip[i]); });
  for (let i = rr.length - 1, age = 0; i >= 0; age += rr[i--] / 1000) weight[i] = 2 ** (-age / HALF_LIFE_S);

  const points: [number, number][] = [];
  for (let n = 4; n <= 16; n++) {
    let sum = 0, total = 0;
    for (let k = 0; k + n <= y.length; k++) {
      if (skipped[k + n] > skipped[k]) continue;
      const w = weight[k + (n >> 1)];
      sum += w * residual(y, k, n);
      total += w;
    }
    if (!(sum > 0)) return null;
    points.push([Math.log(n), Math.log(sum / total) / 2]);
  }
  const mx = points.reduce((a, p) => a + p[0], 0) / points.length;
  const my = points.reduce((a, p) => a + p[1], 0) / points.length;
  const alpha = points.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / points.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
  return { alpha, artifacts };
}
