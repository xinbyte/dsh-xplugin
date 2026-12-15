# dsh-xplugin

DSH（DeepSeek Harness）自研插件集合。每个插件都是独立 bundle，可单独安装、单独升级。

| 插件 | 版本 | 功能 |
|---|---|---|
| dsh-content-guard | 0.5.1 | 发往模型 API 的内容审查；命中弹窗授权，默认一直等待人工确认 |
| dsh-ssh-key-guard | 0.5.1 | 向系统提示词注入 SSH 密钥安全规则；启用时注册 ssh-agent-discovery skill，扫描运行中的 ssh-agent 并提取 socket（配置 -F 后提醒使用） |
| dsh-terminal-appearance | 0.1.2 | 右侧终端 Nerd Font 图标与配色方案 |
| dsh-npm-registries | 0.5.2 | 为插件管理器提供第三方 npm 注册表支持：本地聚合代理，源地址与「官方优先 / 自定义优先」可在插件页配置，并补全 Gitea packument 缺失的 dsh 元数据 |

## 安装

插件有两条在线发布通道：npm 官方源（`registry.npmjs.org`，首次发布说明见
[docs/npm-publish.md](docs/npm-publish.md)）与内网 Gitea（<https://git.xinb.cc/xinb/-/packages>，Generic + npm）。
在 npm 官方源完成首发之前，请使用下面的内网 Gitea 或直接 URL 安装。

### npm 官方源（公网，默认源；首发后可用）

```bash
dsh plugin --profile web add dsh-content-guard@0.5.1 dsh-ssh-key-guard@0.5.1 dsh-terminal-appearance@0.1.2
```

- 包名不带 scope，与 Gitea 上的包名一致；npm 官方源是 DSH 的默认注册表，
  不需要额外插件，注册表安装的包也会参与更新检查。
- 发布方法见 [docs/npm-publish.md](docs/npm-publish.md)。
- 如果同时启用了 `dsh-npm-registries`，它默认「自定义源优先」且 `match` 覆盖
  这些 `dsh-*` 包名；公网使用前请在插件页把优先级改成「npm 官方源优先」
  （或清空自定义源 / 缩小 `match`），详见该文档第 6 节。

### 内网 Gitea：注册表安装（可自动检查更新）

先装注册表代理插件，再把其它插件按包名从 Gitea npm 安装：

```bash
dsh plugin --profile web add https://git.xinb.cc/api/packages/xinb/generic/dsh-npm-registries/0.5.2/dsh-npm-registries-0.5.2.tgz
dsh plugin --profile web add dsh-content-guard@0.5.1 dsh-ssh-key-guard@0.5.1 dsh-terminal-appearance@0.1.2
```

- Gitea npm 包名**不带 scope**（是 `dsh-content-guard`，不是 `@xinb/dsh-content-guard`）。
- 宿主停止时用上面的 CLI；宿主运行中可在侧边栏「插件」→「添加插件」里操作（安装源选默认即可，代理由 `dsh-npm-registries` 提供）。
- `dsh-npm-registries` 本身以 tarball URL 安装（它的代理要先跑起来），其余插件按注册表包名安装后才会出现在「可更新」检查里。

### 直接 URL 安装（不参与更新检查）

在 DSH 侧边栏「插件」→「添加插件」→「安装第三方插件」填下载 URL；或宿主停止时：

```bash
dsh plugin --profile web add https://git.xinb.cc/api/packages/xinb/generic/dsh-content-guard/0.5.1/dsh-content-guard-0.5.1.tgz
dsh plugin --profile web add https://git.xinb.cc/api/packages/xinb/generic/dsh-ssh-key-guard/0.5.1/dsh-ssh-key-guard-0.5.1.tgz
dsh plugin --profile web add https://git.xinb.cc/api/packages/xinb/generic/dsh-terminal-appearance/0.1.2/dsh-terminal-appearance-0.1.2.tgz
```

## 更新

- 按注册表包名安装的插件：打开 / 刷新插件页即自动检查新版本，显示「可更新」后点「更新到 x.y.z」执行（HMR 下先卸载再安装，失败回滚）。npm 官方源与内网 Gitea 的表现一致。
- 直接用 tarball URL 安装的插件不参与检查，需要卸载后重新安装新 URL。
- 走内网 Gitea 时，更新检查依赖 `dsh-npm-registries`（它提供本地注册表代理并把 `plugin-manager` 的注册表指向代理，源地址与优先级可在插件页配置）；npm 官方源不需要它。停用该插件前，先把注册表安装的依赖换回 URL 安装，否则 pnpm 的 lockfile 元数据校验会失败。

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

# Gitea 内网源
export GITEA_TOKEN=<有 package 读写权限的令牌>
node scripts/publish-packages.mjs --type both --scope none
```

- 两个脚本都发布 `dist/` 里的 tarball，互不影响；npm 官方源不重写包名。
- `--type both` 同时发布 Generic（tarball URL 安装用）与 npm（注册表安装 / 更新检查用）。
- **必须带 `--scope none`**：npm 包名要与 bundle `cordis.patch.yml` 里的模块名一致，加 scope 后 DSH 无法按名字解析 bundle。
- npm 官方源的账号准备、2FA、版本规则与 `dsh-npm-registries` 路由冲突见 [docs/npm-publish.md](docs/npm-publish.md)。

## 结构

```
scripts/    构建与发布脚本
docs/       发布指南等文档
plugins/    四个独立插件
```

## 许可

MIT。
