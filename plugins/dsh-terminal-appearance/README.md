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

安装 `dist/dsh-terminal-appearance-0.1.2.tgz`，或：

```bash
dsh plugin --profile web add dist/dsh-terminal-appearance-0.1.2.tgz
```

## 测试

```bash
npm test
```
