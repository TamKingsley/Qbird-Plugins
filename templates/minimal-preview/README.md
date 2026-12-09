# minimal-preview

A working plugin in five files. Copy it, rename it, replace the renderer.

```bash
cp -r templates/minimal-preview packages/hello
npm run build -- hello
npm run pack -- hello
```

Then install `build/hello/` in Qbird (**设置 → 插件 → 从文件夹安装…**) and open any
`.hello` file — the plugin claims that extension, so any file renamed to `*.hello` will do.

## What to change

| File | Change |
| --- | --- |
| `plugin.json` | `id`: keep the `org.qbird.` prefix only if it is published here. Otherwise use `io.github.<your-handle>.<name>`. `name`, `contributes.preview[].extensions`. |
| `preview.template.html` | Your markup. Keep `<!--BUNDLE-->`: the build inlines the script there. Keep it a single file — no `<script src>`, no `<link href>`, no fonts from outside. |
| `src/main.js` | Your renderer. The map keys must match your extensions. |
| `package.json` | `description` becomes the marketplace summary; `license` is required. |
| `test/` | Add `something.test.mjs` for logic that is hard to eyeball. `npm test` picks it up. |

## Rules that will silently break a preview

- **One HTML file.** The frame is sandboxed into an opaque origin, so `'self'` never matches a
  subresource. Everything is inlined by the build; anything else fails to load with no console
  to read.
- **No network.** The response CSP is `default-src 'none'`, and there is no `fetch` escape hatch.
  Inline images as `data:`; inline fonts as base64.
- **Never `postMessage` to the host yourself.** `definePreview` owns the handshake. A second
  report with a made-up token is ignored, which looks exactly like a hang.
- **Do not touch `window.onerror`.** It is already handled; overwriting it loses crash reporting.
- **Keep it under 8 MiB.** The entry limit is enforced at install.
