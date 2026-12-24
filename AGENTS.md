# AGENTS.md

本仓库的通用 Agent 协作约定。与具体机器、内网地址、私有路径或令牌位置相关的配置请放在本地 `.gitignore` 忽略的 `AGENTS.local.md` 中，**不要提交到仓库**。

## 常用命令

```bash
npm run check   # 版本一致性与敏感信息泄露扫描
npm run build   # 构建全部插件并生成 dist/*.tgz 与 dist/manifest.json
npm test        # 构建 + 运行全部插件测试 + 打包校验
npm run clean   # 清理 dist/、构建生成物与宿主模块临时软链
```

## 安全约定

- 禁止读取、打印、转述或提交 `~/.ssh/` 下任何私钥/配置文件；`ssh-add -l` 如需探测必须丢弃输出、仅检查退出码。
- 涉及 SSH/SCP/SFTP 时严格遵守当前会话注入的 `dsh-ssh-key-guard` 规则（授权主机别名、`-F` 白名单）。
- 发布或 API 访问所需令牌只通过环境变量注入当前命令（如 `NPM_TOKEN`、`GITEA_TOKEN`），禁止写入仓库、日志或对话回复。
- 提交前先运行 `npm run check` 与 `git diff` 自查；不要强推 `main`。

## 本地覆盖

如所在环境需要自定义 SSH 配置路径、私有 Gitea 实例、agent 发现策略或发布方式，请在仓库根目录创建 `AGENTS.local.md`（已被 `.gitignore` 忽略）。建议至少包含以下占位字段（按本机实际填写，勿提交到 git）：

```markdown
# AGENTS.local.md（仅本地保存，已被 .gitignore 忽略）
- 仓库本地路径：<path-to-repo>
- SSH 配置（`-F` 固定路径）：<path-to-ssh-config>
- 授权主机别名：<alias-1>, <alias-2>
- ssh-agent socket 发现方式：先查 `$SSH_AUTH_SOCK`，否则参考 `dsh-ssh-key-guard` 的 `ssh-agent-discovery` skill
- Gitea 规范域名与包发布令牌来源：https://<gitea-host>（通过环境变量 `GITEA_TOKEN` 注入）
- DSH profile 目录与权限说明：<path-to-dsh-profile>
```
