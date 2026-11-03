# dsh-xplugin

DSH（DeepSeek Harness）自研插件集合。每个插件都是独立 bundle，可单独安装、单独升级。

| 插件 | 版本 | 功能 |
|---|---|---|
| dsh-content-guard | 0.3.2 | 发往模型 API 的内容审查 |
| dsh-ssh-key-guard | 0.3.3 | 向系统提示词注入 SSH 密钥安全规则 |
| dsh-terminal-appearance | 0.1.2 | 右侧终端 Nerd Font 图标与配色方案 |

## 构建与测试

```bash
npm run build
npm test
npm run clean
```

产物在 `dist/`：各插件 tarball 与 `manifest.json`。

## 安装

### 从 Gitea Packages

包页面：<https://git.xinb.cc/xinb/-/packages>（Gitea 的包按 owner 归属，不挂在仓库下）

| 插件 | 版本 | 下载 |
|---|---|---|
| dsh-content-guard | 0.3.2 | <https://git.xinb.cc/api/packages/xinb/generic/dsh-content-guard/0.3.2/dsh-content-guard-0.3.2.tgz> |
| dsh-ssh-key-guard | 0.3.3 | <https://git.xinb.cc/api/packages/xinb/generic/dsh-ssh-key-guard/0.3.3/dsh-ssh-key-guard-0.3.3.tgz> |
| dsh-terminal-appearance | 0.1.2 | <https://git.xinb.cc/api/packages/xinb/generic/dsh-terminal-appearance/0.1.2/dsh-terminal-appearance-0.1.2.tgz> |

下载 tgz 后，在 DSH 侧边栏「插件」→「添加插件」→「安装第三方插件」填 tgz 的绝对路径；或宿主停止时：

```bash
dsh plugin --profile web add /path/to/<name>-<version>.tgz
```

也可直接安装下载 URL：

```bash
dsh plugin --profile web add https://git.xinb.cc/api/packages/xinb/generic/dsh-content-guard/0.3.2/dsh-content-guard-0.3.2.tgz
```

### 从源码构建

```bash
npm run build
```

产物在 `dist/`，安装方式同上。

## 结构

```
scripts/    构建与发布脚本
plugins/    三个独立插件
```

## 许可

MIT。
