import fs from 'node:fs';
import {
  percentile,
  type ProbeMarker,
  type ProbeRecord,
} from './probe.ts';

export interface TimelineSvgOptions {
  title: string;
  subtitle: string;
  records: readonly ProbeRecord[];
  markers?: readonly ProbeMarker[];
}

function esc(s: string | number): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Renders a publication-grade SVG Timeline Scatter Plot of measured request
 * latencies, HTTP statuses, serving nodes, and vertical fault/recovery markers.
 */
export function writeTimelineSvg(
  filePath: string,
  { title, subtitle, records, markers = [] }: TimelineSvgOptions,
): void {
  const W = 960;
  const H = 420;
  const padL = 66;
  const padR = 34;
  const padT = 68;
  const padB = 56;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxTs = Math.max(
    1000,
    ...records.map((r) => r.ts_ms),
    ...markers.map((m) => m.ts_ms),
  );
  const rawMaxLat = Math.max(50, ...records.map((r) => r.latency_ms));
  const maxLat = Math.ceil(rawMaxLat * 1.15);
  const p95 = percentile(
    records.map((r) => r.latency_ms),
    95,
  );

  const xOf = (ts: number): number => padL + (ts / maxTs) * plotW;
  const yOf = (lat: number): number =>
    padT + plotH - Math.min(1, lat / maxLat) * plotH;

  const gridLines: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const val = Math.round((maxLat * i) / 4);
    const y = yOf(val).toFixed(1);
    gridLines.push(
      `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#272433" stroke-dasharray="4 4" />`,
      `<text x="${padL - 10}" y="${Number(y) + 4}" fill="#8e889c" font-size="10" text-anchor="end" font-family="monospace">${val}ms</text>`,
    );
  }

  for (let i = 0; i <= 5; i++) {
    const tSec = ((maxTs / 1000) * i) / 5;
    const x = (padL + (plotW * i) / 5).toFixed(1);
    gridLines.push(
      `<text x="${x}" y="${H - 22}" fill="#8e889c" font-size="10" text-anchor="middle" font-family="monospace">${tSec.toFixed(1)}s</text>`,
    );
  }

  const p95Y = yOf(p95).toFixed(1);

  const dots = records.map((r) => {
    const cx = xOf(r.ts_ms).toFixed(1);
    const cy = yOf(r.latency_ms).toFixed(1);
    const ok = r.status >= 200 && r.status < 300;
    let color = '#ef4444';
    if (ok) {
      if (r.op_type === 'write') color = '#f472b6';
      else if (r.app_node.includes('app-2') || r.lb_node === 'lb-2')
        color = '#38bdf8';
      else color = '#34d399';
    } else if (r.status === 503) {
      color = '#f59e0b';
    }
    const radius = r.op_type === 'write' ? 4.2 : 3.1;
    return `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${color}" fill-opacity="0.86" />`;
  });

  const markerEls = markers.map((m, idx) => {
    const x = xOf(m.ts_ms).toFixed(1);
    const labelY = padT + 15 + (idx % 3) * 16;
    const col = m.color || '#f43f5e';
    return [
      `<line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="${col}" stroke-width="1.6" stroke-dasharray="5 3" />`,
      `<rect x="${Number(x) + 4}" y="${labelY - 10}" width="${m.label.length * 6.1 + 10}" height="14" rx="3" fill="#171421" stroke="${col}" stroke-opacity="0.55" />`,
      `<text x="${Number(x) + 9}" y="${labelY}" fill="${col}" font-size="9.5" font-family="monospace" font-weight="bold">${esc(m.label)}</text>`,
    ].join('\n');
  });

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" fill="#0d0c12" rx="10" />
  <text x="${padL}" y="28" fill="#f5f1f8" font-size="15" font-weight="bold" font-family="sans-serif">${esc(title)}</text>
  <text x="${padL}" y="46" fill="#9b94a8" font-size="11" font-family="monospace">${esc(subtitle)}</text>

  <!-- Legend -->
  <g transform="translate(${W - 370}, 18)" font-family="monospace" font-size="9.5" fill="#cbc5d6">
    <circle cx="0" cy="0" r="3.5" fill="#34d399" /><text x="8" y="3">200 Read (Node A)</text>
    <circle cx="122" cy="0" r="3.5" fill="#38bdf8" /><text x="130" y="3">200 Read (Node B)</text>
    <circle cx="246" cy="0" r="4" fill="#f472b6" /><text x="254" y="3">201 Write</text>
    <circle cx="0" cy="16" r="3.5" fill="#f59e0b" /><text x="8" y="19">503 Degraded Guard</text>
    <circle cx="135" cy="16" r="3.5" fill="#ef4444" /><text x="143" y="19">Fault/Drop</text>
  </g>

  ${gridLines.join('\n  ')}
  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#302c3d" />

  <!-- p95 horizontal benchmark -->
  <line x1="${padL}" y1="${p95Y}" x2="${W - padR}" y2="${p95Y}" stroke="#a855f7" stroke-opacity="0.55" stroke-dasharray="2 3" />
  <text x="${W - padR - 4}" y="${Number(p95Y) - 4}" fill="#c084fc" font-size="9" text-anchor="end" font-family="monospace">p95 = ${p95}ms</text>

  ${dots.join('\n  ')}
  ${markerEls.join('\n  ')}
</svg>
`;
  fs.writeFileSync(filePath, svg, 'utf-8');
}
