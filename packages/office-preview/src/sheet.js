// Sheet preview: a canvas grid instead of a DOM table.
//
// A DOM table costs one element per cell, so a 50k-row sheet either lags or has
// to be truncated. Here the scroll container only carries a spacer for the
// scrollbars and the canvas repaints the visible window, so row count stops
// mattering. Column letters, row numbers, frozen panes, selection and zoom are
// all drawn by the same pass.
import * as XLSX from "xlsx";
import { onTheme } from "@qbird/plugin-sdk";
import {
  MAX_SCALE,
  MIN_SCALE,
  addressLabel,
  blockEdge,
  cellOrigin,
  cellSize,
  cellText,
  columnLabel,
  contentSize,
  hitTest,
  isNumeric,
  makeLayout,
  metrics,
  rangeText,
  selectionBounds,
  visibleCols,
  visibleRows,
} from "./grid_model.js";

// Host colours arrive as `--qb-*` custom properties (see the SDK). They are
// read once per paint instead of captured at module scope: a palette swap has to
// reach a canvas that has already drawn, and CSS cannot restyle pixels.
const FALLBACK = {
  paper: "#fffdfa",
  ink: "#4a3d34",
  ink2: "#7a6a5c",
  ink3: "#a2948a",
  line: "#e7dfd6",
  headFill: "#f6efe6",
  headActive: "#efe3d5",
  accent: "#b4703f",
};

function readColors() {
  const style = getComputedStyle(document.documentElement);
  const pick = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  return {
    paper: pick("--qb-surface", FALLBACK.paper),
    ink: pick("--qb-text", FALLBACK.ink),
    ink2: pick("--qb-text-2", FALLBACK.ink2),
    ink3: pick("--qb-text-3", FALLBACK.ink3),
    line: pick("--qb-line", FALLBACK.line),
    headFill: pick("--qb-surface-warm", FALLBACK.headFill),
    headActive: pick("--qb-accent-wash", FALLBACK.headActive),
    accent: pick("--qb-accent", FALLBACK.accent),
  };
}

const FONT_STACK = '"Segoe UI", system-ui, -apple-system, "Microsoft YaHei", sans-serif';

/// Raw parts inside the xlsx package. `bookFiles` keeps them around, which is
/// the only way to see the frozen-pane settings: SheetJS does not expose them
/// on the worksheet object.
function part(wb, path) {
  const file = wb.files && wb.files[path];
  if (!file || file.content === undefined || file.content === null) return null;
  if (typeof file.content === "string") return file.content;
  try {
    return new TextDecoder("utf-8").decode(file.content);
  } catch {
    return null;
  }
}

function attr(tag, name) {
  const match = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return match ? match[1] : null;
}

/// Sheet name -> worksheet part. Read from workbook.xml + its rels so a workbook
/// whose tab order differs from its file order still maps correctly.
function sheetPaths(wb) {
  const map = new Map();
  const names = wb.SheetNames || [];
  const bookXml = part(wb, "xl/workbook.xml");
  const relsXml = part(wb, "xl/_rels/workbook.xml.rels");
  if (!bookXml || !relsXml) return map;
  const targets = new Map();
  for (const tag of relsXml.match(/<Relationship\b[^>]*>/g) || []) {
    const id = attr(tag, "Id");
    const target = attr(tag, "Target");
    if (!id || !target) continue;
    targets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  }
  const tags = bookXml.match(/<sheet\b[^>]*>/g) || [];
  tags.forEach((tag, index) => {
    const rid = attr(tag, "r:id");
    const path = rid ? targets.get(rid) : null;
    if (path && names[index]) map.set(names[index], path);
  });
  return map;
}

/// `<pane xSplit="1" ySplit="1" topLeftCell="B2" state="frozen"/>` is the whole
/// story; split counts are what we need, topLeftCell is the fallback when a
/// writer omits them.
function readFreeze(wb, path) {
  const xml = path ? part(wb, path) : null;
  if (!xml) return null;
  const pane = (xml.match(/<pane\b[^>]*>/) || [null])[0];
  if (!pane) return null;
  const state = attr(pane, "state");
  if (state && state !== "frozen" && state !== "frozenSplit") return null;
  let rows = Math.floor(Number(attr(pane, "ySplit")) || 0);
  let cols = Math.floor(Number(attr(pane, "xSplit")) || 0);
  const topLeft = attr(pane, "topLeftCell");
  if ((!rows || !cols) && topLeft) {
    try {
      const cell = XLSX.utils.decode_cell(topLeft);
      if (!rows) rows = Math.max(0, cell.r);
      if (!cols) cols = Math.max(0, cell.c);
    } catch {
      /* malformed reference: fall through with whatever splits we have */
    }
  }
  return rows || cols ? { rows, cols } : null;
}

export function renderWorkbook(bytes, host, chrome = {}) {
  const workbook = XLSX.read(bytes, {
    type: "array",
    cellDates: true,
    cellStyles: true,
    bookFiles: true,
  });
  if (!workbook.SheetNames.length) throw new Error("工作簿里没有工作表");

  const paths = sheetPaths(workbook);
  const freezes = new Map();
  for (const name of workbook.SheetNames) {
    freezes.set(name, readFreeze(workbook, paths.get(name)));
  }
  // The zip container was only needed for the pane lookups above. Dropping the
  // reference lets the inflated parts be collected, instead of staying resident
  // for as long as the tab is open.
  workbook.files = null;
  const tabbar = chrome.tabbar || null;
  const statusbar = chrome.statusbar || null;

  const wrap = document.createElement("div");
  wrap.className = "grid";
  const scroller = document.createElement("div");
  scroller.className = "grid-scroll";
  scroller.tabIndex = 0;
  const spacer = document.createElement("div");
  spacer.className = "grid-spacer";
  const canvas = document.createElement("canvas");
  canvas.className = "grid-canvas";
  scroller.append(spacer);
  wrap.append(scroller, canvas);
  host.replaceChildren(wrap);

  const ctx = canvas.getContext("2d");
  let colors = readColors();
  const state = {
    name: "",
    layout: null,
    m: null,
    scale: 1,
    scroll: { x: 0, y: 0 },
    selection: { anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } },
    dragging: false,
  };

  let raf = 0;
  const schedule = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      draw();
    });
  };

  const dpr = () => Math.min(window.devicePixelRatio || 1, 2);

  function resize() {
    const ratio = dpr();
    // Size to the scroller's client box, not the wrapper: the strip the native
    // scrollbars occupy must stay uncovered or the canvas paints over them.
    const w = Math.max(1, Math.floor(scroller.clientWidth));
    const h = Math.max(1, Math.floor(scroller.clientHeight));
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    schedule();
  }

  function relayout() {
    if (!state.layout) return;
    state.m = metrics(state.layout, state.scale);
    const size = contentSize(state.m);
    spacer.style.width = `${Math.round(size.width)}px`;
    spacer.style.height = `${Math.round(size.height)}px`;
    schedule();
  }

  function localPoint(event) {
    const box = scroller.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  function applyHit(hit, extend) {
    const layout = state.layout;
    if (!layout) return false;
    const lastRow = layout.rows - 1;
    const lastCol = layout.cols - 1;
    let target = null;
    if (hit.kind === "cell") target = { row: hit.row, col: hit.col };
    else if (hit.kind === "column") target = { row: lastRow, col: hit.col, anchorRow: 0 };
    else if (hit.kind === "row") target = { row: hit.row, col: lastCol, anchorCol: 0 };
    else if (hit.kind === "corner") {
      state.selection = { anchor: { row: 0, col: 0 }, focus: { row: lastRow, col: lastCol } };
      return true;
    }
    if (!target) return false;
    const focus = { row: target.row, col: target.col };
    if (extend) state.selection.focus = focus;
    else {
      const anchor = {
        row: target.anchorRow !== undefined ? target.anchorRow : target.row,
        col: target.anchorCol !== undefined ? target.anchorCol : target.col,
      };
      state.selection = { anchor, focus };
    }
    return true;
  }

  function draw() {
    const layout = state.layout;
    const m = state.m;
    if (!layout || !m) return;
    const ratio = dpr();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const vw = canvas.width / ratio;
    const vh = canvas.height / ratio;
    ctx.fillStyle = colors.paper;
    ctx.fillRect(0, 0, vw, vh);
    if (layout.rows === 0 || layout.cols === 0) {
      ctx.fillStyle = colors.ink3;
      ctx.font = `13px ${FONT_STACK}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("这个工作表是空的", m.headerW + 12, m.headerH + 16);
      paintHeaders(vw, vh);
      return;
    }

    const scroll = state.scroll;
    const rows = visibleRows(m, layout, scroll, vh);
    const cols = visibleCols(m, layout, scroll, vw);
    const fc = layout.freezeCols;
    const fr = layout.freezeRows;

    const bodyClip = {
      x: m.headerW + m.frozenW,
      y: m.headerH + m.frozenH,
      w: vw - m.headerW - m.frozenW,
      h: vh - m.headerH - m.frozenH,
    };
    const headRowClip = {
      x: m.headerW + m.frozenW,
      y: m.headerH,
      w: vw - m.headerW - m.frozenW,
      h: m.frozenH,
    };
    const headColClip = {
      x: m.headerW,
      y: m.headerH + m.frozenH,
      w: m.frozenW,
      h: vh - m.headerH - m.frozenH,
    };
    const cornerClip = { x: m.headerW, y: m.headerH, w: m.frozenW, h: m.frozenH };

    const body = { r0: Math.max(rows.first, fr), r1: rows.last, c0: Math.max(cols.first, fc), c1: cols.last };
    const frozenRows = { r0: 0, r1: fr - 1, c0: Math.max(cols.first, fc), c1: cols.last };
    const frozenCols = { r0: Math.max(rows.first, fr), r1: rows.last, c0: 0, c1: fc - 1 };
    const frozenCorner = { r0: 0, r1: fr - 1, c0: 0, c1: fc - 1 };

    paintCells(body, bodyClip);
    paintCells(frozenRows, headRowClip);
    paintCells(frozenCols, headColClip);
    paintCells(frozenCorner, cornerClip);

    paintGridLines(bodyClip, Math.max(cols.first, fc), Math.max(rows.first, fr));
    paintGridLines(headRowClip, Math.max(cols.first, fc), 0);
    paintGridLines(headColClip, 0, Math.max(rows.first, fr));
    paintGridLines(cornerClip, 0, 0);

    paintSelection(vw, vh);
    paintHeaders(vw, vh);
  }

  function paintCells(area, clip) {
    const layout = state.layout;
    const m = state.m;
    if (area.r1 < area.r0 || area.c1 < area.c0) return;
    if (clip.w <= 0 || clip.h <= 0) return;
    const scroll = state.scroll;
    ctx.save();
    ctx.beginPath();
    ctx.rect(clip.x, clip.y, clip.w, clip.h);
    ctx.clip();
    const fontSize = Math.max(9, Math.round(12 * m.scale));
    ctx.font = `${fontSize}px ${FONT_STACK}`;
    ctx.textBaseline = "middle";
    const pad = Math.max(3, Math.round(6 * m.scale));
    for (let r = area.r0; r <= area.r1; r += 1) {
      for (let c = area.c0; c <= area.c1; c += 1) {
        if (layout.covered.has(`${r}:${c}`)) continue;
        const text = cellText(layout, r, c);
        if (!text) continue;
        const origin = cellOrigin(m, layout, r, c, scroll);
        const size = cellSize(m, layout, r, c);
        if (origin.x + size.w < clip.x || origin.x > clip.x + clip.w) continue;
        if (origin.y + size.h < clip.y || origin.y > clip.y + clip.h) continue;
        const numeric = isNumeric(layout, r, c);
        ctx.save();
        ctx.beginPath();
        ctx.rect(origin.x + 1, origin.y, Math.max(1, size.w - 2), size.h);
        ctx.clip();
        ctx.fillStyle = colors.ink;
        ctx.textAlign = numeric ? "right" : "left";
        const baseline = Math.round(origin.y + size.h / 2) + 1;
        ctx.fillText(text, numeric ? origin.x + size.w - pad : origin.x + pad, baseline);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  /// Grid lines continue past the used range to the edge of the clip, so the
  /// sheet reads as a sheet instead of a floating island of cells. Past the last
  /// column they keep the last column's pitch.
  function paintGridLines(clip, startCol, startRow) {
    const layout = state.layout;
    const m = state.m;
    if (clip.w <= 0 || clip.h <= 0) return;
    const scroll = state.scroll;
    ctx.save();
    ctx.beginPath();
    ctx.rect(clip.x, clip.y, clip.w, clip.h);
    ctx.clip();
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const right = clip.x + clip.w;
    const bottom = clip.y + clip.h;
    const tailWidth = layout.cols > 0 ? m.widths[layout.cols - 1] : Math.round(88 * m.scale);

    let x = cellOrigin(m, layout, 0, startCol, scroll).x;
    let c = startCol;
    let guard = 0;
    while (x <= right && guard < 4000) {
      const px = Math.round(x) + 0.5;
      if (px >= clip.x) {
        ctx.moveTo(px, clip.y);
        ctx.lineTo(px, bottom);
      }
      x += c < layout.cols ? m.widths[c] : tailWidth;
      c += 1;
      guard += 1;
    }

    let y = cellOrigin(m, layout, startRow, 0, scroll).y;
    let guardY = 0;
    while (y <= bottom && guardY < 2000) {
      const py = Math.round(y) + 0.5;
      if (py >= clip.y) {
        ctx.moveTo(clip.x, py);
        ctx.lineTo(right, py);
      }
      y += m.rowH;
      guardY += 1;
    }
    ctx.stroke();
    ctx.restore();
  }

  function paintSelection(vw, vh) {
    const layout = state.layout;
    const m = state.m;
    const bounds = selectionBounds(state.selection);
    const topLeft = cellOrigin(m, layout, bounds.r0, bounds.c0, state.scroll);
    const bottomRight = cellOrigin(m, layout, bounds.r1, bounds.c1, state.scroll);
    const size = cellSize(m, layout, bounds.r1, bounds.c1);
    let x = topLeft.x;
    let y = topLeft.y;
    let w = bottomRight.x + size.w - x;
    let h = bottomRight.y + size.h - y;
    const left = Math.max(x, m.headerW);
    const top = Math.max(y, m.headerH);
    const right = Math.min(x + w, vw);
    const bottom = Math.min(y + h, vh);
    w = right - left;
    h = bottom - top;
    if (w <= 0 || h <= 0) return;
    // Alpha on a resolved accent colour, so the wash follows the host palette
    // instead of staying the one brown this plugin shipped with.
    ctx.save();
    ctx.globalAlpha = 0.13;
    ctx.fillStyle = colors.accent;
    ctx.fillRect(left, top, w, h);
    ctx.restore();
    const focus = state.selection.focus;
    const focusOrigin = cellOrigin(m, layout, focus.row, focus.col, state.scroll);
    const focusSize = cellSize(m, layout, focus.row, focus.col);
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(
      Math.round(focusOrigin.x) + 1,
      Math.round(focusOrigin.y) + 1,
      Math.max(1, Math.round(focusSize.w) - 2),
      Math.max(1, Math.round(focusSize.h) - 2),
    );
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, top + 0.5, Math.max(1, w - 1), Math.max(1, h - 1));
    ctx.restore();
  }

  function paintHeaders(vw, vh) {
    const layout = state.layout;
    const m = state.m;
    const scroll = state.scroll;
    ctx.fillStyle = colors.headFill;
    ctx.fillRect(0, 0, vw, m.headerH);
    ctx.fillRect(0, 0, m.headerW, vh);

    const bounds = selectionBounds(state.selection);
    const fontSize = Math.max(9, Math.round(11 * m.scale));
    ctx.font = `${fontSize}px ${FONT_STACK}`;
    ctx.textBaseline = "middle";

    const cols = visibleCols(m, layout, scroll, vw);
    const drawColumnLabel = (c) => {
      const origin = cellOrigin(m, layout, 0, c, scroll);
      const width = m.widths[c];
      if (origin.x + width < m.headerW || origin.x > vw) return;
      const active = c >= bounds.c0 && c <= bounds.c1;
      if (active) {
        ctx.fillStyle = colors.headActive;
        ctx.fillRect(origin.x, 0, width, m.headerH);
      }
      ctx.fillStyle = active ? colors.accent : colors.ink2;
      ctx.textAlign = "center";
      ctx.fillText(columnLabel(layout.originCol + c), origin.x + width / 2, m.headerH / 2 + 1);
    };
    const drawRowLabel = (r) => {
      const origin = cellOrigin(m, layout, r, 0, scroll);
      const active = r >= bounds.r0 && r <= bounds.r1;
      if (active) {
        ctx.fillStyle = colors.headActive;
        ctx.fillRect(0, origin.y, m.headerW, m.rowH);
      }
      ctx.fillStyle = active ? colors.accent : colors.ink3;
      ctx.textAlign = "center";
      ctx.fillText(String(layout.originRow + r + 1), m.headerW / 2, origin.y + m.rowH / 2 + 1);
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(m.headerW, 0, vw - m.headerW, m.headerH);
    ctx.clip();
    for (let c = Math.max(layout.freezeCols, cols.first); c <= cols.last; c += 1) drawColumnLabel(c);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, m.headerW + m.frozenW, m.headerH);
    ctx.clip();
    for (let c = 0; c < layout.freezeCols; c += 1) drawColumnLabel(c);
    ctx.restore();

    const rows = visibleRows(m, layout, scroll, vh);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, m.headerH, m.headerW, vh - m.headerH);
    ctx.clip();
    for (let r = Math.max(layout.freezeRows, rows.first); r <= rows.last; r += 1) drawRowLabel(r);
    for (let r = 0; r < layout.freezeRows; r += 1) drawRowLabel(r);
    ctx.restore();

    ctx.strokeStyle = colors.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, m.headerH + 0.5);
    ctx.lineTo(vw, m.headerH + 0.5);
    ctx.moveTo(m.headerW + 0.5, 0);
    ctx.lineTo(m.headerW + 0.5, vh);
    ctx.stroke();

    if (m.frozenW > 0 || m.frozenH > 0) {
      ctx.strokeStyle = colors.ink3;
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (m.frozenW > 0) {
        const x = m.headerW + m.frozenW + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, vh);
      }
      if (m.frozenH > 0) {
        const y = m.headerH + m.frozenH + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(vw, y);
      }
      ctx.stroke();
    }
  }

  function updateStatus() {
    if (!statusbar) return;
    const layout = state.layout;
    if (!layout) return;
    const focus = state.selection.focus;
    const label = addressLabel(layout, focus.row, focus.col);
    const text = cellText(layout, focus.row, focus.col);
    statusbar.querySelector("[data-role=address]").textContent = label;
    statusbar.querySelector("[data-role=value]").textContent = text;
    statusbar.querySelector("[data-role=count]").textContent =
      `${layout.rows} 行 × ${layout.cols} 列`;
    statusbar.querySelector("[data-role=zoom]").textContent = `${Math.round(state.scale * 100)}%`;
  }

  function selectSheet(name) {
    state.name = name;
    state.layout = makeLayout(workbook.Sheets[name], freezes.get(name) || null);
    state.scroll = { x: 0, y: 0 };
    state.selection = { anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } };
    scroller.scrollLeft = 0;
    scroller.scrollTop = 0;
    relayout();
    updateStatus();
    if (tabbar) {
      for (const button of tabbar.querySelectorAll("button")) {
        button.setAttribute("aria-selected", String(button.dataset.sheet === name));
      }
    }
  }

  function setScale(next) {
    const layout = state.layout;
    if (!layout) return;
    const target = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
    if (Math.abs(target - state.scale) < 0.001) return;
    // Scale the scroll offset by the same factor so the place the user was
    // looking at stays put instead of jumping back to A1.
    const ratio = target / state.scale;
    state.scale = target;
    relayout();
    scroller.scrollLeft = Math.round(state.scroll.x * ratio);
    scroller.scrollTop = Math.round(state.scroll.y * ratio);
    state.scroll = { x: scroller.scrollLeft, y: scroller.scrollTop };
    updateStatus();
    schedule();
  }

  if (tabbar) {
    tabbar.hidden = false;
    tabbar.replaceChildren();
    for (const name of workbook.SheetNames) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.sheet = name;
      button.setAttribute("role", "tab");
      button.textContent = name;
      button.addEventListener("click", () => selectSheet(name));
      tabbar.append(button);
    }
  }

  if (statusbar) {
    statusbar.hidden = false;
    statusbar.replaceChildren();
    const address = document.createElement("span");
    address.className = "cell-address";
    address.dataset.role = "address";
    address.textContent = "A1";
    const value = document.createElement("span");
    value.className = "cell-value";
    value.dataset.role = "value";
    const count = document.createElement("span");
    count.className = "cell-count";
    count.dataset.role = "count";
    const zoom = document.createElement("div");
    zoom.className = "zoom";
    const out = document.createElement("button");
    out.type = "button";
    out.textContent = "−";
    out.title = "缩小";
    const label = document.createElement("span");
    label.dataset.role = "zoom";
    label.textContent = "100%";
    const back = document.createElement("button");
    back.type = "button";
    back.textContent = "100%";
    back.title = "恢复默认缩放";
    const plus = document.createElement("button");
    plus.type = "button";
    plus.textContent = "+";
    plus.title = "放大";
    out.addEventListener("click", () => setScale(state.scale - 0.1));
    plus.addEventListener("click", () => setScale(state.scale + 0.1));
    back.addEventListener("click", () => setScale(1));
    zoom.append(out, label, back, plus);
    statusbar.append(address, value, count, zoom);
  }

  /// Brings a cell fully into the scrollable area. Frozen rows and columns are
  /// always on screen, so only the scrollable band is adjusted — moving the
  /// sheet under a frozen pane would be the one thing it must never do.
  function ensureVisible(row, col) {
    const m = state.m;
    const layout = state.layout;
    if (!m || !layout) return;
    // Offset at scroll 0, then solve for the scroll that lands the cell inside.
    const origin = cellOrigin(m, layout, row, col, { x: 0, y: 0 });
    const size = cellSize(m, layout, row, col);
    const viewW = scroller.clientWidth;
    const viewH = scroller.clientHeight;
    let x = state.scroll.x;
    let y = state.scroll.y;
    if (col >= layout.freezeCols) {
      const left = m.headerW + m.frozenW;
      if (origin.x + size.w > x + viewW) x = origin.x + size.w - viewW;
      if (origin.x < x + left) x = origin.x - left;
    }
    if (row >= layout.freezeRows) {
      const top = m.headerH + m.frozenH;
      if (origin.y + size.h > y + viewH) y = origin.y + size.h - viewH;
      if (origin.y < y + top) y = origin.y - top;
    }
    scroller.scrollLeft = Math.max(0, Math.round(x));
    scroller.scrollTop = Math.max(0, Math.round(y));
    // Read back rather than trusting the request: the browser clamps at the end
    // of the content, and the next paint has to use the offset that stuck.
    state.scroll = { x: scroller.scrollLeft, y: scroller.scrollTop };
  }

  function moveTo(row, col, extend) {
    const layout = state.layout;
    if (!layout) return;
    const focus = {
      row: Math.min(layout.rows - 1, Math.max(0, row)),
      col: Math.min(layout.cols - 1, Math.max(0, col)),
    };
    // Shift grows the selection from the anchor; a bare arrow starts a new one.
    if (extend) state.selection.focus = focus;
    else state.selection = { anchor: focus, focus };
    ensureVisible(focus.row, focus.col);
    updateStatus();
    schedule();
  }

  let flashTimer = 0;
  function flash(message) {
    if (!statusbar) return;
    const value = statusbar.querySelector("[data-role=value]");
    if (!value) return;
    value.textContent = message;
    window.clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => updateStatus(), 1600);
  }

  /// Prefers the async clipboard, falls back to the copy command. A frame
  /// sandboxed without `allow-same-origin` has an opaque origin, where
  /// `navigator.clipboard` is frequently denied; `execCommand` still works from
  /// a key press, which is the only way this is reached.
  async function writeClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return;
      }
    } catch {
      /* denied: use the selection path below */
    }
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } finally {
      area.remove();
    }
    if (!copied) throw new Error("剪贴板不可用");
  }

  async function copySelection() {
    const layout = state.layout;
    if (!layout) return;
    const area = selectionBounds(state.selection);
    const rows = area.r1 - area.r0 + 1;
    const cols = area.c1 - area.c0 + 1;
    try {
      await writeClipboard(rangeText(layout, area));
      flash(`已复制 ${rows}×${cols}`);
    } catch {
      flash("复制失败：剪贴板不可用");
    }
  }

  /// Keyboard navigation. The canvas has no text to click on, so without this
  /// the grid is mouse-only and nothing can be selected by keyboard at all.
  scroller.addEventListener("keydown", (event) => {
    const layout = state.layout;
    const m = state.m;
    if (!layout || !m || event.altKey) return;
    const focus = state.selection.focus;
    const jump = event.ctrlKey || event.metaKey;
    const extend = event.shiftKey;
    const page = Math.max(1, Math.floor((scroller.clientHeight - m.headerH - m.frozenH) / m.rowH));

    switch (event.key) {
      case "ArrowUp":
      case "ArrowDown":
      case "ArrowLeft":
      case "ArrowRight": {
        const dRow = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
        const dCol = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
        const target = jump
          ? blockEdge(layout, focus.row, focus.col, dRow, dCol)
          : { row: focus.row + dRow, col: focus.col + dCol };
        moveTo(target.row, target.col, extend);
        break;
      }
      case "PageUp":
        moveTo(focus.row - page, focus.col, extend);
        break;
      case "PageDown":
        moveTo(focus.row + page, focus.col, extend);
        break;
      case "Home":
        if (jump) moveTo(0, 0, extend);
        else moveTo(focus.row, 0, extend);
        break;
      case "End":
        if (jump) moveTo(layout.rows - 1, layout.cols - 1, extend);
        else moveTo(focus.row, layout.cols - 1, extend);
        break;
      case "a":
      case "A":
        if (!jump) return;
        state.selection = {
          anchor: { row: 0, col: 0 },
          focus: { row: layout.rows - 1, col: layout.cols - 1 },
        };
        updateStatus();
        schedule();
        break;
      case "c":
      case "C":
        if (!jump) return;
        void copySelection();
        break;
      default:
        return;
    }
    event.preventDefault();
  });

  scroller.addEventListener("scroll", () => {
    state.scroll = { x: scroller.scrollLeft, y: scroller.scrollTop };
    schedule();
  });

  let dragOrigin = null;
  const dragPoint = (event) => {
    const point = localPoint(event);
    const layout = state.layout;
    if (!layout) return null;
    return hitTest(state.m, layout, point.x, point.y, state.scroll);
  };

  scroller.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    const hit = dragPoint(event);
    if (!hit) return;
    const applied = applyHit(hit, event.shiftKey);
    if (!applied) {
      dragOrigin = null;
      return;
    }
    event.preventDefault();
    // preventDefault also suppresses the implicit focus, and without focus the
    // keydown handler never sees an arrow key.
    scroller.focus({ preventScroll: true });
    dragOrigin = hit.kind === "cell" ? { row: hit.row, col: hit.col } : null;
    updateStatus();
    schedule();
  });

  window.addEventListener("mousemove", (event) => {
    if (!dragOrigin) return;
    const hit = dragPoint(event);
    if (!hit || hit.kind !== "cell") return;
    state.selection.focus = { row: hit.row, col: hit.col };
    updateStatus();
    schedule();
  });

  window.addEventListener("mouseup", () => {
    dragOrigin = null;
  });

  scroller.addEventListener(
    "wheel",
    (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const step = event.deltaY > 0 ? -0.1 : 0.1;
      setScale(state.scale + step);
    },
    { passive: false },
  );

  const stopTheme = onTheme(() => {
    colors = readColors();
    schedule();
  });

  const observer = new ResizeObserver(resize);
  observer.observe(wrap);
  resize();
  selectSheet(workbook.SheetNames[0]);

  host.dataset.sheetMode = "on";
  return {
    destroy() {
      stopTheme();
      window.clearTimeout(flashTimer);
      observer.disconnect();
      if (raf) cancelAnimationFrame(raf);
      scroller.replaceChildren();
    },
  };
}
