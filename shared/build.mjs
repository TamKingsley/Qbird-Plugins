// Bundles every package into a folder that Qbird can install as-is:
// plugin.json plus one self-contained preview.html.
//
// A package ships sources in src/ and a template in preview.template.html; the
// template must contain the marker <!--BUNDLE--> where the script goes.
import { build } from "esbuild";
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const packagesDir = path.join(root, "packages");
const outRoot = path.join(root, "build");
const MARKER = "<!--BUNDLE-->";
const ENTRY_LIMIT = 8 * 1024 * 1024;

const kib = (bytes) => `${(bytes / 1024).toFixed(0)} KiB`;

async function packageNames() {
  const entries = await readdir(packagesDir, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

async function buildOne(name) {
  const dir = path.join(packagesDir, name);
  const manifest = JSON.parse(await readFile(path.join(dir, "plugin.json"), "utf8"));
  const template = await readFile(path.join(dir, "preview.template.html"), "utf8");
  if (!template.includes(MARKER)) throw new Error(`${name}: template is missing ${MARKER}`);

  const bundled = await build({
    entryPoints: [path.join(dir, "src/main.js")],
    bundle: true,
    format: "iife",
    minify: true,
    target: ["chrome110"],
    legalComments: "none",
    write: false,
  });
  const script = bundled.outputFiles[0].text;
  // The payload is inlined; keep any literal closing tag from ending the script early.
  const safe = script.replace(/<\/script/gi, "<\\/script");
  const html = template.replace(MARKER, `<script>${safe}</script>`);

  const out = path.join(outRoot, name);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "preview.html"), html, "utf8");
  await copyFile(path.join(dir, "plugin.json"), path.join(out, "plugin.json"));

  const size = (await stat(path.join(out, "preview.html"))).size;
  if (size > ENTRY_LIMIT) throw new Error(`${name}: preview.html is ${kib(size)}, over the 8 MiB entry cap`);
  const rules = manifest.contributes.preview.map((rule) => rule.extensions.join("/")).join(", ");
  console.log(`${name.padEnd(18)} ${kib(size).padStart(9)}  ${rules}  -> build/${name}`);
  return { name, size };
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : await packageNames();
if (!names.length) throw new Error("no packages found under packages/");
for (const name of names) await buildOne(name);
