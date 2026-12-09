# Getting started

Thirty minutes from nothing to a preview you can install in Qbird.

## Before you start

- Node 22 or newer, and npm.
- A Qbird build with the plugin layer (any version from the one that introduced `设置 → 插件`).
- No other setup. There is no CLI to install, no account, no network access needed at runtime.

```
git clone https://github.com/TamKingsley/Qbird-Plugins.git
cd Qbird-Plugins
npm install
npm run fixtures        # sample files to preview
```

## 1. Copy the template

```bash
cp -r templates/minimal-preview packages/hello
cp fixtures/sample.xlsx fixtures/sample.hello   # any file will do; the plugin claims .hello
```

A package is five files:

| File | Purpose |
| --- | --- |
| `plugin.json` | id, name, version, which extensions it claims, which HTML is the entry |
| `preview.template.html` | your markup, with `<!--BUNDLE-->` where the script is inlined |
| `src/main.js` | your renderer |
| `package.json` | `description` (marketplace summary) and `license`, required by CI |
| `test/` | optional; `npm test` picks up `*.test.mjs` |

## 2. Claim your formats

`plugin.json` decides when your plugin runs. The host reads this and nothing else:

```json
{
  "id": "org.qbird.hello",
  "name": "Hello 预览",
  "version": "0.1.0",
  "api": 1,
  "runtime": "sandbox-iframe",
  "contributes": { "preview": [{ "extensions": ["hello"], "entry": "preview.html" }] },
  "capabilities": [],
  "limits": { "timeoutMs": 10000 }
}
```

- `id` — globally unique, lowercase. Use `org.qbird.` only if it is published from this repository;
  otherwise `io.github.<your-handle>.<name>` or `com.<your-domain>.<name>`.
- `extensions` — lowercase, no dot, unique across the whole index. Two plugins claiming the same
  extension means one of them silently never runs.
- `capabilities` — must stay `[]`. Any value refuses the install; no capability exists yet.
- `timeoutMs` — how long the host waits for `ready` (1–60 s, default 10 s).

## 3. Write the renderer

```js
import { definePreview } from "@qbird/plugin-sdk";

definePreview({
  hello: ({ name, bytes, size }) => {
    document.getElementById("name").textContent = name;
    document.getElementById("size").textContent = `${size} bytes`;
    document.getElementById("head").textContent = firstBytes(bytes);
  },
});
```

Three rules and you are done:

1. **Return when the first paint is ready.** A promise keeps the host waiting; resolving it sends
   `ready`. Send it too early and the skeleton panel is torn down over a blank pane.
2. **Throw with a message a user can read.** It becomes the text on the host's error panel, trimmed
   to 400 characters.
3. **Never `postMessage` yourself, and do not touch `window.onerror`.** `definePreview` owns the
   handshake; a second report with a made-up token is ignored, which looks like a hang.

## 4. Build and look at it

```bash
npm run build -- hello
```

```
hello  5 KiB  0 deps  hello  -> build/hello
```

Install `build/hello/` in Qbird: **设置 → 插件 → 从文件夹安装…**, then open `fixtures/sample.hello`.
The plugin appears with a switch per format, so you can disable `.hello` without uninstalling.

To iterate without touching the app, open the built file in a normal browser — the dev harness
feeds it a fixture over `postMessage`, exactly as the host does:

```bash
npm run build -- hello
npm run dev                     # writes dev/harness.html
# open dev/harness.html#sample.hello
```

Chrome DevTools then works normally: console, breakpoints, elements. This is the fastest loop.

## 5. Know what you receive

```
host                                    plugin frame
  │  load preview.html                    │
  │ ──────────────────────────────────────>│  script runs, definePreview registers
  │  postMessage {type:"qbird:preview",   │
  │   token, name, bytes:ArrayBuffer}     │
  │ ──────────────────────────────────────>│  handler called
  │                                        │  render… (sync or async)
  │  postMessage {type:"qbird:ready",      │
  │   token}                               │
  │ <──────────────────────────────────────│  first paint done, panel removed
```

| Host gives you | Host never gives you |
| --- | --- |
| File name, bytes, token | A filesystem path |
| A 10 s (configurable) budget to say `ready` | Chat records, contacts, identity, keys |
| The ability to be removed and reinstalled | Network, storage, Tauri APIs, write-back |

The frame is `sandbox="allow-scripts"` — an opaque origin. `localStorage`, cookies, `'self'`
subresources and `fetch` all fail. Build everything into the one HTML file.

## 6. Test before you ask

```bash
npm test                # node --test over packages/**/*.test.mjs
npm run verify          # everything CI checks
```

`verify` catches the mistakes that are invisible at runtime: an extension claimed twice, an external
URL in the template, a `console.log` left in the bundle, a manifest field the host would reject.

Put logic that is hard to eyeball into a pure module and test it — geometry, parsing, byte handling.
Rendering itself is checked by screenshot; the harness is built for that.

## 7. Publish

```bash
npm run pack -- hello            # zip + sha256 + registry/index.json entry
npm run verify
git tag -a hello-v0.1.0
git push origin main --follow-tags
```

The tag starts `release.yml`, which rebuilds, refuses to publish if the index would change, and
uploads the asset the index points at. Full rules: [`SUBMIT.md`](SUBMIT.md).

## Common failures

| Symptom | Cause | Fix |
| --- | --- | --- |
| Panel spins forever, then "无响应" | Token not echoed — usually a hand-written `postMessage` | Use `definePreview`; do not report yourself |
| Blank flash, then content | `ready` sent before rendering | Await the render, or return a promise |
| "无响应" instead of a real error | Crash during module evaluation, before the token existed | `definePreview` holds it and flushes on arrival — call it at the top level, before other work |
| Styles missing | `<link href>` to a stylesheet | Inline it; the CSP is `default-src 'none'` |
| Fonts render as boxes | Font referenced by URL | Inline as base64, or use a system font stack |
| Plugin never runs | Extension claimed by another plugin | `npm run verify` lists the conflict |
| Install refused | `capabilities` non-empty, entry over 8 MiB, or id invalid | The message names the field |
