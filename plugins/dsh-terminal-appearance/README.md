# dsh-terminal-appearance

右侧 Sidebar 终端使用内置 Nerd Font 符号字体渲染图标，并提供 12 套终端配色；在「设置 → 通用 → 终端外观」选择。

## 资产

| 路径 | 说明 |
|---|---|
| `assets/SymbolsNerdFontMono-Regular.ttf` | 内置符号字体 |
| `assets/schemes.json` | 12 套配色 |
| `vendor/xterm.umd.js` | xterm v6 |

## 构建

```bash
npm run build
```

生成 `lib/client.js` 与 `lib/client.xterm.js`。

## 安装

```bash
dsh plugin --profile web add dsh-terminal-appearance@0.1.3
```

宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名 `dsh-terminal-appearance`。

## 测试

以下命令只在源码仓库内可用；npm 发布包不包含 `test/`、`src/` 和 `scripts/`，只包含生成好的 `lib/`。

```bash
npm test
```
