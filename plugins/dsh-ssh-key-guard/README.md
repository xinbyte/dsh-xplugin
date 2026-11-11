# dsh-ssh-key-guard

把 SSH 密钥安全规则注入每个 agent 的系统提示词（纯提示词）。规则文件为 `rules.md`，授权主机表从 `sshConfigPath` 的 `Host` 行解析。

## 配置

| 项 | 默认 | 说明 |
|---|---|---|
| `allowedCommands` | `ssh`, `scp` | 允许的远程命令（`ssh` / `scp` / `sftp` 子集） |
| `forceConfigPath` | `''` | 允许的 `-F` 固定路径；空表示禁止 |
| `sshConfigPath` | `$HOME/.ssh/config` | 解析 Host 别名的配置文件 |
| `rulesPath` | 包内 `rules.md` | 规则模板文件 |

`allowedCommands` 与 `forceConfigPath` 可在插件详情页直接修改并实时生效。

### 配置 `-F` 后注入的提醒

当 `forceConfigPath` 非空（即在插件详情页手动配置了 `-F` 路径）时，注入的规则除保留原有的
`-F` 白名单限制外，还会：

- 给出本次允许的每个命令带 `-F <路径>` 的完整写法，并要求**每次**远程访问都带上该固定路径；
- 提醒认证可使用 ssh-agent 的 socket（`SSH_AUTH_SOCK`，若宿主环境提供），`-F` 只指定 SSH 配置、不改变认证方式；
- 明确禁止读取/复制/导出私钥，也禁止用 `-i`、`-o IdentityFile=` 代替；认证失败时停止并请用户在外执行 `ssh-add`。

`forceConfigPath` 留空（默认）时不注入 ssh-agent 提醒，`-F` 一律禁止。

## 安装

从 Gitea Packages 安装，见根 README 的「安装」。

## 测试

```bash
npm test
```
