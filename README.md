# dsh-xplugin

DSH（DeepSeek Harness）自研插件集合。每个插件都是独立 bundle，可单独安装、单独升级。
插件介绍与文档见 <https://sinkagi.com/>，各插件独立页见下表。
仓库公开地址：<https://github.com/xinbyte/dsh-xplugin>（日常开发在自建 Gitea 进行，GitHub 为同步镜像）。

| 插件 | 版本 | 功能 |
|---|---|---|
| [dsh-content-guard](https://sinkagi.com/zh/dsh-content-guard/) | 0.7.0 | 发往模型 API 的内容审查；支持无感自动脱敏（redact）、辅助请求防护、中国生态凭证检测与快速预过滤 |
| [dsh-gitea-cli](https://sinkagi.com/zh/dsh-gitea-cli/) | 0.2.0 | 注入官方 gt Skill（含构建期元数据缓存），自带 gt 2.1.0 与无感安全带 shim（防交互/误删、长输出落盘防撑爆） |
| [dsh-ssh-key-guard](https://sinkagi.com/zh/dsh-ssh-key-guard/) | 0.7.0 | 以 ssh_config 为中心的 SSH 密钥安全指引；内置纯 Node 的 ssh-agent / gpg-agent 探活与常驻固定 symlink，精简规则与原生加固卡片 |
| [dsh-terminal-appearance](https://sinkagi.com/zh/dsh-terminal-appearance/) | 0.2.0 | 右侧终端 WOFF2 Nerd Font 图标（体积减半）、明暗配对配色、对比度/光标/行高定制、URL 链接/搜索与实时预览 |
| [ic-skills](https://sinkagi.com/zh/ic-skills/) | 1.2.1 | 单 npm 包多 Agent 插件化封装：13 个数字 IC 前端 Skill，原生兼容 Agent Plugins 1.1.0（Cursor/Codex/Antigravity/VS Code）、Claude Code、OpenCode v2 与 DSH |

各插件的完整版本变更记录见对应 `plugins/<name>/CHANGELOG.md`，并随 npm 包附带。

## 安装

插件发布在 npm 官方源（`registry.npmjs.org`，DSH 默认注册表），按包名安装即可：

```bash
dsh plugin --profile web add dsh-content-guard@0.7.0 dsh-gitea-cli@0.2.0 dsh-ssh-key-guard@0.7.0 dsh-terminal-appearance@0.2.0 ic-skills@1.2.1
```

- 包名不带 scope，直接使用 npm 包名；按注册表包名安装的插件会参与更新检查。
- `dsh-gitea-cli` 仅支持 Linux x64（包声明了 `os: linux`、`cpu: x64`），其它平台请跳过它。
- 宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名安装。
- 发布方法见 [docs/npm-publish.md](docs/npm-publish.md)。

安装 `dsh-gitea-cli` 后，DSH 会注册官方 `gt` skill；首次使用需要先登录 Gitea，或设置
`GITEA_TOKEN` 与 `GITEA_CLI_HOST`。登录和用法见
[plugins/dsh-gitea-cli/README.md](plugins/dsh-gitea-cli/README.md)。

## 更新

- 按 npm 包名安装的插件：打开 / 刷新插件页即自动检查新版本，显示「可更新」后点「更新到 x.y.z」执行（HMR 下先卸载再安装，失败回滚）。

## 源码构建

```bash
npm run build
npm test
npm run clean
```

产物在 `dist/`；发布到 npm 用 `scripts/publish-npmjs.mjs`：

```bash
node scripts/publish-npmjs.mjs --dry-run
export NPM_TOKEN=<npm 访问令牌>   # 或先 npm login
node scripts/publish-npmjs.mjs
```

- 脚本发布 `dist/` 里的 tarball，不重写包名。
- npm 官方源的账号准备、2FA、版本规则见 [docs/npm-publish.md](docs/npm-publish.md)。
- 历史：`scripts/publish-packages.mjs` 仍保留用于旧的自建 Gitea 包，不再作为默认安装/发布流程。

## 结构

```
scripts/    构建与发布脚本
docs/       发布指南等文档
plugins/    五个独立插件
```

## 许可

MIT。
