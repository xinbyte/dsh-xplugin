# dsh-terminal-appearance

右侧 Sidebar 终端使用内置 Nerd Font 符号字体渲染图标，并提供 12 套终端配色；在「设置 → 通用 → 终端外观」选择。插件页展示标题、说明与图标来自包内 `locale/*.json` 和 `icon.svg`。

## 更新说明

当前版本 `0.2.0` 将内置 Nerd Font 字体转为 **WOFF2** 大幅瘦身，新增明暗双轨自动配色、可配置高对比度开关（精选主题默认 `1` 还原原色）、光标形态/闪烁/行高、`Ctrl/Cmd+Click` 链接点击、终端内搜索条（`Ctrl/Cmd+Shift+F`）以及实时迷你终端预览卡片，并修复动态开启 `nerdFont` 时的字形刷新问题。完整变更见 [CHANGELOG.md](CHANGELOG.md)。

## 资产

| 路径 | 说明 |
|---|---|
| `assets/SymbolsNerdFontMono-Regular.woff2` | 内置符号字体（WOFF2 压缩） |
| `assets/schemes.json` | 12 套配色 |
| `vendor/xterm.umd.js` | xterm v6 |
| `locale/en.json`、`locale/zh.json` | 插件展示元数据（`meta.title`、`meta.description`） |
| `icon.svg` | 插件图标 |

## 实现说明

- 插件控件（按钮、开关、图标、搜索条）由 `src/client.js` 自持，不依赖 `@deepseek-ai/dsh-client-ui-primitives`；样式全部使用 `dta_` 前缀隔离。
- 样式表不在模块加载时注入，而是在插件 `apply()` 的 effect 中注册，并在卸载/HMR 清理时移除；重复注册会清掉同名的陈旧样式标签。
- 构建脚本把 WOFF2 字体的 SHA-256 注入字体 URL（`?v=<sha256>`），可安全沿用长期 `immutable` 缓存；服务端返回 `font/woff2` + `ETag`（支持 `304 Not Modified`），卸载时清理内存缓存。
- 字体加载优化：`@font-face` 声明 Nerd Font 私用区 `unicode-range`；开启（或运行时动态切回）`nerdFont` 时调用 `document.fonts.load()` 并触发 `clearTextureAtlas()` / `refresh()`；多标签页通过 `storage` 事件同步全部外观字段（向后兼容旧版存储格式）。
- 视觉与交互：`auto` 模式支持分别指定浅色/深色配色；精选主题默认 `minimumContrastRatio: 1` 忠实还原原版色彩（可开「高对比度」切回 `4.5`）；支持光标形态（`block`/`bar`/`underline`）、闪烁开关、行高（`1.0`–`1.3`）、原生 `registerLinkProvider`（`Ctrl/Cmd+Click` 打开 `http(s)://` 链接）及轻量搜索条（`Ctrl/Cmd+Shift+F`）。
- 渲染性能：`observeTerminalCursor` 优先读取 `terminal.buffer.active`（零 DOM 读/零回流，rAF 合并并脏值检查 CSS 变量）；`proposeDimensions` 支持 `.xterm-char-measure-element` 测量回退；`fitScreen` 对未变化尺寸去重，`ResizeObserver` 触发的 `model.resize` 采用 60ms 尾随防抖。
- xterm chunk 加载失败时终端区域显示本地化错误提示和「重试」按钮（15 秒超时兜底），而不是空白画面。

## 构建

```bash
npm run build
```

生成 `lib/client.js` 与 `lib/client.xterm.js`。

## 安装

```bash
dsh plugin --profile web add dsh-terminal-appearance@0.2.0
```

宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名 `dsh-terminal-appearance`。

## 测试

以下命令只在源码仓库内可用；npm 发布包不包含 `test/`、`src/` 和 `scripts/`，包含生成好的 `lib/`、`assets/`、`locale/` 与 `icon.svg`。

```bash
npm test
```
