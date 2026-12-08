# Qbird Plugins

Read-only preview plugins for [Qbird](https://github.com/TamKingsley/Qbird). Every package builds into a
folder that Qbird installs as-is: `plugin.json` plus one self-contained `preview.html`.

The plugin protocol lives in the main repository (`docs/PLUGIN.md`); this repository only holds
implementations, their dependencies and fixtures.

## Packages

| Package | Formats | Renderer | Status |
| --- | --- | --- | --- |
| `office-preview` | `docx`, `xlsx`, `xls` | docx-preview + canvas grid | working, read-only |
| planned | `pptx`, `ofd`, `uot`/`uos`/`uop` (UOF 3.0), Pages/Numbers/Keynote | — | not started |

### Sheet grid

`.xlsx` / `.xls` render on a canvas rather than as a DOM table, so row count stops driving cost:

- Column letters (A, B, … AA) and row numbers, both sticky.
- Grid lines extend to the viewport edge, not just to the used range.
- Frozen panes read from the worksheet XML (`<pane>`): frozen rows and columns stay put while the
  rest scrolls.
- Cell selection with drag, column/row header selection, corner select-all, and the current
  address + value in the status bar.
- Merged cells honour their span.
- Zoom 50 %–200 % from the status bar or Ctrl+wheel; the scroll offset scales with it.
- Virtual scrolling: only the visible window is painted, so a 5000-row sheet costs the same per
  frame as a 5-row one. Nothing is truncated any more.

## Build

```bash
npm install
npm run build            # all packages -> build/<name>/
node shared/build.mjs office-preview   # one package
```

The build bundles `src/main.js` with esbuild and inlines the result into `preview.template.html`
at the `<!--BUNDLE-->` marker. Nothing is fetched at runtime: a plugin must stay a single file,
because the frame is sandboxed into an opaque origin where `'self'` subresources never match.

Install in Qbird: **设置 → 插件 → 从文件夹安装…** and pick the built folder (the one containing
`plugin.json`).

## Tests

```bash
npm test
```

`test/grid_model.test.mjs` covers the geometry that is easy to get wrong and impossible to eyeball
— frozen-pane offsets, hit testing, visible windows, the "scroll to the end lands the last cell on
the edge" invariant, merges and zoom. Rendering itself is checked by screenshot (below).

## Fixtures

```bash
npm run fixtures
```

Writes `sample.docx`, `sample.xlsx`, `sample-big.xlsx` and `sample.qdemo`. `sample.xlsx` has a
frozen first row and first column; `sample-big.xlsx` has 5001 rows, a merged banner and the same
freeze, to exercise virtual scrolling. All names and numbers are invented; never commit a real
document.

## Local preview in a plain browser

```bash
npm run build && node dev/harness.mjs
# open dev/harness.html#sample.xlsx (or #sample-big.xlsx|4400 for a scrolled view)
```

The harness feeds a fixture into the built `preview.html` over `postMessage`, exactly as the host
does. It exists for screenshots and layout work; it is not shipped to users.

## Constraints a package must respect

- `api: 1`, `runtime: "sandbox-iframe"`, `capabilities: []`.
- Entry must be a single HTML file under 8 MiB; `maxBytes` may not exceed the host cap.
- No network, no workers, no `eval`; scripts and styles must be inline.
- Read-only: the plugin receives the file bytes and renders them. It never gets a path, an
  identity or database access, and it cannot write anything back.

## Risks and limits

Recorded here so a later version does not have to rediscover them.

| Area | Status | Note |
| --- | --- | --- |
| Protocol surface | **unchanged** | Still `api: 1`, `capabilities: []`, read-only, one `postMessage` in and one report out. The grid adds no message types. |
| Network | **none** | Response CSP stays `default-src 'none'`. No fetch, no fonts, no images from outside the file. |
| Entry size | **within cap** | 521 KiB against the 8 MiB entry limit; the grid itself adds ~14 KiB. |
| `maxBytes` | unchanged (8 MiB) | Bound on the bytes handed over, not on what they become once parsed. A spreadsheet inflates roughly 10–20× in memory; that gap is the real limit, not the transfer size. |
| Memory | **unbounded by the host** | A sandboxed iframe has no memory quota the host can enforce. The zip container is released after the pane lookups, which keeps one copy of the inflated parts from living as long as the tab, but a hostile file can still allocate heavily before any check runs. |
| Main thread | **shared with the host** | The frame runs in the same renderer process as the app, so a long task in the plugin stalls the app UI, not just the panel. Virtual scrolling keeps a frame at O(visible cells); parsing (`XLSX.read`) is still one synchronous step and is the part that can exceed `timeoutMs` on a large file. Hit that and the host shows the normal "no response" panel with retry — the plugin cannot report a timeout it is itself blocking. |
| Paths | **not exposed** | Freeze data is read from parts inside the file bytes, through SheetJS's own container; the plugin still never sees a filesystem path. |

## License

MIT for this repository's own code. Bundled third-party code keeps its own license — see
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
