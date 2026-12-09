import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import {
  addressLabel,
  blockEdge,
  cellOrigin,
  cellSize,
  cellText,
  clampScroll,
  colAt,
  columnLabel,
  contentSize,
  hitTest,
  isNumeric,
  makeLayout,
  mergeIndex,
  metrics,
  rangeText,
  rowAt,
  selectionBounds,
  visibleCols,
  visibleRows,
} from "../src/grid_model.js";

const VIEW_W = 400;
const VIEW_H = 300;

function sheetFrom(rows) {
  return XLSX.utils.aoa_to_sheet(rows);
}

function frozenLayout(rows = 5, cols = 4) {
  const data = [];
  for (let r = 0; r < rows; r += 1) {
    const row = [];
    for (let c = 0; c < cols; c += 1) row.push(`${r},${c}`);
    data.push(row);
  }
  return makeLayout(sheetFrom(data), { rows: 1, cols: 1 });
}

test("columnLabel walks past Z", () => {
  assert.equal(columnLabel(0), "A");
  assert.equal(columnLabel(25), "Z");
  assert.equal(columnLabel(26), "AA");
  assert.equal(columnLabel(51), "AZ");
  assert.equal(columnLabel(52), "BA");
  assert.equal(columnLabel(701), "ZZ");
  assert.equal(columnLabel(702), "AAA");
});

test("metrics builds running offsets and fixed pane sizes", () => {
  const layout = frozenLayout();
  const m = metrics(layout, 1);
  assert.equal(m.widths.length, 4);
  assert.equal(m.xs[0], 0);
  assert.equal(m.xs[1], m.widths[0]);
  assert.equal(m.xs[4], m.totalW);
  assert.equal(m.frozenW, m.widths[0]);
  assert.equal(m.frozenH, m.rowH);
  assert.equal(m.headerW, 48);
  assert.equal(m.headerH, 24);
});

test("zoom scales widths, row height and header together", () => {
  const layout = frozenLayout();
  const half = metrics(layout, 0.5);
  const full = metrics(layout, 1);
  assert.equal(half.rowH, Math.round(full.rowH * 0.5));
  assert.equal(half.headerW, 24);
  assert.ok(Math.abs(half.totalW - full.totalW / 2) < 4);
});

test("zoom is clamped to the supported range", () => {
  const layout = frozenLayout();
  assert.equal(metrics(layout, 99).scale, 2);
  assert.equal(metrics(layout, 0.01).scale, 0.5);
});

test("frozen rows and columns stay put while the rest scrolls", () => {
  const layout = frozenLayout();
  const m = metrics(layout, 1);
  const still = cellOrigin(m, layout, 0, 0, { x: 0, y: 0 });
  const scrolled = cellOrigin(m, layout, 0, 0, { x: 120, y: 80 });
  assert.deepEqual(still, scrolled);

  const a = cellOrigin(m, layout, 3, 3, { x: 0, y: 0 });
  const b = cellOrigin(m, layout, 3, 3, { x: 120, y: 80 });
  assert.equal(b.x, a.x - 120);
  assert.equal(b.y, a.y - 80);
});

test("cellOrigin is undone by hitTest for every cell", () => {
  const layout = frozenLayout();
  const m = metrics(layout, 1);
  const fixedX = m.headerW + m.frozenW;
  const fixedY = m.headerH + m.frozenH;
  for (const scroll of [
    { x: 0, y: 0 },
    { x: 40, y: 20 },
    { x: 90, y: 44 },
  ]) {
    for (let r = 0; r < layout.rows; r += 1) {
      for (let c = 0; c < layout.cols; c += 1) {
        const origin = cellOrigin(m, layout, r, c, scroll);
        // A cell that has slid under a frozen pane is only partly drawn, so its
        // centre no longer identifies it; skip those rather than assert nonsense.
        if (c >= layout.freezeCols && origin.x < fixedX) continue;
        if (r >= layout.freezeRows && origin.y < fixedY) continue;
        if (origin.x < m.headerW || origin.y < m.headerH) continue;
        const size = cellSize(m, layout, r, c);
        const hit = hitTest(m, layout, origin.x + size.w / 2, origin.y + size.h / 2, scroll);
        assert.equal(hit.kind, "cell", `cell ${r}:${c} at scroll ${scroll.x},${scroll.y}`);
        assert.equal(hit.row, r);
        assert.equal(hit.col, c);
      }
    }
  }
});

test("hitTest separates headers, corner and empty space", () => {
  const layout = frozenLayout();
  const m = metrics(layout, 1);
  const scroll = { x: 0, y: 0 };
  assert.equal(hitTest(m, layout, 10, 10, scroll).kind, "corner");
  assert.equal(hitTest(m, layout, 200, 10, scroll).kind, "column");
  assert.equal(hitTest(m, layout, 10, 100, scroll).kind, "row");
  assert.equal(hitTest(m, layout, 10, 100, scroll).row, rowAt(m, layout, 100, scroll));
  const past = hitTest(m, layout, m.headerW + m.totalW + 40, 100, scroll);
  assert.equal(past.kind, "outside");
});

test("scrolling to the end lands the last cell on the viewport edge", () => {
  const rows = [];
  for (let r = 0; r < 100; r += 1) {
    rows.push(new Array(10).fill(r));
  }
  const layout = makeLayout(sheetFrom(rows), null);
  const m = metrics(layout, 1);
  const size = contentSize(m);
  const scroll = clampScroll(m, layout, { x: 1e6, y: 1e6 }, VIEW_W, VIEW_H);
  assert.equal(scroll.x, size.width - VIEW_W);
  assert.equal(scroll.y, size.height - VIEW_H);

  const last = cellOrigin(m, layout, layout.rows - 1, layout.cols - 1, scroll);
  assert.equal(Math.round(last.x) + m.widths[layout.cols - 1], VIEW_W - (m.headerW + m.totalW - size.width));
  assert.equal(Math.round(last.y) + m.rowH, VIEW_H);
  assert.equal(hitTest(m, layout, VIEW_W - 2, VIEW_H - 2, scroll).col, layout.cols - 1);
});

test("clampScroll never returns a negative offset", () => {
  const layout = frozenLayout();
  const m = metrics(layout, 1);
  const scroll = clampScroll(m, layout, { x: -40, y: -40 }, VIEW_W, VIEW_H);
  assert.deepEqual(scroll, { x: 0, y: 0 });
});

test("visible windows cover the cells under the viewport", () => {
  const layout = frozenLayout(40, 6);
  const m = metrics(layout, 1);
  const atTop = visibleRows(m, layout, { x: 0, y: 0 }, VIEW_H);
  assert.equal(atTop.first, 1);
  const scrolled = visibleRows(m, layout, { x: 0, y: 100 }, VIEW_H);
  assert.ok(scrolled.first > 1);
  assert.ok(scrolled.last >= scrolled.first);

  const cols = visibleCols(m, layout, { x: 0, y: 0 }, VIEW_W);
  assert.equal(cols.first, 1);
  assert.ok(cols.last >= cols.first);
});

test("colAt and rowAt agree with the cell origin", () => {
  const layout = frozenLayout();
  const m = metrics(layout, 1);
  const scroll = { x: 30, y: 12 };
  const fixedX = m.headerW + m.frozenW;
  const fixedY = m.headerH + m.frozenH;
  for (let c = 0; c < layout.cols; c += 1) {
    const origin = cellOrigin(m, layout, 0, c, scroll);
    if (c >= layout.freezeCols && origin.x + 2 < fixedX) continue;
    assert.equal(colAt(m, layout, origin.x + 2, scroll), c);
  }
  for (let r = 0; r < layout.rows; r += 1) {
    const origin = cellOrigin(m, layout, r, 0, scroll);
    if (r >= layout.freezeRows && origin.y + 2 < fixedY) continue;
    assert.equal(rowAt(m, layout, origin.y + 2, scroll), r);
  }
});

test("merged cells report their span and hide the covered cells", () => {
  const sheet = sheetFrom([
    ["banner", "", ""],
    ["a", "b", "c"],
  ]);
  sheet["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }];
  const layout = makeLayout(sheet, null);
  const m = metrics(layout, 1);
  assert.equal(layout.spans.get("0:0").cs, 3);
  assert.ok(layout.covered.has("0:1"));
  assert.ok(layout.covered.has("0:2"));
  assert.ok(!layout.covered.has("1:1"));
  assert.equal(cellSize(m, layout, 0, 0).w, m.widths[0] + m.widths[1] + m.widths[2]);
  assert.equal(cellSize(m, layout, 1, 1).w, m.widths[1]);
});

test("merges before the data window are ignored", () => {
  const sheet = sheetFrom([["x"]]);
  sheet["!ref"] = "C3:C3";
  sheet["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
  const layout = makeLayout(sheet, null);
  assert.equal(layout.spans.size, 0);
  assert.equal(layout.originRow, 2);
  assert.equal(layout.originCol, 2);
});

test("freeze is counted relative to where the data starts", () => {
  const sheet = sheetFrom([["a"]]);
  sheet["!ref"] = "C3:C3";
  const layout = makeLayout(sheet, { rows: 2, cols: 2 });
  assert.equal(layout.originRow, 2);
  assert.equal(layout.originCol, 2);
  assert.equal(layout.freezeRows, 0);
  assert.equal(layout.freezeCols, 0);
});

test("freeze keeps the part that still covers the data window", () => {
  const sheet = sheetFrom([["a"]]);
  sheet["!ref"] = "B2:D4";
  const layout = makeLayout(sheet, { rows: 3, cols: 3 });
  assert.equal(layout.originRow, 1);
  assert.equal(layout.originCol, 1);
  assert.equal(layout.freezeRows, 2);
  assert.equal(layout.freezeCols, 2);
});

test("cell text and alignment come from the cell type", () => {
  const layout = makeLayout(sheetFrom([["华北", 420], ["备注", 1.5]]), null);
  assert.equal(cellText(layout, 0, 0), "华北");
  assert.equal(cellText(layout, 0, 1), "420");
  assert.equal(cellText(layout, 9, 9), "");
  assert.equal(isNumeric(layout, 0, 1), true);
  assert.equal(isNumeric(layout, 0, 0), false);
});

test("address uses absolute coordinates even with an offset origin", () => {
  const sheet = sheetFrom([["only"]]);
  sheet["!ref"] = "C3:C3";
  const layout = makeLayout(sheet, null);
  assert.equal(addressLabel(layout, 0, 0), "C3");
  assert.equal(addressLabel(layout, 1, 2), "E4");
});

test("selection bounds normalise any drag direction", () => {
  const bounds = selectionBounds({ anchor: { row: 5, col: 4 }, focus: { row: 2, col: 7 } });
  assert.deepEqual(bounds, { r0: 2, r1: 5, c0: 4, c1: 7 });
});

test("mergeIndex exports a usable index", () => {
  const layout = makeLayout(sheetFrom([["a"]]), null);
  const index = mergeIndex(layout.sheet, layout);
  assert.equal(index.spans.size, 0);
  assert.equal(index.covered.size, 0);
});

test("a copied range is tab-separated rows", () => {
  const layout = makeLayout(
    sheetFrom([
      ["name", "qty"],
      ["a", 2],
      ["b", 3],
    ]),
    null,
  );
  assert.equal(rangeText(layout, { r0: 0, r1: 1, c0: 0, c1: 1 }), "name\tqty\na\t2");
});

test("a field with a tab, a newline or a quote is quoted the way Excel does", () => {
  const layout = makeLayout(sheetFrom([['say "hi"', "a\tb", "x\ny"]]), null);
  assert.equal(
    rangeText(layout, { r0: 0, r1: 0, c0: 0, c1: 2 }),
    '"say ""hi"""\t"a\tb"\t"x\ny"',
  );
});

test("Ctrl+Arrow inside a filled block lands on its last cell", () => {
  const layout = makeLayout(sheetFrom([["a", "b", "c", "", "e"]]), null);
  assert.deepEqual(blockEdge(layout, 0, 0, 0, 1), { row: 0, col: 2 });
  // Backwards from the same block: its first cell, not the empty one before it.
  assert.deepEqual(blockEdge(layout, 0, 2, 0, -1), { row: 0, col: 0 });
});

test("Ctrl+Arrow from an empty cell lands on the next filled one", () => {
  const layout = makeLayout(sheetFrom([["a", "", "", "d"]]), null);
  assert.deepEqual(blockEdge(layout, 0, 1, 0, 1), { row: 0, col: 3 });
});

test("Ctrl+Arrow stops at the edge of the used range", () => {
  const layout = makeLayout(sheetFrom([["a"]]), null);
  assert.deepEqual(blockEdge(layout, 0, 0, 1, 0), { row: 0, col: 0 });
});
