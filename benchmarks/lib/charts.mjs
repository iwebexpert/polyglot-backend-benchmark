// SVG charts generated from the measurements: horizontal grouped bars with a value at
// every bar tip, and small multiples of line charts with shared scales (warm-up curves);
// one fixed colour per backend, a light and a dark variant (GitHub picks one with
// <picture> and prefers-color-scheme). No dependencies.
//
// Palette: eight categorical colours in a fixed order, one per backend, chosen so that
// neighbouring colours stay distinguishable (colour difference ΔE, OKLab × 100: at least 8.4 under
// simulated colour-vision deficiencies and 19.3 for normal vision, in both modes). Eight is
// the limit: a ninth backend needs small multiples, not a new hue.
// Aqua, yellow and magenta are below 3:1 on the light surface, so every bar carries a
// visible value label and every chart has a table next to it in the Markdown.

export const SERIES = [
  { key: 'go', label: 'Go', light: '#2a78d6', dark: '#3987e5' },
  { key: 'nest', label: 'NestJS', light: '#eb6834', dark: '#d95926' },
  { key: 'dotnet', label: '.NET', light: '#1baf7a', dark: '#199e70' },
  { key: 'kotlin', label: 'Kotlin', light: '#eda100', dark: '#c98500' },
  { key: 'rust', label: 'Rust', light: '#e87ba4', dark: '#d55181' },
  { key: 'java', label: 'Java', light: '#008300', dark: '#0ca30c' },
  { key: 'php', label: 'PHP', light: '#6250d6', dark: '#9085e9' },
  { key: 'python', label: 'Python', light: '#e34948', dark: '#e66767' },
];

const THEMES = {
  light: { surface: '#fcfcfb', text: '#0b0b0b', secondary: '#52514e', muted: '#6f6e69', grid: '#e4e3df' },
  dark: { surface: '#1a1a19', text: '#f0efec', secondary: '#c3c2b7', muted: '#9a998f', grid: '#383835' },
};

const FONT = "system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Rough text width for layout (system UI fonts average ~0.55 em per character). */
const textWidth = (s, size) => String(s).length * size * 0.56;

/** "Nice" axis ticks covering [0, max]. */
function linearTicks(max) {
  const raw = max / 5;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw);
  const ticks = [];
  for (let v = 0; v <= max * 1.0001 + step; v += step) {
    ticks.push(v);
    if (v >= max) break;
  }
  return ticks;
}

function logTicks(min, max) {
  const ticks = [];
  for (let e = Math.floor(Math.log10(min)); e <= Math.ceil(Math.log10(max)); e++) ticks.push(10 ** e);
  return ticks;
}

/**
 * groups: [{ label, sublabel?, values: { go: n, nest: n, … } }]; missing values are skipped.
 * format(v) → bar label; axisFormat(v) → tick label; log: logarithmic x axis.
 */
export function groupedBars({ title, subtitle, groups, format, axisFormat = format, log = false, note, theme = 'light', series = SERIES }) {
  const t = THEMES[theme];
  const width = 900;
  const left = 190;
  const right = 90;
  const bar = 14;
  const gap = 2;
  const groupGap = 18;
  const top = subtitle ? 92 : 72;
  const plotW = width - left - right;
  const keys = series.filter((s) => groups.some((g) => Number.isFinite(g.values[s.key])));
  const all = groups.flatMap((g) => keys.map((s) => g.values[s.key])).filter(Number.isFinite);
  const max = Math.max(...all);
  const min = Math.min(...all.filter((v) => v > 0));
  const ticks = log ? logTicks(min, max) : linearTicks(max);
  const domainMax = ticks.at(-1);
  const domainMin = log ? ticks[0] : 0;
  const x = (v) => (log ? ((Math.log10(v) - Math.log10(domainMin)) / (Math.log10(domainMax) - Math.log10(domainMin))) * plotW : (v / domainMax) * plotW);
  const groupH = keys.length * bar + (keys.length - 1) * gap;
  const plotH = groups.length * groupH + (groups.length - 1) * groupGap;
  const height = top + plotH + 46 + (note ? 18 : 0);
  const parts = [];

  parts.push(`<rect width="${width}" height="${height}" fill="${t.surface}"/>`);
  parts.push(`<text x="24" y="32" font-size="17" font-weight="600" fill="${t.text}">${esc(title)}</text>`);
  if (subtitle) parts.push(`<text x="24" y="54" font-size="13" fill="${t.secondary}">${esc(subtitle)}</text>`);
  // Legend: always present for two or more series.
  let lx = 24;
  const ly = top - 22;
  for (const s of keys) {
    parts.push(`<rect x="${lx}" y="${ly - 9}" width="10" height="10" rx="2" fill="${s[theme]}"/>`);
    parts.push(`<text x="${lx + 15}" y="${ly}" font-size="12" fill="${t.secondary}">${esc(s.label)}</text>`);
    lx += 15 + textWidth(s.label, 12) + 18;
  }
  // Grid and axis labels (recessive hairlines).
  for (const v of ticks) {
    const gx = left + x(v);
    parts.push(`<line x1="${gx.toFixed(1)}" y1="${top - 6}" x2="${gx.toFixed(1)}" y2="${top + plotH + 4}" stroke="${t.grid}" stroke-width="1"/>`);
    parts.push(`<text x="${gx.toFixed(1)}" y="${top + plotH + 20}" font-size="11" fill="${t.muted}" text-anchor="middle">${esc(axisFormat(v))}</text>`);
  }
  // Bars, square at the baseline and rounded (4px) at the data end, value at the tip.
  groups.forEach((g, gi) => {
    const gy = top + gi * (groupH + groupGap);
    parts.push(`<text x="${left - 12}" y="${gy + groupH / 2 + (g.sublabel ? -2 : 4)}" font-size="12.5" fill="${t.text}" text-anchor="end">${esc(g.label)}</text>`);
    if (g.sublabel) parts.push(`<text x="${left - 12}" y="${gy + groupH / 2 + 13}" font-size="11" fill="${t.muted}" text-anchor="end">${esc(g.sublabel)}</text>`);
    keys.forEach((s, si) => {
      const v = g.values[s.key];
      const y = gy + si * (bar + gap);
      if (!Number.isFinite(v)) {
        parts.push(`<text x="${left + 4}" y="${y + bar - 3}" font-size="11" fill="${t.muted}">${esc(s.label)}: n/a</text>`);
        return;
      }
      const w = Math.max(2, x(Math.max(v, domainMin)));
      const r = Math.min(4, w / 2, bar / 2);
      const x0 = left;
      const x1 = left + w;
      const path = `M${x0},${y} H${x1 - r} Q${x1},${y} ${x1},${y + r} V${y + bar - r} Q${x1},${y + bar} ${x1 - r},${y + bar} H${x0} Z`;
      parts.push(`<path d="${path}" fill="${s[theme]}"><title>${esc(`${g.label} · ${s.label}: ${format(v)}`)}</title></path>`);
      parts.push(`<text x="${(x1 + 6).toFixed(1)}" y="${y + bar - 3}" font-size="11" fill="${t.text}">${esc(format(v))}</text>`);
    });
  });
  if (note) parts.push(`<text x="24" y="${height - 12}" font-size="11" fill="${t.muted}">${esc(note)}</text>`);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" font-family="${FONT}">
<title>${esc(title)}</title>
<desc>${esc(subtitle ?? '')}</desc>
${parts.join('\n')}
</svg>
`;
}

/**
 * Small multiples of line charts: a grid of panels with shared scales (one x scale for the figure, one y
 * scale per row), so values compare across panels. Colours come from the caller (the series of a backend,
 * or the theme's ink via 'muted' / 'secondary').
 *   rows: [{ heading, y: { min, max, ticks, format }, panels: [{ title, lines, markers, vlines, segments }] }]
 *   lines: [{ points: [[x, y], ...], color, dash?, width? }]; markers: [{ x, y, color }];
 *   vlines: [{ x }] (a hairline across the panel); segments: [{ x1, x2, y, color }] (a 4 px bar).
 *   x: { min, max, ticks, format, title }; legend: [{ kind: 'line' | 'dash' | 'dot' | 'bar' | 'vline', color, label }]
 */
export function lineMultiples({ title, subtitle, columns, rows, x, legend = [], note, theme = 'light' }) {
  const t = THEMES[theme];
  const ink = (c) => (c === 'muted' || c === 'secondary' || c === 'text' ? t[c] : c);
  const width = 900;
  const left = 58;
  const right = 18;
  const gapX = 18;
  const panelH = 118;
  const rowHead = 24;
  const panelTitle = 18;
  const xAxisH = 24;
  const rowGap = 14;
  const top = (subtitle ? 92 : 72) + (legend.length ? 6 : 0);
  const panelW = (width - left - right - (columns - 1) * gapX) / columns;
  const rowBlock = (r) => rowHead + Math.ceil(r.panels.length / columns) * (panelTitle + panelH + xAxisH) + rowGap;
  const height = top + rows.reduce((h, r) => h + rowBlock(r), 0) + (x.title ? 4 : 0) + (note ? 22 : 8);
  const sx = (v) => ((v - x.min) / (x.max - x.min)) * panelW;
  const parts = [];

  parts.push(`<rect width="${width}" height="${height}" fill="${t.surface}"/>`);
  parts.push(`<text x="24" y="32" font-size="17" font-weight="600" fill="${t.text}">${esc(title)}</text>`);
  if (subtitle) parts.push(`<text x="24" y="54" font-size="13" fill="${t.secondary}">${esc(subtitle)}</text>`);
  // Legend for line styles and marks (identity of the backend is in each panel's title).
  let lx = 24;
  const ly = top - 24;
  for (const item of legend) {
    const c = ink(item.color);
    if (item.kind === 'dot') parts.push(`<circle cx="${lx + 9}" cy="${ly - 4}" r="4" fill="${c}" stroke="${t.surface}" stroke-width="2"/>`);
    else if (item.kind === 'bar') parts.push(`<line x1="${lx}" y1="${ly - 4}" x2="${lx + 18}" y2="${ly - 4}" stroke="${c}" stroke-width="4" stroke-linecap="round"/>`);
    else if (item.kind === 'vline') parts.push(`<line x1="${lx + 9}" y1="${ly - 11}" x2="${lx + 9}" y2="${ly + 3}" stroke="${c}" stroke-width="1.2" stroke-dasharray="2 3"/>`);
    else parts.push(`<line x1="${lx}" y1="${ly - 4}" x2="${lx + 18}" y2="${ly - 4}" stroke="${c}" stroke-width="2" stroke-linecap="round"${item.kind === 'dash' ? ' stroke-dasharray="5 4"' : ''}/>`);
    parts.push(`<text x="${lx + 24}" y="${ly}" font-size="12" fill="${t.secondary}">${esc(item.label)}</text>`);
    lx += 24 + textWidth(item.label, 12) + 20;
  }

  let y0 = top;
  for (const row of rows) {
    const { y } = row;
    const sy = (v) => panelH - ((Math.min(Math.max(v, y.min), y.max) - y.min) / (y.max - y.min)) * panelH;
    if (row.heading) parts.push(`<text x="24" y="${y0 + 15}" font-size="13" font-weight="600" fill="${t.text}">${esc(row.heading)}</text>`);
    row.panels.forEach((p, i) => {
      const col = i % columns;
      const px = left + col * (panelW + gapX);
      const py = y0 + rowHead + Math.floor(i / columns) * (panelTitle + panelH + xAxisH) + panelTitle;
      const X = (v) => (px + sx(v)).toFixed(1);
      const Y = (v) => (py + sy(v)).toFixed(1);
      parts.push(`<text x="${px}" y="${py - 6}" font-size="12.5" fill="${t.text}">${esc(p.title)}</text>`);
      // Recessive grid: horizontal hairlines at the y ticks, labels left of the first column only.
      for (const v of y.ticks) {
        parts.push(`<line x1="${px}" y1="${Y(v)}" x2="${(px + panelW).toFixed(1)}" y2="${Y(v)}" stroke="${t.grid}" stroke-width="1"/>`);
        if (col === 0) parts.push(`<text x="${px - 6}" y="${(Number(Y(v)) + 4).toFixed(1)}" font-size="11" fill="${t.muted}" text-anchor="end">${esc(y.format(v))}</text>`);
      }
      for (const v of x.ticks) {
        parts.push(`<line x1="${X(v)}" y1="${py + panelH}" x2="${X(v)}" y2="${py + panelH + 4}" stroke="${t.grid}" stroke-width="1"/>`);
        parts.push(`<text x="${X(v)}" y="${py + panelH + 16}" font-size="11" fill="${t.muted}" text-anchor="middle">${esc(x.format(v))}</text>`);
      }
      for (const v of p.vlines ?? []) parts.push(`<line x1="${X(v.x)}" y1="${py}" x2="${X(v.x)}" y2="${py + panelH}" stroke="${t.muted}" stroke-width="1.2" stroke-dasharray="2 3"/>`);
      for (const s of p.segments ?? []) parts.push(`<line x1="${X(s.x1)}" y1="${Y(s.y)}" x2="${X(s.x2)}" y2="${Y(s.y)}" stroke="${ink(s.color)}" stroke-width="4" stroke-linecap="round"/>`);
      for (const l of p.lines ?? []) {
        const pts = l.points.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
        if (pts.length < 2) continue;
        parts.push(`<polyline fill="none" stroke="${ink(l.color)}" stroke-width="${l.width ?? 2}" stroke-linejoin="round" stroke-linecap="round"${l.dash ? ' stroke-dasharray="5 4"' : ''} points="${pts.map(([a, b]) => `${X(a)},${Y(b)}`).join(' ')}"/>`);
      }
      for (const m of p.markers ?? []) parts.push(`<circle cx="${X(m.x)}" cy="${Y(m.y)}" r="4" fill="${ink(m.color)}" stroke="${t.surface}" stroke-width="2"/>`);
    });
    y0 += rowBlock(row);
  }
  if (x.title) parts.push(`<text x="${left}" y="${y0 - rowGap + 2}" font-size="11" fill="${t.muted}">${esc(x.title)}</text>`);
  if (note) parts.push(`<text x="24" y="${height - 10}" font-size="11" fill="${t.muted}">${esc(note)}</text>`);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" font-family="${FONT}">
<title>${esc(title)}</title>
<desc>${esc(subtitle ?? '')}</desc>
${parts.join('\n')}
</svg>
`;
}
