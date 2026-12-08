// Build-time only: writes a local harness that feeds a fixture into the built
// preview.html, so the grid can be checked in a plain browser without Qbird.
// The generated HTML embeds fixture bytes as base64 and is git-ignored.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const names = ["sample.xlsx", "sample-big.xlsx", "sample.docx"];

const entries = [];
for (const name of names) {
  const bytes = await readFile(path.join(root, "fixtures", name));
  entries.push(`"${name}": "${bytes.toString("base64")}"`);
}

const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>grid harness</title>
    <style>
      html, body { margin: 0; height: 100%; background: #f6efe6; }
      iframe { display: block; width: 100%; height: 100%; border: 0; }
    </style>
  </head>
  <body>
    <iframe id="frame" src="../build/office-preview/preview.html"></iframe>
    <script>
      const FILES = { ${entries.join(",\n        ")} };
      const parts = decodeURIComponent(location.hash.slice(1)).split("|");
      const name = parts[0] || "sample.xlsx";
      const scrollTop = Number(parts[1] || 0);
      const zoomClicks = Number(parts[2] || 0);
      const frame = document.getElementById("frame");
      frame.addEventListener("load", () => {
        const binary = atob(FILES[name]);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        frame.contentWindow.postMessage(
          { type: "qbird:preview", token: "dev-token", name, bytes: bytes.buffer },
          "*",
        );
        if (scrollTop) {
          setTimeout(() => {
            const scroller = frame.contentDocument.querySelector(".grid-scroll");
            if (scroller) {
              scroller.scrollTop = scrollTop;
              scroller.scrollLeft = 40;
            }
          }, 120);
        }
        if (zoomClicks) {
          setTimeout(() => {
            const bar = frame.contentDocument.querySelector("#statusbar .zoom");
            const plus = bar && bar.lastElementChild;
            for (let i = 0; i < zoomClicks && plus; i += 1) plus.click();
          }, 220);
        }
      }, { once: true });
    </script>
  </body>
</html>
`;

await mkdir(here, { recursive: true });
const out = path.join(here, "harness.html");
await writeFile(out, html, "utf8");
console.log(`harness -> ${out} (open with #sample.xlsx or #sample-big.xlsx)`);
