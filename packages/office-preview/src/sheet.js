import * as XLSX from "xlsx";

/// Rows rendered per sheet. Anything past this is reported, not silently dropped.
const MAX_ROWS = 2000;

function tableFor(sheet) {
  const range = XLSX.utils.decode_range(sheet["!ref"] || "A1");
  const rows = range.e.r - range.s.r + 1;
  const clipped = Object.assign({}, sheet);
  let truncated = 0;
  if (rows > MAX_ROWS) {
    truncated = rows - MAX_ROWS;
    clipped["!ref"] = XLSX.utils.encode_range({
      s: range.s,
      e: { r: range.s.r + MAX_ROWS - 1, c: range.e.c },
    });
  }
  const html = XLSX.utils.sheet_to_html(clipped);
  const parsed = new DOMParser().parseFromString(html, "text/html");
  return { table: parsed.querySelector("table"), truncated };
}

function showSheet(name, sheet, panel, statusBox) {
  panel.replaceChildren();
  const { table, truncated } = tableFor(sheet);
  if (!table) {
    panel.textContent = "这个工作表是空的";
    return;
  }
  panel.append(table);
  statusBox.textContent = truncated
    ? `「${name}」共 ${truncated + MAX_ROWS} 行，仅显示前 ${MAX_ROWS} 行`
    : "";
}

/// Renders every worksheet behind a tab bar. Cells keep the values SheetJS reads
/// from the file; formulas show their cached result, not the formula text.
export function renderWorkbook(bytes, host) {
  const workbook = XLSX.read(bytes, { type: "array", cellDates: true, cellStyles: true });
  if (!workbook.SheetNames.length) throw new Error("工作簿里没有工作表");

  const tabs = document.createElement("div");
  tabs.className = "tabs";
  tabs.setAttribute("role", "tablist");
  const panel = document.createElement("div");
  panel.className = "sheet";
  const statusBox = document.getElementById("status");

  const select = (name) => {
    for (const button of tabs.querySelectorAll("button")) {
      button.setAttribute("aria-selected", String(button.dataset.sheet === name));
    }
    showSheet(name, workbook.Sheets[name], panel, statusBox);
  };

  for (const name of workbook.SheetNames) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.sheet = name;
    button.setAttribute("role", "tab");
    button.textContent = name;
    button.addEventListener("click", () => select(name));
    tabs.append(button);
  }

  host.replaceChildren(tabs, panel);
  select(workbook.SheetNames[0]);
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = "只读预览：公式显示计算结果，格式与图表可能简化。";
  host.append(note);
}
