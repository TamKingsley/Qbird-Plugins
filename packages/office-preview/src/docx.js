import { renderAsync } from "docx-preview";

/// Renders a .docx into `host` with the library's page wrapper, so headings,
/// tables and images keep their Word order. Images are inlined as data URLs
/// because the frame has no network and no same-origin access.
export async function renderDocx(bytes, host) {
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  await renderAsync(blob, host, host, {
    className: "docx",
    inWrapper: true,
    breakPages: true,
    ignoreLastRenderedPageBreak: true,
    experimental: true,
    useBase64URL: true,
  });
  if (!host.textContent.trim() && !host.querySelector("img, table, svg")) {
    throw new Error("文档里没有可显示的内容");
  }
}
