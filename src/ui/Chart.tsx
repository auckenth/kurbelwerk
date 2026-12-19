import { useId, useState } from 'preact/hooks';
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

const LEFT = 34, RIGHT = 44, AXIS = 20, GAP = 12;

interface Point { x: number; y: number }

/** Mittelt auf höchstens einen Punkt je Pixel und trennt bei Lücken. */
function trace(samples: Sample[], get: (s: Sample) => number | null | undefined, x: (t: number) => number, y: (v: number) => number, pxPerS: number): Point[][] {
  const n = Math.max(3, Math.ceil(1.5 / pxPerS));
  const runs: Point[][] = [];
  let run: Point[] | null = null;
  for (let i = 0; i < samples.length; i += n) {
    let sum = 0, c = 0;
    const end = Math.min(samples.length, i + n);
    for (let k = i; k < end; k++) { const v = get(samples[k]); if (v != null) { sum += v; c++; } }
    if (!c) { run = null; continue; }
    if (!run) runs.push(run = []);
    run.push({ x: x((i + end) / 2), y: y(sum / c) });
  }
  return runs;
}
const path = (p: Point[]) => p.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`).join('');
const line = (runs: Point[][]) => runs.map(path).join('');
const area = (runs: Point[][], base: number) =>
  runs.filter(r => r.length > 1).map(r => `${path(r)}V${base}H${r[0].x.toFixed(1)}Z`).join('');

const tickStep = (total: number, w: number) =>
  [60, 120, 300, 600, 900, 1200, 1800, 3600].find(s => (s / total) * w > 74) ?? 3600;

interface Lane { id: string; label: string; get: (s: Sample) => number | null | undefined; lo: number; hi: number; pad: number; guides?: number[]; text: (v: number) => string }

/**
 * Trainingsprotokoll. Der Plan liegt als blasses Profil im Hintergrund; die gefahrene
 * Leistung malt ihn in Zonenfarben aus. Darunter HF, Trittfrequenz und DFA α1 auf derselben Zeitachse.
 */
export function Chart({ pieces, samples, elapsed, total, ftp, live }: Props) {
  const { ref, w, h } = useSize<HTMLDivElement>();
  const fill = useId();
  const [probe, setProbe] = useState<number | null>(null);
  const pw = Math.max(1, w - LEFT - RIGHT);
  const x = (t: number) => LEFT + (t / Math.max(1, total)) * pw;
  const px = pw / Math.max(1, total);
  const body = Math.max(0, h - AXIS);

  const lanes: Lane[] = [
    { id: 'hr', label: 'HF', get: s => s.hr, lo: 90, hi: 160, pad: 5, text: v => String(Math.round(v)) },
    { id: 'cad', label: 'TF', get: s => s.cadence, lo: 70, hi: 105, pad: 5, text: v => String(Math.round(v)) },
  ];
  if (h > 260) lanes.push({ id: 'a1', label: 'α1', get: s => s.a1, lo: 0.4, hi: 1.2, pad: 0.05, guides: [0.75, 0.5], text: v => v.toFixed(2) });
  const laneH = Math.max(22, body * (lanes.length > 2 ? 0.115 : 0.15));
  const powerH = Math.max(0, body - lanes.length * (laneH + GAP));

  const maxPlan = pieces.reduce((m, p) => Math.max(m, p.from ?? 0, p.to ?? 0), ftp * 1.15);
  const maxReal = samples.reduce((m, s) => Math.max(m, s.power ?? 0), 0);
  const top = Math.max(maxPlan, Math.min(maxReal, maxPlan * 1.3)) * 1.06;
  const yP = (v: number) => powerH - (Math.min(v, top) / top) * (powerH - 4);

  const last = samples[samples.length - 1];
  const power = trace(samples, s => s.power, x, yP, px);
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
          <defs>
            <linearGradient id={fill} gradientUnits="userSpaceOnUse" x1={x(0)} x2={x(Math.max(1, elapsed))} y1={0} y2={0}>
              {pieces.filter(p => p.start < elapsed).flatMap((p, i) => [p.start, Math.min(elapsed, p.start + p.dur)].map((t, k) =>
                <stop key={`${i}${k}`} offset={t / Math.max(1, elapsed)} style={{ stopColor: zoneColor(p.frac) }} />))}
            </linearGradient>
          </defs>
          {pieces.map((p, i) => {
            const x0 = x(p.start), x1 = x(p.start + p.dur);
            const joined = p.state === 'current' && pieces[i + 1]?.state === 'current';
            const right = x1 - (!joined && x1 - x0 > 4 ? 2 : 0);
            const y0 = yP(p.from ?? ftp * 0.4), y1 = yP(p.to ?? ftp * 0.4);
            const r = Math.abs(y0 - y1) < 1 && right - x0 > 8 && !joined && p.state !== 'current' ? 3 : 0;
            const label = x1 - x0 > 46 && p.state === 'next';
            return (
              <g key={i} class={`piece ${p.state}`}>
                <path d={`M${x0},${powerH}V${y0 + r}q0,${-r} ${r},${-r}L${right - r},${y1}q${r},0 ${r},${r}V${powerH}Z`} fill={zoneColor(p.frac)} />
                {label && <text x={(x0 + x1) / 2} y={powerH - 10} text-anchor="middle">{p.to == null ? 'frei' : Math.round(Math.abs((p.from ?? 0) - p.to) < 3 ? p.to : Math.max(p.from!, p.to))}</text>}
              </g>
            );
          })}
          <path class="ridden" d={area(power, powerH)} fill={`url(#${fill})`} />
          <line class="ftp-line" x1={LEFT} x2={LEFT + pw} y1={yP(ftp)} y2={yP(ftp)} />
          <text class="axis" x={LEFT - 8} y={yP(ftp) + 4} text-anchor="end">FTP</text>
          <path class="line power" d={line(power)} />
          {live && last?.power != null && <text class="value" x={LEFT + pw + 10} y={Math.max(12, yP(last.power) + 5)}>{Math.round(last.power)}</text>}

          {lanes.map((l, i) => {
            const y0 = powerH + GAP + i * (laneH + GAP);
            let { lo, hi } = l;
            for (const s of samples) { const v = l.get(s); if (v) { lo = Math.min(lo, Math.max(v, l.lo * 0.5) - l.pad); hi = Math.max(hi, v + l.pad); } }
            const y = (v: number) => y0 + laneH - ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * laneH;
            const now = last && l.get(last);
            return (
              <g key={l.id}>
                <line class="base" x1={LEFT} x2={LEFT + pw} y1={y0 + laneH} y2={y0 + laneH} />
                {l.guides?.map(g => <line key={g} class="guide" x1={LEFT} x2={LEFT + pw} y1={y(g)} y2={y(g)} />)}
                <text class="axis" x={LEFT - 8} y={y0 + laneH / 2 + 5} text-anchor="end">{l.label}</text>
                <path class={`line ${l.id}`} d={line(trace(samples, l.get, x, y, px))} />
                {live && now != null && <text class="value" x={LEFT + pw + 10} y={y0 + laneH / 2 + 5}>{l.text(now)}</text>}
              </g>
            );
          })}

          {ticks.map(t => <text key={t} class="axis" x={x(t)} y={h - 3} text-anchor="middle">{t === 0 ? '0' : clock(t)}</text>)}
          {live && <line class="now" x1={x(elapsed)} x2={x(elapsed)} y1={0} y2={body} />}
          {at != null && <line class="probe" x1={x(at)} x2={x(at)} y1={0} y2={body} />}
        </svg>
      )}
      {at != null && hit && (
        <div class="tip" style={{ left: `${Math.min(w - 190, Math.max(4, x(at) + 10))}px` }}>
          <b>{clock(at)}</b><span>Plan {pieceLabel(hit)}</span><span>Abschnitt {clock(hit.dur)}</span>
          {seen && <><span>Leistung {seen.power ?? '--'} W</span><span>HF {seen.hr ?? '--'} bpm</span>
            <span>Trittfrequenz {seen.cadence == null ? '--' : Math.round(seen.cadence)}</span>
            {seen.a1 != null && <span>DFA α1 {seen.a1.toFixed(2)}</span>}</>}
        </div>
      )}
    </div>
  );
}
