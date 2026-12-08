# Qbird Plugins

Read-only preview plugins for [Qbird](https://github.com/TamKingsley/Qbird). Every package builds into a
folder that Qbird installs as-is: `plugin.json` plus one self-contained `preview.html`.

The plugin protocol lives in the main repository (`docs/PLUGIN.md`); this repository only holds
implementations, their dependencies and fixtures.

## Packages

| Package | Formats | Renderer | Status |
| --- | --- | --- | --- |
| `office-preview` | `docx`, `xlsx`, `xls` | docx-preview + SheetJS | working, read-only |
| planned | `pptx`, `ofd`, `uot`/`uos`/`uop` (UOF 3.0), Pages/Numbers/Keynote | — | not started |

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

## Fixtures

```bash
node fixtures/generate.mjs
```

Writes `sample.docx`, `sample.xlsx` and `sample.qdemo`. All names and numbers are invented; never
commit a real document.

## Constraints a package must respect

- `api: 1`, `runtime: "sandbox-iframe"`, `capabilities: []`.
- Entry must be a single HTML file under 8 MiB; `maxBytes` may not exceed the host cap.
- No network, no workers, no `eval`; scripts and styles must be inline.
- Read-only: the plugin receives the file bytes and renders them. It never gets a path, an
  identity or database access, and it cannot write anything back.

## License

MIT for this repository's own code. Bundled third-party code keeps its own license — see
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
