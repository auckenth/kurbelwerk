/** DFA α1: kurzfristige Korrelation der RR-Intervalle (Boxgrößen 4 bis 16). */

const WINDOW_MS = 120_000;
const MAX_GAP_S = 5;

export interface Dfa {
  alpha: number;
  /** Anteil korrigierter Schläge, 0 bis 1 */
  artifacts: number;
}

/** Zusammenhängende Schläge der letzten zwei Minuten; null, solange zu wenig da ist. */
export function recentBeats(rr: [number, number][]): number[] | null {
  const out: number[] = [];
  let sum = 0;
  for (let i = rr.length - 1; i >= 0; i--) {
    // Nach Pause oder Verbindungsabbruch neu beginnen
    if (i < rr.length - 1 && rr[i + 1][0] - rr[i][0] > MAX_GAP_S) return null;
    out.push(rr[i][1]);
    sum += rr[i][1];
    if (sum >= WINDOW_MS) return out.reverse();
  }
  return null;
}

/** Ersetzt Aussetzer und Doppelschläge, die über 10 % vom örtlichen Median abweichen. */
function clean(rr: number[]): { rr: number[]; artifacts: number } {
  let bad = 0;
  const out = rr.map((x, i) => {
    const near = rr.slice(Math.max(0, i - 4), i + 5).sort((a, b) => a - b);
    const median = near[near.length >> 1];
    if (Math.abs(x / median - 1) <= 0.1) return x;
    bad++;
    return median;
  });
  return { rr: out, artifacts: bad / rr.length };
}

/** Summe der quadrierten Abstände zur Ausgleichsgeraden in einer Box */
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
  return Math.max(0, syy - (sxy * sxy) / sxx);
}

export function dfaAlpha1(raw: number[]): Dfa | null {
  if (raw.length < 64) return null;
  const { rr, artifacts } = clean(raw);
  const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
  let acc = 0;
  const y = rr.map(x => (acc += x - mean));
  const points: [number, number][] = [];
  for (let n = 4; n <= 16; n++) {
    const boxes = Math.floor(y.length / n), rest = y.length - boxes * n;
    let sum = 0;
    // Von vorn und von hinten aufteilen, damit kein Rest verloren geht
    for (let k = 0; k < boxes; k++) sum += residual(y, k * n, n) + residual(y, rest + k * n, n);
    const f = Math.sqrt(sum / (2 * boxes * n));
    if (!(f > 0)) return null;
    points.push([Math.log(n), Math.log(f)]);
  }
  const mx = points.reduce((a, p) => a + p[0], 0) / points.length;
  const my = points.reduce((a, p) => a + p[1], 0) / points.length;
  const alpha = points.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / points.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
  return { alpha, artifacts };
}
