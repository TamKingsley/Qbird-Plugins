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
      // Mirror of theme.css, so a palette can be checked without Qbird. Only
      // the tokens a preview draws with; the app sends the full set.
      const THEMES = {
        "classic-light": ["classic", "light", { bg: "#f4eee7", surface: "#fffdfa", surfaceWarm: "#fffaf5", line: "#d9ccba", text: "#3f352f", text2: "#6f6257", text3: "#88796c", accent: "#a35d42" }],
        "blush-light": ["blush", "light", { bg: "#fff8fb", surface: "#fdfaff", surfaceWarm: "#fff4f9", line: "#e2cad6", text: "#3d3038", text2: "#74596a", text3: "#8c6e80", accent: "#b8567b" }],
        "classic-dark": ["classic", "dark", { bg: "#1e1916", surface: "#28211d", surfaceWarm: "#2e2723", line: "#3b312a", text: "#ece2d8", text2: "#ac9b8c", text3: "#9c8b7c", accent: "#d68f6c" }],
        "blush-dark": ["blush", "dark", { bg: "#2a2328", surface: "#342931", surfaceWarm: "#3a2e36", line: "#463941", text: "#ddcdd6", text2: "#b89aa8", text3: "#9a7d8c", accent: "#e2a0b8" }],
      };
      const themeKey = (parts[3] || "classic") + "-" + (parts[4] || "light");
      const picked = THEMES[themeKey];
      const theme = { palette: picked[0], mode: picked[1], tokens: picked[2] };
      document.body.style.background = picked[2].bg;
      frame.addEventListener("load", () => {
        const binary = atob(FILES[name]);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        frame.contentWindow.postMessage(
          { type: "qbird:preview", token: "dev-token", name, bytes: bytes.buffer, theme },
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
