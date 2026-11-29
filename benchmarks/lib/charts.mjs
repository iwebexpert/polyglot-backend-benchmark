// SVG charts generated from the measurements: horizontal grouped bars with a value at
// every bar tip, one fixed colour per backend, a light and a dark variant (GitHub picks
// one with <picture> and prefers-color-scheme). No dependencies.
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
