# dsh-ssh-key-guard

把 SSH 密钥安全规则注入每个 agent 的系统提示词（纯提示词）。规则文件为 `rules.md`，授权主机表从 `sshConfigPath` 的 `Host` 行解析。

启用插件时还会注册一个 runtime skill `ssh-agent-discovery`：它提供扫描本机正在运行的 ssh-agent、验证并提取可用 `SSH_AUTH_SOCK` 的脚本。插件停用后 skill 随之移除。

## 配置

| 项 | 默认 | 说明 |
|---|---|---|
| `allowedCommands` | `ssh`, `scp` | 允许的远程命令（`ssh` / `scp` / `sftp` 子集） |
| `forceConfigPath` | `''` | 允许的 `-F` 固定路径；空表示禁止 |
| `sshConfigPath` | `$HOME/.ssh/config` | 解析 Host 别名的配置文件 |
| `rulesPath` | 包内 `rules.md` | 规则模板文件 |

`allowedCommands` 与 `forceConfigPath` 可在插件详情页直接修改并实时生效。

### Skill：ssh-agent-discovery

插件启用时注册（不随 `-F` 配置开关变化）。内容为 `skills/ssh-agent-discovery.md`，模型在需要 SSH 认证时会按描述加载。它要求：

- 不直接相信 `SSH_AUTH_SOCK`（可能为空、属于别的会话或已失效），而是扫描正在运行的 ssh-agent；
- 用 `/proc/<pid>/comm` 找 `ssh-agent` 进程，从 `-a` 参数或 `/tmp/ssh-*/agent.<pid>` 取 socket，并兜底扫描常见 socket 目录；
- 用 `ssh-add -l` 丢弃输出、只看退出码地逐个验证，优先返回有可用身份的 socket；
- 把 socket 与远程命令放在同一次 `bash` 调用里（每次调用都是新 shell，单独 `export` 不会保留）；
- 只允许 `ssh-add -l` 探测，禁止其它 `ssh-add` 子命令、`ssh-keygen` 和读取密钥文件。

### 配置 `-F` 后注入的提醒

当 `forceConfigPath` 非空（即在插件详情页手动配置了 `-F` 路径）时，注入的规则除保留原有的
`-F` 白名单限制外，还会：

- 给出本次允许的每个命令带 `-F <路径>` 的完整写法，并要求**每次**远程访问都带上该固定路径；
- 提醒认证先加载 `ssh-agent-discovery` skill 扫描正在运行的 agent 并提取 socket，而不是假设 `SSH_AUTH_SOCK` 已设置；
- 要求同一次 `bash` 调用内使用 socket（或在命令前显式写 `SSH_AUTH_SOCK=<路径>`）；
- 明确禁止读取/复制/导出私钥，也禁止用 `-i`、`-o IdentityFile=` 代替；找不到 socket 或认证失败时停止并请用户在外处理。

`forceConfigPath` 留空（默认）时不注入 ssh-agent 提醒，`-F` 一律禁止；skill 仍然注册，模型可据其描述自行加载。

## 安装

```bash
# npm 官方源（首发后可用）
dsh plugin --profile web add dsh-ssh-key-guard@0.5.2

# 自建 Gitea 的 tarball
dsh plugin --profile web add https://git.ixinb.com/api/packages/xinb/generic/dsh-ssh-key-guard/0.5.2/dsh-ssh-key-guard-0.5.2.tgz
```

发布到 npm 官方源之前的安装方式见仓库根 README。

## 测试

以下测试命令只在源码仓库内可用；npm 发布包不包含 `test/`。

```bash
npm test
```
