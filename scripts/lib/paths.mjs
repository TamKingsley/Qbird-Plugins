/// Shared paths and lookups for the build, pack and verify scripts.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/// This file sits two levels below the repository root.
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.dirname(path.dirname(HERE));
export const PACKAGES = path.join(ROOT, "packages");
export const BUILD = path.join(ROOT, "build");
export const DIST = path.join(ROOT, "dist");
export const INDEX = path.join(ROOT, "registry", "index.json");

/// Used to build download links. Only this owner publishes releases, so a fork
/// has to change it here to point at its own releases.
export const REPO = "TamKingsley/Qbird-Plugins";

/// Official plugins live in this repository and must use the reserved prefix.
/// Anything else belongs to a community repository and only appears in the index.
export const OFFICIAL_PREFIX = "org.qbird.";

export const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
export const MAX_PLUGIN_FILES = 200;
export const MAX_PLUGIN_BYTES = 16 * 1024 * 1024;

/// The last segment of an id, used for the folder and the release tag.
export const slugOf = (id) => id.slice(id.lastIndexOf(".") + 1);

export const downloadUrl = (slug, version, file) =>
  `https://github.com/${REPO}/releases/download/${slug}-v${version}/${file}`;

export async function packageNames() {
  const entries = await readdir(PACKAGES, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
}

export async function readJson(file, label) {
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new Error(`${label}: cannot read ${path.relative(ROOT, file)}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${label}: ${path.relative(ROOT, file)} is not valid JSON (${error.message})`);
  }
}

export async function readManifest(name) {
  return readJson(path.join(PACKAGES, name, "plugin.json"), name);
}

export async function readIndex() {
  return readJson(INDEX, "registry");
}

export const kib = (bytes) => `${(bytes / 1024).toFixed(0)} KiB`;
