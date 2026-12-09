// Checks the repository before a merge: manifests, build output and the index.
//
// Runs after `npm run build`. The index rules are read from
// registry/index.schema.json rather than restated here, so the schema stays the
// single source and cannot drift away from the check.
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import {
  BUILD,
  INDEX,
  MAX_ENTRY_BYTES,
  OFFICIAL_PREFIX,
  PACKAGES,
  ROOT,
  kib,
  packageNames,
  readIndex,
  readJson,
  readManifest,
  slugOf,
} from "./lib/paths.mjs";

const problems = [];
const note = (where, message) => problems.push(`${where}: ${message}`);
const ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const EXTENSION = /^[a-z0-9]+$/;
const SHA256 = /^[0-9a-f]{64}$/;

/// A deliberately small JSON Schema reader: enough for the keywords used in
/// registry/index.schema.json, and no dependency.
function validate(value, schema, root, where) {
  const resolved = schema.$ref
    ? schema.$ref.replace(/^#\//, "").split("/").reduce((node, key) => node?.[key], root)
    : schema;
  if (!resolved) {
    note(where, `unresolvable schema reference ${schema.$ref}`);
    return;
  }
  if (resolved.const !== undefined && value !== resolved.const) {
    note(where, `must be ${JSON.stringify(resolved.const)}`);
    return;
  }
  if (resolved.enum && !resolved.enum.includes(value)) {
    note(where, `must be one of ${resolved.enum.join(", ")}`);
  }
  if (resolved.type) {
    const allowed = Array.isArray(resolved.type) ? resolved.type : [resolved.type];
    const actual =
      value === null ? "null" : Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;
    if (!allowed.includes(actual) && !(actual === "integer" && allowed.includes("number"))) {
      note(where, `expected ${allowed.join(" or ")}, got ${actual}`);
      return;
    }
  }
  if (typeof value === "string") {
    if (resolved.pattern && !new RegExp(resolved.pattern).test(value)) {
      note(where, `does not match ${resolved.pattern}`);
    }
    if (resolved.minLength && value.length < resolved.minLength) note(where, "too short");
    if (resolved.maxLength && value.length > resolved.maxLength) note(where, "too long");
  }
  if (typeof value === "number") {
    if (resolved.minimum !== undefined && value < resolved.minimum) note(where, `below ${resolved.minimum}`);
    if (resolved.maximum !== undefined && value > resolved.maximum) note(where, `above ${resolved.maximum}`);
  }
  if (Array.isArray(value)) {
    if (resolved.minItems && value.length < resolved.minItems) note(where, "too few items");
    if (resolved.maxItems && value.length > resolved.maxItems) note(where, "too many items");
    if (resolved.items) value.forEach((item, at) => validate(item, resolved.items, root, `${where}[${at}]`));
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const key of resolved.required || []) {
      if (!(key in value)) note(where, `missing "${key}"`);
    }
    for (const [key, child] of Object.entries(value)) {
      const property = resolved.properties?.[key];
      if (!property) {
        if (resolved.additionalProperties === false) note(where, `unexpected field "${key}"`);
        continue;
      }
      validate(child, property, root, `${where}.${key}`);
    }
  }
}

async function checkPackage(name) {
  const dir = path.join(PACKAGES, name);
  const manifest = await readManifest(name).catch((error) => {
    note(name, error.message);
    return null;
  });
  if (!manifest) return null;

  if (!ID.test(manifest.id || "")) note(name, `id "${manifest.id}" is not a valid plugin id`);
  if (!String(manifest.id).startsWith(OFFICIAL_PREFIX)) {
    note(name, `official packages must use the ${OFFICIAL_PREFIX} prefix`);
  }
  if (slugOf(String(manifest.id)) !== name) {
    note(name, `folder must match the last segment of id ("${slugOf(String(manifest.id))}")`);
  }
  if (!manifest.name) note(name, "name is required");
  if (!manifest.version) note(name, "version is required");
  if (manifest.api !== 1) note(name, `api must be 1, found ${manifest.api}`);
  if (manifest.runtime !== "sandbox-iframe") note(name, `runtime must be sandbox-iframe`);
  if (!Array.isArray(manifest.capabilities) || manifest.capabilities.length) {
    note(name, "capabilities must be an empty array: no capability exists yet");
  }

  const rules = manifest.contributes?.preview;
  if (!Array.isArray(rules) || rules.length < 1 || rules.length > 8) {
    note(name, "contributes.preview must hold 1–8 rules");
  } else {
    const seen = new Map();
    rules.forEach((rule, at) => {
      if (!Array.isArray(rule.extensions) || !rule.extensions.length) {
        note(name, `preview[${at}].extensions is empty`);
      } else {
        for (const extension of rule.extensions) {
          if (!EXTENSION.test(String(extension))) note(name, `extension "${extension}" is not lowercase [a-z0-9]`);
          if (seen.has(extension)) note(name, `extension "${extension}" is claimed twice`);
          seen.set(extension, true);
        }
      }
      if (!String(rule.entry || "").toLowerCase().endsWith(".html")) {
        note(name, `preview[${at}].entry must be an .html file`);
      }
    });
  }

  const pkg = await readJson(path.join(dir, "package.json"), name).catch(() => null);
  if (!pkg) note(name, "package.json is required (description and license feed the index)");
  else {
    if (!pkg.description) note(name, "package.json needs a description for the marketplace list");
    if (!pkg.license) note(name, "package.json needs a license");
  }

  await stat(path.join(dir, "src", "main.js")).catch(() => note(name, "src/main.js is missing"));
  const template = await readFile(path.join(dir, "preview.template.html"), "utf8").catch(() => "");
  if (!template.includes("<!--BUNDLE-->")) note(name, "preview.template.html is missing <!--BUNDLE-->");
  if (/https?:\/\//i.test(template)) note(name, "preview.template.html references an external URL");

  return manifest;
}

async function checkBuild(name, manifest) {
  const out = path.join(BUILD, name);
  const entry = path.join(out, "preview.html");
  const info = await stat(entry).catch(() => null);
  if (!info) {
    note(name, "build/preview.html is missing — run npm run build");
    return;
  }
  if (info.size > MAX_ENTRY_BYTES) note(name, `entry is ${kib(info.size)}, over the 8 MiB cap`);

  const html = await readFile(entry, "utf8");
  const external = [...html.matchAll(/\b(?:src|href)\s*=\s*["']((?:https?:)?\/\/[^"']*)/gi)];
  if (external.length) note(name, `entry loads ${external.length} external resource(s): ${external[0][1]}`);
  if (/\bconsole\.(log|debug|info)\(/.test(html)) note(name, "entry still contains console output");
  if (/\bdebugger\b/.test(html)) note(name, "entry still contains a debugger statement");

  const shipped = await readJson(path.join(out, "plugin.json"), name).catch(() => null);
  if (!shipped) note(name, "build output has no plugin.json");
  else if (shipped.id !== manifest.id) note(name, "built plugin.json does not match the source manifest");

  const notices = await readFile(path.join(out, "THIRD_PARTY_LICENSES.md"), "utf8").catch(() => null);
  if (notices === null) note(name, "build output has no THIRD_PARTY_LICENSES.md");
  else {
    // A plugin with no dependencies legitimately has nothing to reproduce, so the
    // check follows the table instead of demanding an empty folder.
    const declared = notices
      .split("\n")
      .filter((line) => /^\|\s*\S/.test(line) && !/^\|\s*(Package|-)/.test(line));
    const texts = await readdir(path.join(out, "LICENSES")).catch(() => []);
    if (declared.length && !texts.length) {
      note(name, `declares ${declared.length} bundled package(s) but ships no license text`);
    }
  }
}

async function checkIndex(manifests) {
  const schema = await readJson(path.join(ROOT, "registry", "index.schema.json"), "schema");
  const index = await readIndex().catch((error) => {
    note("registry", error.message);
    return null;
  });
  if (!index) return;

  validate(index, schema, schema, "registry");

  const ids = new Set();
  const extensions = new Map();
  for (const entry of index.plugins || []) {
    const where = `registry[${entry.id}]`;
    if (ids.has(entry.id)) note(where, "duplicate id");
    ids.add(entry.id);
    for (const extension of entry.extensions || []) {
      if (extensions.has(extension)) {
        note(where, `extension "${extension}" is already claimed by ${extensions.get(extension)}`);
      } else extensions.set(extension, entry.id);
    }
    if (entry.sha256 && !SHA256.test(entry.sha256)) note(where, "sha256 is not 64 lowercase hex chars");
    if (entry.download && !String(entry.download).startsWith("https://")) {
      note(where, "download must be an https URL");
    }
    if (entry.tier === "official") {
      const manifest = manifests.get(entry.id);
      if (!manifest) note(where, "listed as official but not found under packages/");
      else {
        if (entry.version !== manifest.version) {
          note(where, `index version ${entry.version} but package is ${manifest.version} — run npm run pack`);
        }
        if (entry.source !== `packages/${slugOf(entry.id)}`) note(where, "source does not point at its package");
      }
    } else if (!entry.repo) {
      note(where, "community entries must link their source repository");
    }
  }

  for (const id of manifests.keys()) {
    if (!ids.has(id)) note(`packages/${slugOf(id)}`, "built but not listed in registry/index.json — run npm run pack");
  }
}

const names = await packageNames();
const manifests = new Map();
for (const name of names) {
  const manifest = await checkPackage(name);
  if (!manifest) continue;
  manifests.set(manifest.id, manifest);
  await checkBuild(name, manifest);
}
if (!names.length) note("packages", "no packages found");
await checkIndex(manifests);

if (problems.length) {
  console.error(`verify failed with ${problems.length} problem(s):`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`verify ok: ${names.length} package(s), registry in sync`);
