# dsh-xplugin

DSH（DeepSeek Harness）自研插件集合。每个插件都是独立 bundle，可单独安装、单独升级。

| 插件 | 版本 | 功能 |
|---|---|---|
| dsh-content-guard | 0.5.2 | 发往模型 API 的内容审查；命中弹窗授权，默认一直等待人工确认 |
| dsh-gitea-cli | 0.1.1 | 注入官方 gt Skill（含 references），包内自带 gt 2.1.0 二进制（Linux amd64，免自行安装） |
| dsh-ssh-key-guard | 0.5.2 | 向系统提示词注入 SSH 密钥安全规则；启用时注册 ssh-agent-discovery skill，扫描运行中的 ssh-agent 并提取 socket（配置 -F 后提醒使用） |
| dsh-terminal-appearance | 0.1.3 | 右侧终端 Nerd Font 图标与配色方案 |

## 安装

插件有两条在线发布通道：npm 官方源（`registry.npmjs.org`，首次发布说明见
[docs/npm-publish.md](docs/npm-publish.md)）与自建 Gitea（<https://git.ixinb.com/xinb/-/packages>，公开可读，Generic + npm）。
在 npm 官方源完成首发之前，请使用下面的自建 Gitea 或直接 URL 安装。

### npm 官方源（公网，默认源；首发后可用）

```bash
dsh plugin --profile web add dsh-content-guard@0.5.2 dsh-gitea-cli@0.1.1 dsh-ssh-key-guard@0.5.2 dsh-terminal-appearance@0.1.3
```

- 包名不带 scope，与 Gitea 上的包名一致；npm 官方源是 DSH 的默认注册表，
  不需要额外插件，注册表安装的包也会参与更新检查。
- `dsh-gitea-cli` 仅支持 Linux x64（包声明了 `os: linux`、`cpu: x64`），其它平台请跳过它。
- 发布方法见 [docs/npm-publish.md](docs/npm-publish.md)。

### 自建 Gitea：直接 URL 安装（不参与更新检查）

在 DSH 侧边栏「插件」→「添加插件」→「安装第三方插件」填下载 URL；或宿主停止时：

```bash
dsh plugin --profile web add https://git.ixinb.com/api/packages/xinb/generic/dsh-content-guard/0.5.2/dsh-content-guard-0.5.2.tgz
dsh plugin --profile web add https://git.ixinb.com/api/packages/xinb/generic/dsh-gitea-cli/0.1.1/dsh-gitea-cli-0.1.1.tgz
dsh plugin --profile web add https://git.ixinb.com/api/packages/xinb/generic/dsh-ssh-key-guard/0.5.2/dsh-ssh-key-guard-0.5.2.tgz
dsh plugin --profile web add https://git.ixinb.com/api/packages/xinb/generic/dsh-terminal-appearance/0.1.3/dsh-terminal-appearance-0.1.3.tgz
```

安装 `dsh-gitea-cli` 后，DSH 会注册官方 `gt` skill；首次使用需要先登录 Gitea，或设置
`GITEA_TOKEN` 与 `GITEA_CLI_HOST`。登录和用法见
[plugins/dsh-gitea-cli/README.md](plugins/dsh-gitea-cli/README.md)。

## 更新

- 按注册表包名安装的插件（npm 官方源）：打开 / 刷新插件页即自动检查新版本，显示「可更新」后点「更新到 x.y.z」执行（HMR 下先卸载再安装，失败回滚）。
- 直接用 tarball URL 安装的插件（自建 Gitea）不参与检查，需要更新时重新执行 `dsh plugin --profile web add <新 tarball URL>`。

## 源码构建

```bash
npm run build
npm test
npm run clean
```

产物在 `dist/`；发布用 `scripts/publish-packages.mjs`（Gitea）与
`scripts/publish-npmjs.mjs`（npm 官方源）：

```bash
# npm 官方源
node scripts/publish-npmjs.mjs --dry-run
export NPM_TOKEN=<npm 访问令牌>   # 或先 npm login
node scripts/publish-npmjs.mjs

# 自建 Gitea 源
export GITEA_TOKEN=<有 package 读写权限的令牌>
node scripts/publish-packages.mjs --type both --scope none
```

- 两个脚本都发布 `dist/` 里的 tarball，互不影响；npm 官方源不重写包名。
- `--type both` 同时发布 Generic（tarball URL 安装用）与 npm（注册表安装 / 更新检查用）。
- **必须带 `--scope none`**：npm 包名要与 bundle `cordis.patch.yml` 里的模块名一致，加 scope 后 DSH 无法按名字解析 bundle。
- npm 官方源的账号准备、2FA、版本规则见 [docs/npm-publish.md](docs/npm-publish.md)。

## 结构

```
scripts/    构建与发布脚本
docs/       发布指南等文档
plugins/    四个独立插件
```

## 许可

MIT。
