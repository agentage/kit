// node scripts/shell-grid.mjs: writes docs/shell-grid.svg from GRID, the one description of the shell grid.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Names are the data-region, data-shell-area and data-api values of src/frame (the names tests and grid checks read).
const c = (name, kind, hint, flex) => ({ name, kind, hint, flex });
const A = 'app';
const S = 'shell';
export const GRID = {
  left: {
    label: 'left panel',
    w: 200,
    rows: [
      { h: 38, cells: [c('shell: host', S), c('shell: history', S)] },
      { cells: [c('shell: search', S, 'Search (Ctrl K)')] },
      { cells: [c('shell: pinned', S, 'agentage.app.pinned rows\n(when any)')] },
      { cells: [c('shell: apps', S, 'each installed extension\nadds items')] },
      { cells: [c('region: nav', A)] },
      { spacer: true },
      { cells: [c('shell: account', S)] },
    ],
  },
  center: {
    label: 'center',
    rows: [
      {
        h: 38,
        cells: [
          c('shell: side pane', S),
          c('region: lead', A),
          c('shell: title', S, 'setPages'),
          c('api: setActions', A),
          c('shell: tools', S),
        ],
      },
      {
        grow: true,
        cells: [c('region: side', A, '', 0.3), c('region: main', A, 'the app root', 0.7)],
      },
      { cells: [c('region: bottom', A, 'title, count, collapse')] },
    ],
  },
  right: {
    label: 'right panel',
    w: 280,
    rows: [
      {
        h: 38,
        cells: [c('shell: tabs', S), c('shell: panel', S), c('shell: window', S, 'desktop only')],
      },
      { grow: true, cells: [c('api: <PanelTab>', A, 'the body of one tab')] },
    ],
  },
  popup: [c('shell: popup', S, 'title bar, close, drag'), c('api: <Popup>', A, 'the body')],
};

const W = 1040;
const M = 14;
const G = 10;
const PAD = 6;
const GAP = 6;
const PH = 372;
const FS = 10;
const HS = 9;
const CW = 0.6;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const textW = (s, size) => s.length * size * CW;
const lines = (cell) => (cell.hint ? cell.hint.split('\n') : []);
const need = (cell) =>
  Math.max(textW(cell.name, FS), ...lines(cell).map((l) => textW(l, HS))) + 2 * PAD;
const autoH = (row) => 25 + 12 * Math.max(0, ...row.cells.map((x) => lines(x).length));

const COLORS = {
  app: ['#f5a524', '#f5c46b', 2, ''],
  shell: ['#8b91a1', '#a4a9b6', 1, ' stroke-dasharray="4 3"'],
};
const boxSvg = (cell, x, y, w, h) => {
  const [stroke, ink, sw, dash] = COLORS[cell.kind];
  const mid = y + h / 2;
  const hs = lines(cell);
  const top = mid - (hs.length * 12) / 2;
  const hint = hs
    .map(
      (l, i) =>
        `<text x="${x + PAD}" y="${top + 13 + i * 12}" font-size="${HS}" fill="${ink}" opacity=".75">${esc(l)}</text>`
    )
    .join('');
  const ny = hs.length ? top + 1 : mid + 3.7;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash}/>
<text x="${x + PAD}" y="${ny}" font-size="${FS}" fill="${ink}">${esc(cell.name)}</text>${hint}`;
};

const rowSvg = (row, x, y, w, h) => {
  const gaps = (row.cells.length - 1) * GAP;
  const avail = w - gaps;
  const flexed = row.cells.some((k) => k.flex);
  const mins = row.cells.map(need);
  const spare = avail - mins.reduce((a, b) => a + b, 0);
  const widths = row.cells.map((k, i) =>
    flexed ? avail * k.flex : mins[i] + spare / row.cells.length
  );
  widths.forEach((cw, i) => {
    if (cw < mins[i] - 0.01)
      throw new Error(
        `"${row.cells[i].name}" does not fit: ${cw.toFixed(0)} < ${mins[i].toFixed(0)}`
      );
  });
  let cx = x;
  return row.cells
    .map((k, i) => {
      const out = boxSvg(k, cx, y, widths[i], h);
      cx += widths[i] + GAP;
      return out;
    })
    .join('\n');
};

const panelSvg = (p, x, y, w) => {
  const inner = w - 16;
  const fixed = p.rows.reduce((n, r) => n + (r.spacer || r.grow ? 0 : (r.h ?? autoH(r))), 0);
  const flexRows = p.rows.filter((r) => r.spacer || r.grow).length;
  const free = PH - 16 - fixed - (p.rows.length - 1) * GAP;
  let cy = y + 8;
  const body = p.rows.map((r) => {
    const h = r.spacer || r.grow ? free / flexRows : (r.h ?? autoH(r));
    const out = r.spacer ? '' : rowSvg(r, x + 8, cy, inner, h);
    cy += h + GAP;
    return out;
  });
  return `<text x="${x + 2}" y="${y - 7}" font-size="10" fill="#8b91a1">${esc(p.label)}</text>
<rect x="${x}" y="${y}" width="${w}" height="${PH}" rx="10" fill="#12141b" stroke="#2c303c"/>
${body.join('\n')}`;
};

export const renderSvg = () => {
  const { left, center, right, popup } = GRID;
  const cw = W - 2 * M - 2 * G - left.w - right.w;
  const top = M + 14;
  const cx = M + left.w + G;
  const rx = cx + cw + G;
  const pw = 230;
  const px = cx + cw - pw - 28;
  const py = top + 38 + 20 + 70;
  const H = top + PH + 46;
  const [pop, body] = popup;
  const popSvg = `<rect x="${px}" y="${py}" width="${pw}" height="104" rx="10" fill="#181b24" stroke="#8b91a1" stroke-dasharray="4 3"/>
${boxSvg(pop, px + 10, py + 10, pw - 20, 38)}
${boxSvg(body, px + 10, py + 56, pw - 20, 38)}`;
  const ly = top + PH + 22;
  const legend = `<rect x="${M}" y="${ly - 9}" width="22" height="12" rx="3" fill="none" stroke="#f5a524" stroke-width="2"/>
<text x="${M + 30}" y="${ly + 1}" font-size="11" fill="#a4a9b6">solid: the app fills it</text>
<rect x="${M + 190}" y="${ly - 9}" width="22" height="12" rx="3" fill="none" stroke="#8b91a1" stroke-dasharray="4 3"/>
<text x="${M + 220}" y="${ly + 1}" font-size="11" fill="#a4a9b6">dashed: the shell owns it</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="t d" font-family="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif">
<title id="t">The shell grid</title>
<desc id="d">Three panels. Solid amber boxes are the places an app fills: region nav, region lead, api setActions, region side, region main, region bottom, api PanelTab and api Popup. Dashed grey boxes are shell areas: host, history, nav, apps, account, side pane, title, tools, tabs, panel, window and the popup frame.</desc>
<rect width="${W}" height="${H}" rx="12" fill="#090a0e"/>
${panelSvg(left, M, top, left.w)}
${panelSvg(center, cx, top, cw)}
${panelSvg(right, rx, top, right.w)}
${popSvg}
${legend}
</svg>
`;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const out = new URL('../docs/shell-grid.svg', import.meta.url);
  writeFileSync(out, renderSvg());
  console.log(`wrote ${out.pathname}`);
}
