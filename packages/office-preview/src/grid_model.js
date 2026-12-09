// Grid geometry for the read-only sheet preview.
//
// Everything here is a pure function of (sheet, freeze, scroll, viewport): no
// DOM, no canvas, no timers. sheet.js draws from it and the tests drive it
// directly, so the frozen-pane arithmetic — the part that is easy to get wrong
// — is checked without a browser.
import * as XLSX from "xlsx";

export const HEADER_W = 48;
export const HEADER_H = 24;
export const ROW_H = 22;
export const DEFAULT_COL_W = 88;
export const MIN_COL_W = 40;
export const MAX_COL_W = 360;
export const MIN_SCALE = 0.5;
export const MAX_SCALE = 2;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/// Column letters for the header row: 0 -> "A", 25 -> "Z", 26 -> "AA".
export function columnLabel(index) {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function columnWidth(info) {
  let px = DEFAULT_COL_W;
  if (info) {
    if (typeof info.wpx === "number" && info.wpx > 0) px = info.wpx;
    else if (typeof info.wch === "number" && info.wch > 0) px = Math.round(info.wch * 7 + 12);
    else if (typeof info.width === "number" && info.width > 0) px = Math.round(info.width * 7 + 12);
  }
  return clamp(px, MIN_COL_W, MAX_COL_W);
}

/// Freeze counts are absolute; the sheet may start at a cell other than A1, so
/// only the panes that actually cover the data window are worth honouring.
function freezeWithin(freeze, origin, split, limit) {
  if (!freeze) return 0;
  return clamp((Number(split) || 0) - origin, 0, limit);
}

export function makeLayout(sheet, freeze) {
  const range = XLSX.utils.decode_range(sheet["!ref"] || "A1");
  const originRow = range.s.r;
  const originCol = range.s.c;
  const rows = Math.max(0, range.e.r - range.s.r + 1);
  const cols = Math.max(0, range.e.c - range.s.c + 1);
  const widths = new Array(cols);
  const meta = sheet["!cols"] || [];
  for (let c = 0; c < cols; c += 1) widths[c] = columnWidth(meta[c]);

  const layout = {
    sheet,
    rows,
    cols,
    originRow,
    originCol,
    widths,
    rowH: ROW_H,
    freezeRows: freezeWithin(freeze, originRow, (freeze && freeze.rows) || 0, rows),
    freezeCols: freezeWithin(freeze, originCol, (freeze && freeze.cols) || 0, cols),
  };
  const merged = mergeIndex(sheet, layout);
  layout.spans = merged.spans;
  layout.covered = merged.covered;
  return layout;
}

/// Scaled widths, running offsets and the fixed-pane sizes for one zoom level.
/// Rebuilt whenever the scale changes; the rest of the module reads from it.
export function metrics(layout, scale) {
  const step = clamp(Number(scale) || 1, MIN_SCALE, MAX_SCALE);
  const cols = layout.cols;
  const widths = new Array(cols);
  const xs = new Float64Array(cols + 1);
  for (let c = 0; c < cols; c += 1) {
    widths[c] = Math.max(1, Math.round(layout.widths[c] * step));
    xs[c + 1] = xs[c] + widths[c];
  }
  const rowH = Math.max(1, Math.round(layout.rowH * step));
  return {
    scale: step,
    widths,
    xs,
    rowH,
    headerW: Math.round(HEADER_W * step),
    headerH: Math.round(HEADER_H * step),
    frozenW: xs[layout.freezeCols],
    frozenH: layout.freezeRows * rowH,
    totalW: xs[cols],
    totalH: layout.rows * rowH,
  };
}

export function contentSize(m) {
  return { width: m.headerW + m.totalW, height: m.headerH + m.totalH };
}

/// Screen-space top-left corner of a cell. Frozen rows and columns stay put;
/// everything else is shifted by the scroll offset.
export function cellOrigin(m, layout, row, col, scroll) {
  const fc = layout.freezeCols;
  const fr = layout.freezeRows;
  const x =
    col < fc
      ? m.headerW + m.xs[col]
      : m.headerW + m.frozenW + (m.xs[col] - m.xs[fc]) - scroll.x;
  const y =
    row < fr
      ? m.headerH + row * m.rowH
      : m.headerH + m.frozenH + (row - fr) * m.rowH - scroll.y;
  return { x, y };
}

/// Drawn size of a cell, honouring a merge anchor's span.
export function cellSize(m, layout, row, col) {
  const span = layout.spans.get(`${row}:${col}`);
  const rowSpan = span ? span.rs : 1;
  const colSpan = span ? span.cs : 1;
  return { w: m.xs[col + colSpan] - m.xs[col], h: rowSpan * m.rowH };
}

/// Largest index whose leading edge is <= value.
function indexAt(offsets, value, count) {
  if (value <= 0) return 0;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid] <= value) lo = mid;
    else hi = mid - 1;
  }
  return Math.min(count - 1, lo);
}

export function colAt(m, layout, px, scroll) {
  const fc = layout.freezeCols;
  const local =
    px < m.headerW + m.frozenW
      ? px - m.headerW
      : px - m.headerW - m.frozenW + scroll.x + m.xs[fc];
  return indexAt(m.xs, local, layout.cols);
}

export function rowAt(m, layout, py, scroll) {
  const fr = layout.freezeRows;
  const local =
    py < m.headerH + m.frozenH
      ? py - m.headerH
      : py - m.headerH - m.frozenH + scroll.y + fr * m.rowH;
  return clamp(Math.floor(local / m.rowH), 0, layout.rows - 1);
}

/// Which band a screen point lands in. `kind` is "cell", "column", "row",
/// "corner" or "outside" (past the used range).
export function hitTest(m, layout, px, py, scroll) {
  if (px < 0 || py < 0) return { kind: "outside" };
  const fc = layout.freezeCols;
  const rightEdge = m.headerW + m.frozenW + (m.totalW - m.xs[fc]) - scroll.x;
  const bottomEdge = m.headerH + m.frozenH + (m.totalH - layout.freezeRows * m.rowH) - scroll.y;
  if (px < m.headerW && py < m.headerH) return { kind: "corner" };
  if (py < m.headerH) return px > rightEdge ? { kind: "outside" } : { kind: "column", col: colAt(m, layout, px, scroll) };
  if (px < m.headerW) return py > bottomEdge ? { kind: "outside" } : { kind: "row", row: rowAt(m, layout, py, scroll) };
  if (px > rightEdge || py > bottomEdge) return { kind: "outside" };
  return {
    kind: "cell",
    row: rowAt(m, layout, py, scroll),
    col: colAt(m, layout, px, scroll),
  };
}

/// Rows worth drawing: the frozen band plus the slice under the scroll offset.
export function visibleRows(m, layout, scroll, viewH) {
  const fr = layout.freezeRows;
  const scrolled = scroll.y;
  const windowH = Math.max(0, viewH - m.headerH - m.frozenH);
  const first = clamp(fr + Math.floor(scrolled / m.rowH), 0, Math.max(0, layout.rows - 1));
  const last = clamp(
    fr + Math.floor((scrolled + windowH) / m.rowH),
    first,
    Math.max(0, layout.rows - 1),
  );
  return { first, last };
}

export function visibleCols(m, layout, scroll, viewW) {
  const fc = layout.freezeCols;
  const windowW = Math.max(0, viewW - m.headerW - m.frozenW);
  const first = clamp(
    indexAt(m.xs, scroll.x + m.xs[fc], layout.cols),
    0,
    Math.max(0, layout.cols - 1),
  );
  const last = clamp(
    indexAt(m.xs, scroll.x + m.xs[fc] + windowW, layout.cols),
    first,
    Math.max(0, layout.cols - 1),
  );
  return { first, last };
}

/// Values as Excel would show them: `w` when the file carries it, otherwise the
/// formatted value. Dates arrive as Date objects because main reads with
/// cellDates.
export function cellText(layout, row, col) {
  const address = { r: layout.originRow + row, c: layout.originCol + col };
  const cell = layout.sheet[XLSX.utils.encode_cell(address)];
  if (!cell) return "";
  if (cell.w !== undefined && cell.w !== null) return String(cell.w);
  const text = XLSX.utils.format_cell(cell);
  return text === undefined || text === null ? "" : String(text);
}

export function isNumeric(layout, row, col) {
  const address = { r: layout.originRow + row, c: layout.originCol + col };
  const cell = layout.sheet[XLSX.utils.encode_cell(address)];
  return Boolean(cell) && (cell.t === "n" || cell.t === "d");
}

export function mergeIndex(sheet, layout) {
  const spans = new Map();
  const covered = new Set();
  for (const merge of sheet["!merges"] || []) {
    const row = merge.s.r - layout.originRow;
    const col = merge.s.c - layout.originCol;
    const rs = merge.e.r - merge.s.r + 1;
    const cs = merge.e.c - merge.s.c + 1;
    if (row < 0 || col < 0 || rs < 1 || cs < 1) continue;
    if (rs === 1 && cs === 1) continue;
    spans.set(`${row}:${col}`, { rs, cs });
    for (let dr = 0; dr < rs; dr += 1) {
      for (let dc = 0; dc < cs; dc += 1) {
        if (dr || dc) covered.add(`${row + dr}:${col + dc}`);
      }
    }
  }
  return { spans, covered };
}

/// Keeps the scroll offset inside the range the scrollbars actually allow.
export function clampScroll(m, layout, scroll, viewW, viewH) {
  const size = contentSize(m);
  return {
    x: clamp(scroll.x, 0, Math.max(0, size.width - viewW)),
    y: clamp(scroll.y, 0, Math.max(0, size.height - viewH)),
  };
}

/// The selection rectangle in cell coordinates, normalised.
export function selectionBounds(selection) {
  const r0 = Math.min(selection.anchor.row, selection.focus.row);
  const r1 = Math.max(selection.anchor.row, selection.focus.row);
  const c0 = Math.min(selection.anchor.col, selection.focus.col);
  const c1 = Math.max(selection.anchor.col, selection.focus.col);
  return { r0, r1, c0, c1 };
}

export function addressLabel(layout, row, col) {
  return `${columnLabel(layout.originCol + col)}${layout.originRow + row + 1}`;
}

/// Excel's quoting rule for clipboard fields: a value containing a tab, a
/// newline or a quote is wrapped in quotes, and its quotes are doubled.
function quoteField(text) {
  return /[\t\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/// The selection as tab-separated rows — what every spreadsheet puts on the
/// clipboard, and what a paste into Excel expects.
export function rangeText(layout, bounds) {
  const lines = [];
  for (let row = bounds.r0; row <= bounds.r1; row += 1) {
    const fields = [];
    for (let col = bounds.c0; col <= bounds.c1; col += 1) {
      fields.push(quoteField(cellText(layout, row, col)));
    }
    lines.push(fields.join("\t"));
  }
  return lines.join("\n");
}

/// Ctrl+Arrow, approximately as Excel does it: from an empty cell, skip to the
/// next filled one; from a filled cell, walk to the last cell of the block. The
/// two rules are what makes "jump to the end of my data" feel right, and what a
/// single "move by one" cannot express.
export function blockEdge(layout, row, col, dRow, dCol) {
  const empty = (r, c) => cellText(layout, r, c) === "";
  const filled = !empty(row, col);
  let r = row;
  let c = col;
  for (;;) {
    const nextRow = r + dRow;
    const nextCol = c + dCol;
    if (nextRow < 0 || nextCol < 0 || nextRow >= layout.rows || nextCol >= layout.cols) break;
    const nextEmpty = empty(nextRow, nextCol);
    if (filled) {
      // Stop on the last cell of the block, never step outside it.
      if (nextEmpty) break;
      r = nextRow;
      c = nextCol;
    } else {
      // Cross the gap and land on the first filled cell; if the sheet runs out
      // first, the loop above leaves us on the last row or column.
      r = nextRow;
      c = nextCol;
      if (!nextEmpty) break;
    }
  }
  return { row: r, col: c };
}

