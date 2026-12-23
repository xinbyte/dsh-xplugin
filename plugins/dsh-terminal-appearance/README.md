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
# npm 官方源（首发后可用）
dsh plugin --profile web add dsh-terminal-appearance@0.1.3

# 自建 Gitea 的 tarball
dsh plugin --profile web add https://git.ixinb.com/api/packages/xinb/generic/dsh-terminal-appearance/0.1.3/dsh-terminal-appearance-0.1.3.tgz
```

发布到 npm 官方源之前的安装方式见仓库根 README。

## 测试

以下命令只在源码仓库内可用；npm 发布包不包含 `test/`、`src/` 和 `scripts/`，只包含生成好的 `lib/`。

```bash
npm test
```
