# dsh-terminal-appearance

右侧 Sidebar 终端使用内置 Nerd Font 符号字体渲染图标，并提供 12 套终端配色；在「设置 → 通用 → 终端外观」选择。插件页展示标题、说明与图标来自包内 `locale/*.json` 和 `icon.svg`。

## 更新说明

当前版本 `0.1.6` 随包附带 [CHANGELOG.md](CHANGELOG.md)，无运行时行为变更。`0.1.5` 的主要变更：

- 字体路由支持 ETag/304 与卸载清理；光标监听改为 buffer-first 并合并帧。
- 修复 `fonts.load()` 顺序、卸载竞态与 xterm 重试共享状态；新增 15 秒加载超时与跨标签页同步。
- 补齐 status key，启用 xterm v6 glyph 选项与 Nerd Font 私用区 `unicode-range`。

完整变更见 [CHANGELOG.md](CHANGELOG.md)。

## 资产

| 路径 | 说明 |
|---|---|
| `assets/SymbolsNerdFontMono-Regular.ttf` | 内置符号字体 |
| `assets/schemes.json` | 12 套配色 |
| `vendor/xterm.umd.js` | xterm v6 |
| `locale/en.json`、`locale/zh.json` | 插件展示元数据（`meta.title`、`meta.description`） |
| `icon.svg` | 插件图标 |

## 实现说明

- 插件控件（按钮、开关、图标）由 `src/client.js` 自持，不依赖 `@deepseek-ai/dsh-client-ui-primitives`；样式全部使用 `dta_` 前缀隔离。
- 样式表不在模块加载时注入，而是在插件 `apply()` 的 effect 中注册，并在卸载/HMR 清理时移除；重复注册会清掉同名的陈旧样式标签。
- 构建脚本把字体的 SHA-256 注入字体 URL（`?v=<sha256>`），因此字体内容变化后 URL 随之变化，可安全沿用长期 `immutable` 缓存；服务端同时返回 `ETag` 并响应 `If-None-Match`（`304 Not Modified`），卸载时清理内存缓存。
- 字体加载优化：`@font-face` 声明 Nerd Font 私用区 `unicode-range`；`document.fonts.load()` 在样式表注册后且仅当 `nerdFont: true` 时执行，组件卸载后不再触发刷新；多标签页通过 `storage` 事件同步外观设置。
- 渲染性能：`observeTerminalCursor` 优先读取 `terminal.buffer.active`（零 DOM 读/零回流，rAF 合并并脏值检查 CSS 变量），无 buffer 时回退 DOM `getComputedStyle`；`fitScreen` 对未变化的行列去重，`ResizeObserver` 触发的 `model.resize` 采用 60ms 尾随防抖；xterm v6 开启 `customGlyphs` 与 `rescaleOverlappingGlyphs`。
- xterm chunk 加载失败时终端区域显示本地化错误提示和「重试」按钮（15 秒超时兜底），而不是空白画面；`retry()` 不会重置已成功加载的共享模块。

## 构建

```bash
npm run build
```

生成 `lib/client.js` 与 `lib/client.xterm.js`。

## 安装

```bash
dsh plugin --profile web add dsh-terminal-appearance@0.1.6
```

宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名 `dsh-terminal-appearance`。

## 测试

以下命令只在源码仓库内可用；npm 发布包不包含 `test/`、`src/` 和 `scripts/`，包含生成好的 `lib/`、`assets/`、`locale/` 与 `icon.svg`。

```bash
npm test
```
