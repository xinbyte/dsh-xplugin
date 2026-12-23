# dsh-terminal-appearance

右侧 Sidebar 终端使用内置 Nerd Font 符号字体渲染图标，并提供 12 套终端配色；在「设置 → 通用 → 终端外观」选择。插件页展示标题、说明与图标来自包内 `locale/*.json` 和 `icon.svg`。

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
- 构建脚本把字体的 SHA-256 注入字体 URL（`?v=<sha256>`），因此字体内容变化后 URL 随之变化，可安全沿用长期 `immutable` 缓存；宿主路由按 pathname 匹配，忽略 query 仍能取到文件。
- xterm chunk 加载失败时终端区域显示本地化错误提示和「重试」按钮，而不是空白画面。

## 构建

```bash
npm run build
```

生成 `lib/client.js` 与 `lib/client.xterm.js`。

## 安装

```bash
dsh plugin --profile web add dsh-terminal-appearance@0.1.4
```

宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名 `dsh-terminal-appearance`。

## 测试

以下命令只在源码仓库内可用；npm 发布包不包含 `test/`、`src/` 和 `scripts/`，包含生成好的 `lib/`、`assets/`、`locale/` 与 `icon.svg`。

```bash
npm test
```
