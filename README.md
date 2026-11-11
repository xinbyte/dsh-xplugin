# dsh-xplugin

DSH（DeepSeek Harness）自研插件集合。每个插件都是独立 bundle，可单独安装、单独升级。

| 插件 | 版本 | 功能 |
|---|---|---|
| dsh-content-guard | 0.5.0 | 发往模型 API 的内容审查；命中弹窗授权，默认一直等待人工确认 |
| dsh-ssh-key-guard | 0.4.0 | 向系统提示词注入 SSH 密钥安全规则（配置 -F 后提醒使用该路径与 ssh-agent socket） |
| dsh-terminal-appearance | 0.1.2 | 右侧终端 Nerd Font 图标与配色方案 |

## 安装

插件以在线包发布：<https://git.xinb.cc/xinb/-/packages>

在 DSH 侧边栏「插件」→「添加插件」→「安装第三方插件」填下载 URL；或宿主停止时：

```bash
dsh plugin --profile web add https://git.xinb.cc/api/packages/xinb/generic/dsh-content-guard/0.5.0/dsh-content-guard-0.5.0.tgz
dsh plugin --profile web add https://git.xinb.cc/api/packages/xinb/generic/dsh-ssh-key-guard/0.4.0/dsh-ssh-key-guard-0.4.0.tgz
dsh plugin --profile web add https://git.xinb.cc/api/packages/xinb/generic/dsh-terminal-appearance/0.1.2/dsh-terminal-appearance-0.1.2.tgz
```

## 源码构建

```bash
npm run build
npm test
npm run clean
```

产物在 `dist/`；发布用 `scripts/publish-packages.mjs`。

## 结构

```
scripts/    构建与发布脚本
plugins/    三个独立插件
```

## 许可

MIT。
