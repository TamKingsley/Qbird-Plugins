// Bundles every package into a folder that Qbird can install as-is:
// plugin.json plus one self-contained preview.html.
//
// A package ships sources in src/ and a template in preview.template.html; the
// template must contain the marker <!--BUNDLE--> where the script goes.
import { build } from "esbuild";
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  BUILD,
  MAX_ENTRY_BYTES,
  PACKAGES,
  ROOT,
  kib,
  packageNames,
  readJson,
} from "./lib/paths.mjs";

const MARKER = "<!--BUNDLE-->";
const SDK_ENTRY = path.join(ROOT, "sdk", "src", "index.js");

/// License files packages actually use, in the order we look for them.
const LICENSE_NAMES = ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENSE.markdown", "LICENCE", "COPYING"];

/// Reads the packages esbuild really inlined, instead of trusting a hand-written
/// list: a transitive dependency that nobody remembered still gets its notice.
///
/// The set is what esbuild resolved, not the full dependency tree. A package that
/// ships a pre-bundled `dist/` (SheetJS, docx-preview) carries its own copies
/// inside one file, and its upstream notices stay with that distribution; walking
/// `dependencies` instead would list a dozen packages no line of our bundle
/// imports. The generated file says so, which is more honest than a longer list.
function bundledPackages(metafile) {
  const found = new Set();
  for (const input of Object.keys(metafile.inputs || {})) {
    const normalized = input.split(path.sep).join("/");
    const matches = [...normalized.matchAll(/node_modules\/((?:@[^/]+\/)?[^/]+)/g)];
    const last = matches.at(-1);
    if (last) found.add(last[1]);
  }
  return [...found].filter((name) => !name.startsWith("@qbird/")).sort();
}

async function licenceOf(name) {
  const dir = path.join(ROOT, "node_modules", name);
  const pkg = await readJson(path.join(dir, "package.json"), name).catch(() => null);
  if (!pkg) throw new Error(`${name}: bundled but not installed under node_modules`);
  const files = await readdir(dir).catch(() => []);
  const hit = LICENSE_NAMES.map((candidate) =>
    files.find((file) => file.toLowerCase() === candidate.toLowerCase()),
  ).find(Boolean);
  if (!hit) throw new Error(`${name}: no license file next to it, add one before shipping`);
  return { name, version: pkg.version, licence: pkg.license || pkg.licenses || "UNKNOWN", file: hit, dir };
}

async function writeNotices(out, bundled) {
  const licences = path.join(out, "LICENSES");
  await mkdir(licences, { recursive: true });
  const rows = [];
  for (const name of bundled) {
    const info = await licenceOf(name);
    await copyFile(path.join(info.dir, info.file), path.join(licences, `${name.replace("/", "__")}.txt`));
    rows.push(`| ${info.name} | ${info.version} | ${info.licence} |`);
  }
  const table = ["| Package | Version | License |", "| --- | --- | --- |", ...rows].join("\n");
  const text = `# Third-party licenses

The build inlines the packages below into \`preview.html\`. Their licenses apply to that bundle.
The full texts are in \`LICENSES/\`.

A package that ships a pre-bundled distribution may carry further dependencies inside that one
file; those notices stay with the upstream distribution and are not repeated here.

${table}

Apache-2.0 obligations: keep this file and the license texts with the bundle, and state that the
files were modified — they were bundled and minified. Check each package for a NOTICE file before
shipping; if one exists, reproduce it here.
`;
  await writeFile(path.join(out, "THIRD_PARTY_LICENSES.md"), text, "utf8");
  return rows.length;
}

async function buildOne(name) {
  const dir = path.join(PACKAGES, name);
  const manifest = await readJson(path.join(dir, "plugin.json"), name);
  const template = await readFile(path.join(dir, "preview.template.html"), "utf8");
  if (!template.includes(MARKER)) throw new Error(`${name}: template is missing ${MARKER}`);

  const bundled = await build({
    entryPoints: [path.join(dir, "src/main.js")],
    bundle: true,
    format: "iife",
    minify: true,
    target: ["chrome110"],
    legalComments: "none",
    metafile: true,
    // Resolved here so a package never depends on where npm happened to place
    // the workspace link.
    alias: { "@qbird/plugin-sdk": SDK_ENTRY },
    // The frame has no console anyone reads; SheetJS routes some diagnostics
    // through it, which would otherwise sit in the shipped file.
    drop: ["console", "debugger"],
    write: false,
  });
  const script = bundled.outputFiles[0].text;
  // The payload is inlined; keep any literal closing tag from ending the script early.
  const safe = script.replace(/<\/script/gi, "<\\/script");
  const html = template.replace(MARKER, `<script>${safe}</script>`);

  const out = path.join(BUILD, name);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "preview.html"), html, "utf8");
  await copyFile(path.join(dir, "plugin.json"), path.join(out, "plugin.json"));

  // The bundle is minified with legal comments stripped, so the notices have to
  // travel with it: Apache-2.0 requires the license text to be redistributed.
  const notices = await writeNotices(out, bundledPackages(bundled.metafile));

  const size = (await stat(path.join(out, "preview.html"))).size;
  if (size > MAX_ENTRY_BYTES) throw new Error(`${name}: preview.html is ${kib(size)}, over the 8 MiB cap`);
  const rules = (manifest.contributes?.preview || [])
    .map((rule) => (rule.extensions || []).join("/"))
    .join(", ");
  console.log(
    `${name.padEnd(18)} ${kib(size).padStart(9)}  ${String(notices).padStart(2)} deps  ${rules}  -> build/${name}`,
  );
  return { name, size };
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : await packageNames();
if (!names.length) throw new Error("no packages found under packages/");
for (const name of names) await buildOne(name);
