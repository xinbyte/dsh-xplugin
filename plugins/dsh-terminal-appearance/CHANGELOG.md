# 更新日志

本文件记录 `dsh-terminal-appearance` 的版本变更。更早的版本未维护变更日志。

## [0.2.0] - 2026-12-24

### 新增

- 内置 Nerd Font 字体由 TTF 无损转换为 **WOFF2**（保留全部 `cmap` 码位，体积显著下降），路由切换为 `font/woff2`。
- 新增明暗双轨自动配色（`auto` 模式下可分别为浅色/深色界面指定配色）、可配置对比度开关（`highContrast`：精选主题默认 `1` 忠实还原原版配色，开启后切至 `4.5`）、光标形态（`block`/`bar`/`underline`）、闪烁开关与行高（`1.0`–`1.6`）。
- 基于 xterm v6 原生 `registerLinkProvider` 支持 `Ctrl/Cmd+Click` 打开 `http(s)://` 链接；新增轻量终端内搜索条（`Ctrl/Cmd+Shift+F`，支持上下跳转与匹配计数）。
- 设置页升级为实时渲染的迷你终端预览卡片（展示提示符、Nerd 图标、ANSI 彩字、diff 与当前光标样式）。

### 修复与优化

- 修复运行时从 `nerdFont: false` 动态切换回 `true` 时未重新加载并刷新字形图集的问题，移除 `fontFamily` 临时拼接 hack。
- `proposeDimensions` 在缺少 `_core._renderService.dimensions` 时优雅回退至 `.xterm-char-measure-element` 测量。
- 跨标签页 `storage` 同步覆盖全部新增外观字段，并保持与旧版 `{ scheme, nerdFont }` 存储格式向后兼容。

## [0.1.6] - 2026-12-24

### 文档

- 随包附带本更新日志，并在 README 增加“更新说明”入口。
- 无运行时行为变更。

## [0.1.5] - 2026-12-24

### 新增与优化

- 字体路由增加 `ETag`/`If-None-Match`（304）响应并在卸载时清理缓存；`@font-face` 声明 Nerd Font 私用区 `unicode-range`。
- 光标监听优先读取 `terminal.buffer.active`（rAF 合并、CSS 变量脏值检查，保留 DOM 回退）；`fitScreen` 对未变化尺寸去重；`ResizeObserver` 触发的模型尺寸更新采用 60ms 尾随防抖。
- xterm v6 启用 `customGlyphs` 与 `rescaleOverlappingGlyphs`；`pack` 声明的字体 URL 继续带内容哈希。
- 修复 `fonts.load()` 早于样式注册、组件卸载后的字体回调竞态；`useXterm.retry()` 不再重置已加载共享模块并增加 15 秒超时；`statusChildren` 补齐 React key。
- 支持跨标签页 `storage` 同步；插件宿主模块导出 `name`。

## [0.1.4] - 2026-12-23

### 修复

- 移除客户端对 `@deepseek-ai/dsh-client-ui-primitives` 的直接依赖，自持按钮/开关/图标控件。
- 样式改由 `apply()` 的 effect 注册并在卸载/HMR 时清理；字体 URL 注入内容哈希避免 immutable 缓存失效问题。
- xterm chunk 加载失败时显示本地化错误与重试入口；对 xterm 私有字段与 DOM 选择器做防御性降级。
- 补齐 `locale/*.json` 与 `icon.svg`，扩展验证测试。
