# Qbird 插件

[English](README.md) | **简体中文**

Qbird 的预览插件集合。插件负责一件事：把用户点开的那份附件渲染出来。

它不是一个独立的阅读器，也不打算成为阅读器。宿主（Qbird 主程序）在沙箱里给它一份文件的字节和一个文件名，它在面板里画出来，任务就结束了。没有路径、没有网络、没有账号、没有写回。

本仓库放着官方插件、插件 SDK、模板，以及插件市场读取的索引。协议本身不属于这里，它在主仓库：[`docs/PLUGIN.md`](https://github.com/TamKingsley/Qbird/blob/main/docs/PLUGIN.md) 与 [`docs/PLUGIN.schema.json`](https://github.com/TamKingsley/Qbird/blob/main/docs/PLUGIN.schema.json)。

## 现在有什么

### office-preview 0.3.0

| 格式 | 渲染方式 | 状态 |
| --- | --- | --- |
| `.docx` | docx-preview，按页排版 | 支持 |
| `.xlsx` / `.xls` | SheetJS 读表 + canvas 自绘网格 | 支持 |
| `.pptx` | — | 未支持 |
| `.doc` / `.ppt`（97-2003 二进制） | — | 未支持，提示另存为新格式 |

表格是自绘的，所以它有几个一般预览器没有的东西：

- **列标与行号**，满屏网格线，冻结首行首列跟着滚动走
- **键盘可用**：方向键、PageUp / PageDown、Home / End、`Ctrl` + 方向键跳到当前数据块末尾
- **选区与复制**：`Shift` + 方向键扩选，`Ctrl+A` 全选，`Ctrl+C` 按 Excel 的制表符格式复制，粘到表格里能直接分列
- **底部页签**切换工作表，50%–200% 缩放，大表按可视区渲染，五万行也不卡
- **跟随主题**：面板颜色来自宿主下发的 `--qb-*` 变量，切主题、切深浅色都会实时变

## 插件是怎么跑起来的

```
用户双击附件
      ↓
宿主按扩展名挑插件（多个插件抢同一扩展名时，按插件 id 字母序取第一个放行的）
      ↓
宿主把 zip 里的 preview.html 通过 qbird-plugin:// 送到一个
sandbox="allow-scripts" 的 iframe 里
      ↓
宿主 postMessage 一次：{ token, name, bytes, theme }
      ↓
插件渲染，回一条 qbird:ready 或 qbird:error
```

有几点是这个结构决定的，写插件时绕不开：

- **iframe 是不透明来源**。它读不到应用的样式表，里面的 `prefers-color-scheme` 反映的是 Windows，不是 Qbird。所以颜色只能走宿主下发的 `theme`，写死一套配色一定会跟主界面打架。
- **一次预览只汇报一次**。回错了就再也没有第二次机会，宿主只会等到超时报"无响应"。
- **它和主界面共用渲染进程**。一个长时间同步任务卡住的是整个应用，不只是这个面板。解析重的东西要么分片，要么想清楚这个代价。

## 开发一个新插件

需要 Node 22 以上。不需要装 CLI、不需要账号、运行时不联网。

```bash
git clone https://github.com/TamKingsley/Qbird-Plugins.git
cd Qbird-Plugins
npm install
npm run fixtures          # 生成测试用的样例文件
```

### 1. 从模板开始

```bash
cp -r templates/minimal-preview packages/hello
```

包目录名必须是插件 id 的最后一段：`org.qbird.hello` 放在 `packages/hello/`。

### 2. 写渲染逻辑

```js
import { definePreview } from "@qbird/plugin-sdk";

definePreview(({ name, extension, bytes, size }) => {
  document.getElementById("title").textContent = name;
  render(bytes);
});
```

按扩展名分派也行（宿主本来就是按扩展名分派的，这里只是少写一层 `if`）：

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

### 3. 在浏览器里看效果

```bash
npm run dev               # 写出 dev/harness.html
```

用它打开构建产物、喂一个样例文件，不用每次装进 Qbird 里试。`#文件名|scrollTop|zoom|palette|mode` 这一段 hash 可以直接定位到滚动位置、缩放和主题，方便截图对照。

### 4. 装进 Qbird 看真实效果

```bash
npm run build -- hello    # -> build/hello/
```

打开 Qbird：**设置 → 插件 → 从文件夹安装…**，选 `build/hello/`，然后点开任意一个 `.hello` 文件。

安装前会弹一段来源确认：插件能读你打开的那份文件、代码跑在本机、拿不到聊天记录和路径、但沙箱不限制 CPU 和内存。这段提示不是免责声明，是字面意思。

### 5. 打包与提交

```bash
npm test                  # node --test
npm run pack -- hello     # -> dist/hello-0.1.0.zip，同时写 registry 条目
npm run verify            # CI 跑的就是这个
```

## SDK

SDK 只做握手，不渲染任何东西。它解决三个"协议不会告诉你、但你一定会踩"的问题：

| 情况 | 写错了会怎样 | 作者看到的 |
| --- | --- | --- |
| 没把 token 回传 | 宿主判定"不是这个 frame"，丢掉 |
| 首帧之后才发 `ready` | 骨架屏被拆掉，露出空白面板 | 一闪的白屏 |
| 字节到达前就崩了 | 还没有 token，报不出去 | 20 秒后"无响应" |

`definePreview` 把这三件都处理了。

### 拿到的上下文

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `name` | `string` | 只有文件名，没有路径——宿主也没有路径可给 |
| `extension` | `string` | 小写、不带点，文件名没有扩展名时是 `""` |
| `bytes` | `Uint8Array` | 一份副本，改它不影响别人 |
| `size` | `number` | `bytes.byteLength` |
| `theme` | `object \| null` | 宿主配色；旧版宿主为 `null` |

### 主题

宿主把已解析的颜色随握手一起发过来，SDK 挂成 CSS 变量：

```
--qb-bg  --qb-surface  --qb-surface-warm  --qb-surface-sunken  --qb-surface-hover
--qb-line  --qb-text  --qb-text-2  --qb-text-3
--qb-accent  --qb-accent-soft  --qb-accent-wash  --qb-accent-tint  --qb-on-accent  --qb-focus-ring
```

每个颜色都要带兜底值——发不发主题是宿主的决定，不是插件的：

```css
body { background: var(--qb-bg, #f6efe6); color: var(--qb-text, #4a3d34); }
```

`data-qb-mode="light|dark"` 和 `color-scheme` 也会设上，原生滚动条跟着变。切主题或切深浅色时，宿主会用同一个 token 补发 `qbird:theme`；canvas 这类不走 CSS 的绘制要自己监听重绘：

```js
import { onTheme } from "@qbird/plugin-sdk";

onTheme(() => {
  colors = readColors();   // 重新读一遍 CSS 变量
  paint();
});
```

`office-preview` 的表格就是参考写法：每次绘制前重读变量，而不是启动时抓一次。

### 行为约定

- 返回 Promise 会让宿主继续等，settle 之后才发 `qbird:ready`。
- 抛出异常或 reject，SDK 会带着你的文案发 `qbird:error`（截断到 400 字）。这句话是用户唯一能看到的信息，写成人话。
- 一次预览只汇报一次，宿主会忽略第二次。
- `definePreview` 返回 `{ ready }`，第一次预览结束后 resolve，测试用。

### 安装 SDK

仓库内不需要安装，构建时已经别名到 `sdk/src/index.js`。仓库外两种方式：

```bash
npm install file:../Qbird-Plugins/sdk
```

或者直接把 `sdk/src/index.js` 拷进你的项目——它约 120 行、零依赖，这个文件就是 SDK 的全部。它还没有发布到 npm。

## 目录结构

```
packages/<name>/            一个插件：plugin.json、preview.template.html、src/、test/
sdk/                        @qbird/plugin-sdk，只做握手
templates/minimal-preview/  从它复制开始写
scripts/                    build（打包成一个 HTML）· pack（zip + 摘要 + 索引）· verify（CI 门）
registry/index.json         插件市场读的索引，生成物，不要手改
fixtures/                   样例文件，全部虚构
docs/                       入门与提交规范
```

## 发版

改完某个包，只动那一个：

```bash
# 改 packages/<name>/src/*，并把 plugin.json 的 version 加一
npm test
npm run pack -- <name>
npm run verify
git commit -am "feat(<name>): ..."
git tag -a <name>-v<version>     # 例如 office-preview-v0.3.0
git push origin main --follow-tags
```

打 tag 之后 CI 会重新构建、核对打包结果与索引里记录的摘要是否一致（不一致说明打包不可重现，直接失败）、把 zip 传成 Release 资产。`registry/index.json` 里那条 `download` 地址就是它，所以 **tag 必须先存在**，索引才不会指向 404。

版本号一定要先改：tag 和 `plugin.json` 对不上，workflow 会拒绝发布。

## 命令

| 命令 | 作用 |
| --- | --- |
| `npm run build [名称…]` | esbuild 打成单文件 HTML，内联依赖，顺带写第三方许可 |
| `npm run pack [名称…]` | 构建 + 可重现的 zip + sha256 + 索引条目 |
| `npm test` | 跑 `packages/**/*.test.mjs` |
| `npm run verify` | 构建后校验清单、产物与索引（CI 门） |
| `npm run fixtures` | 重新生成样例文件 |
| `npm run dev` | 写出 `dev/harness.html`，在普通浏览器里打开构建产物 |

## 硬约束

- `api: 1`、`runtime: "sandbox-iframe"`、`capabilities: []`，其他一律装不上。
- 单个 HTML 入口不超过 8 MiB。不能联网、不能用 worker、不能 `eval`；脚本、样式、图片、字体必须内联或 `data:`。
- 只读。插件拿到字节和文件名，没有路径、没有身份、没有数据库、不能写回。
- 和主界面共用渲染进程，长同步任务卡的是整个应用。

## 索引与插件市场

客户端只读 `registry/index.json`，格式见 [`registry/index.schema.json`](registry/index.schema.json)。两条最重要的规则：

- **扩展名在全索引内唯一**。两个插件都声明 `.docx`，其中一个会静默地永远不运行。`verify` 会拦。
- **`tier` 区分官方与收录**。`official` 表示由本仓库维护；`community` 表示只审过清单、没审过代码。两者不要混。

社区插件放在各自的仓库，只往这里加一条索引，流程见 [`docs/SUBMIT.md`](docs/SUBMIT.md)。

## 许可

本仓库自身代码是 MIT（`LICENSE`，© 2026 Tam）。

每次构建都会把 `THIRD_PARTY_LICENSES.md` 和 `LICENSES/` 写进产物，内容取自 esbuild 实际内联的东西，不是手维护的清单，所以不会漏。`office-preview` 用到：

| 包 | 版本 | 协议 | 用途 |
| --- | --- | --- | --- |
| docx-preview | 0.3.7 | Apache-2.0 | 渲染 OOXML 文档 |
| xlsx（SheetJS CE） | 0.18.5 | Apache-2.0 | 读工作簿 |
| jszip | 3.10.2 | MIT（或 GPL-3.0-or-later） | zip 容器，按 MIT 使用 |

三个都是宽松协议，没有 copyleft，不会要求本仓库或 Qbird 本体换协议。Apache-2.0 要求的三件事都已经做到：保留协议文本（随包发在 `LICENSES/`）、保留 `NOTICE`（这三个都没有）、声明文件被修改过（生成的声明里写了被打包压缩）。

本仓库没有任何东西被链接进 Qbird 的二进制：插件是用户自己装的 zip，主仓库里没有任何第三方预览代码。
