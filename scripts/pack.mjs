// Builds one package, zips it, and writes its entry into registry/index.json.
//
// The archive is reproducible: entries are sorted and stamped with a fixed
// mtime, so rebuilding the same sources yields the same sha256. That is what
// makes `npm run verify` able to catch an index that drifted from its sources.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { zipSync } from "fflate";
import {
  BUILD,
  DIST,
  INDEX,
  MAX_ENTRY_BYTES,
  MAX_PLUGIN_BYTES,
  MAX_PLUGIN_FILES,
  OFFICIAL_PREFIX,
  PACKAGES,
  ROOT,
  downloadUrl,
  kib,
  packageNames,
  readIndex,
  readJson,
  readManifest,
  slugOf,
} from "./lib/paths.mjs";

/// Zip stores MS-DOS timestamps; a constant one keeps the digest stable.
const FIXED_MTIME = new Date("2020-01-01T00:00:00Z");

async function run(file, args) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], { cwd: ROOT, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${path.basename(file)} exited with ${code}`)),
    );
  });
}

async function collect(dir, base = dir, into = {}) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`symlink in build output: ${full}`);
    if (entry.isDirectory()) await collect(full, base, into);
    else if (entry.isFile()) {
      into[path.relative(base, full).split(path.sep).join("/")] = await readFile(full);
    }
  }
  return into;
}

async function packOne(name) {
  const manifest = await readManifest(name);
  if (!manifest.id.startsWith(OFFICIAL_PREFIX)) {
    throw new Error(`${name}: official packages must use the ${OFFICIAL_PREFIX} prefix`);
  }
  const slug = slugOf(manifest.id);
  if (slug !== name) {
    throw new Error(`${name}: folder must match the last segment of id ("${slug}")`);
  }

  await run(path.join(ROOT, "scripts", "build.mjs"), [name]);

  const out = path.join(BUILD, name);
  const entryFile = path.join(out, "plugin.json");
  await stat(entryFile).catch(() => {
    throw new Error(`${name}: build produced no plugin.json`);
  });

  const entryBytes = (await stat(path.join(out, "preview.html"))).size;
  if (entryBytes > MAX_ENTRY_BYTES) throw new Error(`${name}: entry is ${kib(entryBytes)}`);

  const files = await collect(out);
  const names = Object.keys(files).sort();
  if (names.length > MAX_PLUGIN_FILES) {
    throw new Error(`${name}: ${names.length} files, over the ${MAX_PLUGIN_FILES} cap`);
  }
  const total = names.reduce((sum, key) => sum + files[key].length, 0);
  if (total > MAX_PLUGIN_BYTES) throw new Error(`${name}: ${kib(total)} unpacked`);

  const zippable = {};
  for (const key of names) zippable[key] = [files[key], { mtime: FIXED_MTIME }];
  const zip = zipSync(zippable, { level: 9 });

  await mkdir(DIST, { recursive: true });
  const file = `${slug}-${manifest.version}.zip`;
  await writeFile(path.join(DIST, file), zip);
  const sha256 = createHash("sha256").update(zip).digest("hex");

  const pkg = await readJson(path.join(PACKAGES, name, "package.json"), name).catch(() => ({}));
  const extensions = [
    ...new Set(
      (manifest.contributes?.preview || []).flatMap((rule) => rule.extensions || []).map(String),
    ),
  ].sort();

  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    api: manifest.api,
    tier: "official",
    publisher: "qbird",
    summary: pkg.description || `${manifest.name} preview`,
    extensions,
    sizeBytes: zip.length,
    sha256,
    download: downloadUrl(slug, manifest.version, file),
    source: `packages/${name}`,
    repo: null,
    homepage: null,
    license: pkg.license || "MIT",
    _file: file,
  };
}

const requested = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
const names = requested.length ? requested : await packageNames();
if (!names.length) throw new Error("no packages found under packages/");

const index = await readIndex().catch(() => ({ schema: 1, plugins: [] }));
if (index.schema !== 1) throw new Error(`registry: unsupported schema ${index.schema}`);

for (const name of names) {
  const entry = await packOne(name);
  const file = entry._file;
  delete entry._file;
  const at = index.plugins.findIndex((item) => item.id === entry.id);
  if (at === -1) index.plugins.push(entry);
  else index.plugins[at] = entry;
  console.log(`${name.padEnd(18)} ${kib(entry.sizeBytes).padStart(9)}  dist/${file}  ${entry.sha256.slice(0, 12)}`);
}

index.plugins.sort((a, b) => a.id.localeCompare(b.id));

// Removing a package should remove its listing, otherwise the marketplace keeps
// offering a download that no longer exists. Community entries are left alone:
// their source is not in this repository.
const present = new Set((await packageNames()).map((name) => `packages/${name}`));
const dropped = index.plugins.filter((entry) => entry.tier === "official" && !present.has(entry.source));
if (dropped.length) {
  index.plugins = index.plugins.filter((entry) => !dropped.includes(entry));
  for (const entry of dropped) console.log(`removed ${entry.id} (package gone)`);
}

await mkdir(path.dirname(INDEX), { recursive: true });
await writeFile(INDEX, `${JSON.stringify(index, null, 2)}\n`, "utf8");
console.log(`registry/index.json  ${index.plugins.length} plugin(s)`);
