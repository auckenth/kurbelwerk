import { useState } from 'preact/hooks';
import type { Piece, Sample } from '../core/session';
import { clock, pieceLabel, useSize, zoneColor } from './parts';

interface Props {
  pieces: Piece[];
  samples: Sample[];
  elapsed: number;
  total: number;
  ftp: number;
  live: boolean;
}

const LEFT = 38, RIGHT = 46, AXIS = 18;

/** Mittelt auf höchstens einen Punkt je Pixel und lässt Lücken offen. */
function trace(samples: Sample[], get: (s: Sample) => number | null, x: (t: number) => number, y: (v: number) => number, pxPerS: number): string {
  const n = Math.max(3, Math.ceil(1.5 / pxPerS));
  let d = '', pen = false;
  for (let i = 0; i < samples.length; i += n) {
    let sum = 0, c = 0;
    const end = Math.min(samples.length, i + n);
    for (let k = i; k < end; k++) { const v = get(samples[k]); if (v != null) { sum += v; c++; } }
    if (!c) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${x((i + end) / 2).toFixed(1)},${y(sum / c).toFixed(1)}`;
    pen = true;
  }
  return d;
}

const tickStep = (total: number, w: number) =>
  [60, 120, 300, 600, 900, 1200, 1800, 3600].find(s => (s / total) * w > 64) ?? 3600;

/** Trainingsprotokoll: Leistung gegen Plan, darunter HF und Trittfrequenz auf derselben Zeitachse. */
export function Chart({ pieces, samples, elapsed, total, ftp, live }: Props) {
  const { ref, w, h } = useSize<HTMLDivElement>();
  const [probe, setProbe] = useState<number | null>(null);
  const pw = Math.max(1, w - LEFT - RIGHT);
  const x = (t: number) => LEFT + (t / Math.max(1, total)) * pw;
  const px = pw / Math.max(1, total);

  const body = Math.max(0, h - AXIS), gap = 10;
  const lane = Math.max(26, body * 0.17);
  const powerH = Math.max(0, body - 2 * (lane + gap));
  const hrTop = powerH + gap, cadTop = hrTop + lane + gap;

  const maxPlan = pieces.reduce((m, p) => Math.max(m, p.from ?? 0, p.to ?? 0), ftp * 1.15);
  const maxReal = samples.reduce((m, s) => Math.max(m, s.power ?? 0), 0);
  const top = Math.max(maxPlan, Math.min(maxReal, maxPlan * 1.3)) * 1.08;
  const yP = (v: number) => powerH - (Math.min(v, top) / top) * (powerH - 4);

  const scale = (get: (s: Sample) => number | null, lo: number, hi: number) => {
    for (const s of samples) { const v = get(s); if (v != null && v > 30) { lo = Math.min(lo, v - 5); hi = Math.max(hi, v + 5); } }
    return { lo, hi };
  };
  const hrS = scale(s => s.hr, 90, 160), cadS = scale(s => s.cadence, 70, 105);
  const yIn = (t: number, { lo, hi }: { lo: number; hi: number }) => (v: number) =>
    t + lane - ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * lane;
  const yH = yIn(hrTop, hrS), yC = yIn(cadTop, cadS);

  const last = samples[samples.length - 1];
  const step = tickStep(total, pw);
  const ticks = Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step);
  const at = probe == null ? null : Math.min(total - 1, Math.max(0, Math.floor(((probe - LEFT) / pw) * total)));
  const hit = at == null ? null : pieces.find(p => at >= p.start && at < p.start + p.dur);
  const seen = at == null ? undefined : samples[at];
  const move = (e: PointerEvent) => setProbe(e.clientX - ref.current!.getBoundingClientRect().left);

  return (
    <div class="chart" ref={ref} onPointerDown={move} onPointerMove={e => { if (e.pointerType === 'mouse' || e.buttons) move(e); }}
      onPointerUp={e => { if (e.pointerType !== 'mouse') setTimeout(() => setProbe(null), 2500); }} onPointerLeave={e => { if (e.pointerType === 'mouse') setProbe(null); }}>
      {w > 0 && h > 60 && (
        <svg width={w} height={h} role="img" aria-label={`Trainingsprotokoll, ${clock(elapsed)} von ${clock(total)} gefahren`}>
          {ticks.map(t => <line key={t} class="grid" x1={x(t)} x2={x(t)} y1={0} y2={body} />)}
          {pieces.map((p, i) => {
            const x0 = x(p.start), x1 = x(p.start + p.dur), joined = p.state === 'done' || pieces[i + 1]?.state !== 'current' || p.state !== 'current';
            const g = joined && x1 - x0 > 4 ? 1.5 : 0;
            const label = x1 - x0 > 46 && p.state !== 'done' && !(p.state === 'current' && p.start < elapsed);
            return (
              <g key={i} class={`piece ${p.state}`}>
                <path d={`M${x0},${powerH}V${yP(p.from ?? ftp * 0.4)}L${x1 - g},${yP(p.to ?? ftp * 0.4)}V${powerH}Z`} fill={zoneColor(p.frac)} />
                {label && <text x={(x0 + x1) / 2} y={powerH - 8} text-anchor="middle">{p.to == null ? 'frei' : Math.round(Math.abs((p.from ?? 0) - p.to) < 3 ? p.to : Math.max(p.from!, p.to))}</text>}
              </g>
            );
          })}
          <line class="ftp-line" x1={LEFT} x2={LEFT + pw} y1={yP(ftp)} y2={yP(ftp)} />
          <text class="axis" x={LEFT - 6} y={yP(ftp) + 4} text-anchor="end">FTP</text>
          <line class="base" x1={LEFT} x2={LEFT + pw} y1={powerH} y2={powerH} />
          <path class="line power" d={trace(samples, s => s.power, x, yP, px)} />

          <rect class="lane" x={LEFT} y={hrTop} width={pw} height={lane} />
          <text class="axis" x={LEFT - 6} y={hrTop + lane / 2 + 4} text-anchor="end">HF</text>
          <path class="line hr" d={trace(samples, s => s.hr, x, yH, px)} />

          <rect class="lane" x={LEFT} y={cadTop} width={pw} height={lane} />
          <text class="axis" x={LEFT - 6} y={cadTop + lane / 2 + 4} text-anchor="end">TF</text>
          <path class="line cad" d={trace(samples, s => s.cadence, x, yC, px)} />

          {ticks.map(t => <text key={t} class="axis" x={x(t)} y={h - 4} text-anchor="middle">{t === 0 ? '0' : clock(t)}</text>)}
          {live && <line class="now" x1={x(elapsed)} x2={x(elapsed)} y1={0} y2={body} />}
          {live && last && <>
            {last.power != null && <text class="value" x={LEFT + pw + 8} y={Math.max(12, yP(last.power) + 5)}>{Math.round(last.power)}</text>}
            {last.hr != null && <text class="value" x={LEFT + pw + 8} y={hrTop + lane / 2 + 5}>{Math.round(last.hr)}</text>}
            {last.cadence != null && <text class="value" x={LEFT + pw + 8} y={cadTop + lane / 2 + 5}>{Math.round(last.cadence)}</text>}
          </>}
          {at != null && <line class="probe" x1={x(at)} x2={x(at)} y1={0} y2={body} />}
        </svg>
      )}
      {at != null && hit && (
        <div class="tip" style={{ left: `${Math.min(w - 190, Math.max(4, x(at) + 10))}px` }}>
          <b>{clock(at)}</b><span>Plan {pieceLabel(hit)}</span><span>Abschnitt {clock(hit.dur)}</span>
          {seen && <><span>Leistung {seen.power ?? '--'} W</span><span>HF {seen.hr ?? '--'} bpm</span><span>Trittfrequenz {seen.cadence == null ? '--' : Math.round(seen.cadence)}</span></>}
        </div>
      )}
    </div>
  );
}
