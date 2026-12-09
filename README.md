# Qbird Plugins

**English** | [简体中文](README.zh-CN.md)

Preview plugins for [Qbird](https://github.com/TamKingsley/Qbird). A plugin is one self-contained
HTML file plus a `plugin.json`; the host serves it over `qbird-plugin://` inside a sandboxed frame
and hands it the bytes of one attachment.

This repository holds the official plugins, the SDK, the template, and the index the marketplace
reads. The protocol itself lives in the main repository: [`docs/PLUGIN.md`](https://github.com/TamKingsley/Qbird/blob/main/docs/PLUGIN.md)
and [`docs/PLUGIN.schema.json`](https://github.com/TamKingsley/Qbird/blob/main/docs/PLUGIN.schema.json).

## What ships today

### office-preview 0.3.0

| Format | Renderer | Status |
| --- | --- | --- |
| `.docx` | docx-preview, paginated | supported |
| `.xlsx` / `.xls` | SheetJS reads, canvas paints the grid | supported |
| `.pptx` | — | not supported |
| `.doc` / `.ppt` (97-2003 binary) | — | not supported; tells the user to save as a newer format |

The sheet is painted rather than laid out, which buys a few things a generic viewer does not have:

- Column headers and row numbers, full-sheet grid lines, frozen first row/column that stay put.
- Keyboard: arrows, `PageUp`/`PageDown`, `Home`/`End`, and `Ctrl`+Arrow to jump to the end of the
  current data block.
- Selection and copy: `Shift`+Arrow extends, `Ctrl+A` selects all, `Ctrl+C` copies tab-separated so
  it lands in a spreadsheet as columns.
- Sheet tabs along the bottom, 50–200% zoom, and rendering limited to the viewport so a 50k-row
  workbook stays responsive.
- Follows the host palette: every colour comes from `--qb-*`, so switching theme or brightness
  repaints the panel live.

## Layout

```
packages/<name>/        one plugin: plugin.json, preview.template.html, src/, test/
sdk/                    @qbird/plugin-sdk — handshake only, renders nothing
templates/minimal-preview/  copy this to start a plugin
scripts/                build (bundle) · pack (zip + digest + index) · verify (CI gate)
registry/index.json     what the marketplace reads; generated, never edited by hand
fixtures/               sample files, all invented
docs/                   getting started, submission rules
```

A package folder name must equal the last segment of its id: `org.qbird.office-preview` lives in
`packages/office-preview`.

## Plugin SDK

The host posts the file once and waits for exactly one report. Three things decide whether that
works, and the protocol cannot tell you about them when they go wrong:

| What | Wrong | What the author sees |
| --- | --- | --- |
| Echo the token back | Host drops the report as "not this frame" | Spinner forever |
| Send `ready` after the first paint | Skeleton is torn down over an empty pane | A white flash |
| Report a crash that happens before the bytes arrive | No token yet, so it cannot be sent | "No response" after 20 s |

`definePreview` handles all three. It renders nothing.

```js
import { definePreview } from "@qbird/plugin-sdk";

definePreview(({ name, extension, bytes, size }) => {
  document.getElementById("title").textContent = name;
  render(bytes);
});
```

Or route by extension — the host already dispatches by extension, so this removes a step. `"*"` is
the fallback for anything not listed:

```js
definePreview(
  {
    docx: async ({ bytes }) => renderDocx(bytes),
    xlsx: ({ bytes }) => renderSheet(bytes),
    xls: ({ bytes }) => renderSheet(bytes),
  },
  {
    onError(_error, message) {
      document.getElementById("error").textContent = message;
    },
  },
);
```

### Handler context

| Field | Type | Notes |
| --- | --- | --- |
| `name` | `string` | File name only. Never a path — the host does not have one to give. |
| `extension` | `string` | Lowercase, no dot, `""` when the name has none. |
| `bytes` | `Uint8Array` | A copy. Mutating it affects nothing else. |
| `size` | `number` | `bytes.byteLength`. |
| `theme` | `object \| null` | The host palette. `null` on an older host. |

### Theme

The frame is sandboxed into an opaque origin, so it cannot read the app's stylesheets, and
`prefers-color-scheme` inside it answers for Windows, not for Qbird. The host therefore sends its
resolved colours with the handshake, and the SDK publishes them as custom properties:

```
--qb-bg  --qb-surface  --qb-surface-warm  --qb-surface-sunken  --qb-surface-hover
--qb-line  --qb-text  --qb-text-2  --qb-text-3
--qb-accent  --qb-accent-soft  --qb-accent-wash  --qb-accent-tint  --qb-on-accent  --qb-focus-ring
```

Write every colour with a fallback — the host, not the plugin, decides whether a theme is sent:

```css
body { background: var(--qb-bg, #f6efe6); color: var(--qb-text, #4a3d34); }
```

`data-qb-mode="light|dark"` and `color-scheme` are set too, for native scrollbars. Switching the
palette or the brightness re-sends `qbird:theme` with the same token; anything that paints outside
the CSS engine — a canvas — has to listen and repaint itself:

```js
import { onTheme } from "@qbird/plugin-sdk";

onTheme((theme) => {
  colors = readColors(); // re-read the custom properties
  paint();
});
```

The `office-preview` grid is the reference: it reads `--qb-*` on every paint instead of capturing
the colours once.

### Behaviour

- Return a promise to keep the host waiting; `qbird:ready` is sent when it settles. Send it before
  the first paint and the panel is torn down over an empty pane.
- Throw or reject and `qbird:error` goes out with your message (trimmed to 400 chars). Make it
  something a user can act on — it is the only text they see.
- `onError` runs before the report, for drawing an error state inside the plugin. The host paints
  its own panel over the frame anyway and offers "仍然显示"; `onError` is what shows underneath.
- One report per preview, ever. A second one is ignored by the host.
- `definePreview` returns `{ ready }`, a promise that settles after the first preview. Testing aid.

### What the SDK does not do

No rendering, no components, no host APIs (there are none to wrap), no version negotiation.
A UI kit would lock the bundle's size and the plugin's look; neither belongs here.

### Installing it

Inside this repository the workspace link resolves it, and the build aliases
`@qbird/plugin-sdk` to `sdk/src/index.js`, so nothing has to be installed. From outside, do one of:

```bash
npm install file:../Qbird-Plugins/sdk      # tarball or path
```

or copy `sdk/src/index.js` into your project — it is ~120 lines with no dependencies. Both are
supported; the file is the whole SDK. It is not on npm yet.

## Start a plugin

```bash
cp -r templates/minimal-preview packages/hello
npm run build -- hello          # -> build/hello/
npm run pack -- hello           # -> dist/hello-0.1.0.zip, index entry
npm run verify                  # what CI runs
```

Then install `build/hello/` in Qbird (**设置 → 插件 → 从文件夹安装…**) and open any `.hello` file.
Step-by-step detail: [`docs/GETTING-STARTED.md`](docs/GETTING-STARTED.md).

## Update a plugin

Only the package you are touching changes; leave the others alone.

```bash
# edit packages/<name>/src/*, then bump "version" in its plugin.json
npm test
npm run pack -- <name>          # rebuilds, rezips, rewrites its index entry
npm run verify
git commit -am "feat(<name>): ..."
git tag -a <name>-v<version>    # e.g. office-preview-v0.2.0
git push origin main --follow-tags
```

The tag triggers `release.yml`: it rebuilds, refuses to publish if `registry/index.json` would
change (that would mean the archive is not reproducible), uploads `dist/<name>-<version>.zip`, and
the committed `download` URL starts resolving. Bump the version first — the workflow fails when the
tag and `plugin.json` disagree.

## Commands

| Command | Does |
| --- | --- |
| `npm run build [name…]` | esbuild → single HTML, inlines dependencies, writes per-package license notices |
| `npm run pack [name…]` | build + reproducible zip + sha256 + index entry; drops entries whose package is gone |
| `npm test` | `node --test` over `packages/**/*.test.mjs` |
| `npm run verify` | build then check manifests, output and index (this is the CI gate) |
| `npm run fixtures` | regenerate the sample files |
| `npm run dev` | write `dev/harness.html` to open a built plugin in a plain browser |

## Constraints a package must respect

- `api: 1`, `runtime: "sandbox-iframe"`, `capabilities: []` — anything else is refused at install.
- One HTML entry under 8 MiB. No network, no workers, no `eval`; scripts, styles, images and fonts
  must be inline or `data:`.
- Read-only. The plugin gets bytes and a file name; no paths, no identity, no database, no write-back.
- The frame shares the app's renderer process, so a long synchronous task stalls the whole UI, not
  just the panel. Chunk heavy parsing or accept that trade knowingly.

## Index and the marketplace

`registry/index.json` is the only thing a client reads. Shape:
[`registry/index.schema.json`](registry/index.schema.json). Two rules matter more than the rest:

- **Extensions are unique across the whole index.** Two plugins claiming `.docx` means one of them
  silently never runs. `verify` enforces this.
- **`tier` distinguishes official from listed.** `official` means maintained here; `community`
  means reviewed as a manifest, not as code. Do not blur the two.

Community plugins live in their own repositories and only add an index entry here — see
[`docs/SUBMIT.md`](docs/SUBMIT.md).

## Licenses

This repository's own code is MIT (`LICENSE`, © 2026 Tam).

Every build writes `THIRD_PARTY_LICENSES.md` and `LICENSES/` into the built folder, derived from what
esbuild actually inlined — not from a hand-kept list, so a dependency cannot be forgotten. For
`office-preview` that is:

| Package | Version | License | Role |
| --- | --- | --- | --- |
| docx-preview | 0.3.7 | Apache-2.0 | renders OOXML documents |
| xlsx (SheetJS CE) | 0.18.5 | Apache-2.0 | reads workbooks |
| jszip | 3.10.2 | MIT *(or GPL-3.0-or-later)* | zip container, used under the MIT option |

All three are permissive. None is copyleft, so nothing here forces this repository — or Qbird
itself — to be open sourced or licensed differently. Apache-2.0 asks for three things, all already
done: keep the license text (shipped in `LICENSES/`), keep any `NOTICE` file (none of the three
ships one), and state that the files changed (the generated notice says they were bundled and
minified).

Nothing in this repository is linked into the Qbird binary: a plugin is a zip the user installs, and
the main repository contains no third-party preview code at all.
