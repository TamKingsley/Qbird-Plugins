import { renderDocx } from "./docx.js";
import { renderWorkbook } from "./sheet.js";

const nameBox = document.getElementById("name");
const statusBox = document.getElementById("status");
const view = document.getElementById("view");
const errorBox = document.getElementById("error");

function fail(message) {
  view.replaceChildren();
  errorBox.hidden = false;
  errorBox.textContent = message;
  statusBox.textContent = "";
  parent.postMessage({ type: "qbird:error", message }, "*");
}

window.addEventListener("message", async (event) => {
  const data = event.data;
  if (!data || data.type !== "qbird:preview" || !(data.bytes instanceof ArrayBuffer)) return;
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
    parent.postMessage({ type: "qbird:ready" }, "*");
  } catch (error) {
    fail(error instanceof Error && error.message ? error.message : "无法解析该文件");
  }
});
