import { definePreview } from "@qbird/plugin-sdk";
import { renderDocx } from "./docx.js";
import { renderWorkbook } from "./sheet.js";

const nameBox = document.getElementById("name");
const statusBox = document.getElementById("status");
const view = document.getElementById("view");
const errorBox = document.getElementById("error");
const tabbar = document.getElementById("tabbar");
const statusbar = document.getElementById("statusbar");

/// The sheet view owns the bottom bars; a document must not inherit them.
function clearChrome() {
  view.removeAttribute("data-sheet-mode");
  tabbar.hidden = true;
  tabbar.replaceChildren();
  statusbar.hidden = true;
  statusbar.replaceChildren();
}

/// Resets the frame for a new file. SDK reports nothing about the UI, so each
/// route starts from the same known state.
function begin(name) {
  nameBox.textContent = name || "未命名文件";
  statusBox.textContent = "正在解析…";
  errorBox.hidden = true;
  clearChrome();
}

function done() {
  statusBox.textContent = "";
}

definePreview(
  {
    docx: async ({ name, bytes }) => {
      begin(name);
      await renderDocx(bytes, view);
      done();
    },
    xlsx: ({ name, bytes }) => {
      begin(name);
      renderWorkbook(bytes, view, { tabbar, statusbar });
      done();
    },
    xls: ({ name, bytes }) => {
      begin(name);
      renderWorkbook(bytes, view, { tabbar, statusbar });
      done();
    },
  },
  {
    // The host shows its own failure panel; this keeps the same message visible
    // underneath when the user clicks "仍然显示".
    onError(_error, message) {
      view.replaceChildren();
      clearChrome();
      errorBox.hidden = false;
      errorBox.textContent = message;
      statusBox.textContent = "";
    },
  },
);
