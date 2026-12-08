import { renderDocx } from "./docx.js";
import { renderWorkbook } from "./sheet.js";

const nameBox = document.getElementById("name");
const statusBox = document.getElementById("status");
const view = document.getElementById("view");
const errorBox = document.getElementById("error");

// The token comes in with the bytes and must be echoed back: it is the only way
// the host can tell this frame's report apart from another frame's.
let token = "";

function fail(message) {
  view.replaceChildren();
  errorBox.hidden = false;
  errorBox.textContent = message;
  statusBox.textContent = "";
  parent.postMessage({ type: "qbird:error", token, message }, "*");
}

// A startup exception would otherwise leave the host waiting for a report that
// never comes, which looks exactly like a hung plugin.
window.addEventListener("error", (event) => {
  fail(String((event && event.message) || "插件脚本异常"));
});

window.addEventListener("message", async (event) => {
  const data = event.data;
  if (!data || data.type !== "qbird:preview" || !(data.bytes instanceof ArrayBuffer)) return;
  token = typeof data.token === "string" ? data.token : "";
  const bytes = new Uint8Array(data.bytes);
  const name = String(data.name || "");
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  nameBox.textContent = name || "未命名文件";
  statusBox.textContent = "正在解析…";
  errorBox.hidden = true;
  try {
    if (extension === "docx") await renderDocx(bytes, view);
    else if (extension === "xlsx" || extension === "xls") renderWorkbook(bytes, view);
    else throw new Error(`这个插件不处理 .${extension} 文件`);
    statusBox.textContent = "";
    parent.postMessage({ type: "qbird:ready", token }, "*");
  } catch (error) {
    fail(error instanceof Error && error.message ? error.message : "无法解析该文件");
  }
});
