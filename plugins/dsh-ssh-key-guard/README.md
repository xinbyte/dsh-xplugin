# dsh-ssh-key-guard

把 SSH 密钥安全规则注入每个 agent 的系统提示词（纯提示词）。规则文件为 `rules.md`，授权主机表从 `sshConfigPath` 的 `Host` 行解析（支持 `Include`）。

启用插件时还会注册一个 runtime skill `ssh-agent-discovery`：它提供扫描本机正在运行的 ssh-agent、验证并提取可用 `SSH_AUTH_SOCK` 的脚本。插件停用后 skill 随之移除。

## 更新说明

当前版本 `0.5.5` 随包附带 [CHANGELOG.md](CHANGELOG.md)，无运行时行为变更。`0.5.4` 的主要变更：

- 修复配置表单 4 处状态机/并发问题，新增 `retryLatest()`。
- `forceConfigPath` 与 `sshConfigPath`/别名表联动，路径校验与转义收紧，支持 `Host=`/`Include=`/引号。
- `ssh-agent-discovery` 脚本加固；`rules.md` 增加授权来源约束与 `git`/`gt` 协同说明。

完整变更见 [CHANGELOG.md](CHANGELOG.md)。

## 配置

| 项 | 默认 | 说明 |
|---|---|---|
| `allowedCommands` | `ssh`, `scp` | 允许的远程命令（`ssh` / `scp` / `sftp` 子集） |
| `forceConfigPath` | `''` | 允许的 `-F` 固定路径；空表示禁止 |
| `sshConfigPath` | 跟随 `forceConfigPath` 或 `$HOME/.ssh/config` | 解析 Host 别名的配置文件（相对路径按 `$HOME` 解析，支持 `~/`） |
| `rulesPath` | 包内 `rules.md` | 规则模板文件 |

`allowedCommands` 与 `forceConfigPath` 可在插件详情页直接修改并实时生效；当未显式指定 `sshConfigPath` 时，授权主机表会自动跟随 `forceConfigPath`。若保存时出现版本冲突，界面提供「用最新配置重试」操作（`retryLatest`），同时保留原有草稿避免误覆盖。

### 授权主机表、`Include` 与限制

- 解析 `Host` 行的别名（兼容 `Host=` 与引号包裹的别名，跳过无效/未闭合引号；同一行多个别名都会列出）；含 `*`、`?`、`!` 的通配 Host 行跳过（仍视为未授权）。
- 支持 OpenSSH `Include`（兼容 `Include=`）：一条指令可写多个路径，支持 `~` / `~/`、绝对路径与相对路径（相对路径相对于**包含该指令的配置文件所在目录**），以及 `*`、`?`、`[...]` 单段通配（`*`/`?` 不跨 `/`）；引号包裹的含空格路径可用。
- 递归解析被包含文件；最终别名去重并按字符串稳定排序，最多 64 个。最多解析 64 个文件（含主配置）、嵌套深度最多 8 层、单次 glob 候选上限 1024；同一文件重复/循环包含按 `realpath` 去重跳过；缺失文件或空通配匹配静默忽略（不崩溃）。
- 限制：不展开 `~user`（直接忽略）、环境变量或花括号；不解析 `Match` 条件、`HostName`/`User` 等参数，仅按字面 `Host` 别名授权；`#` 之后视为注释，路径里含 `#` 不支持。
- `~` / `~/` 按 Node/DSH 的 home（`$HOME`）展开，可能与 OpenSSH 使用 passwd home 的展开结果不同；需要与 `ssh` 严格一致时请写绝对路径。
- 渲染进提示词前会转义：路径与别名均用动态长度反引号围栏包裹，表格内 `|` 与 `\` 转义，换行/控制字符清理为单行，避免破坏 Markdown 表格或形成注入。

### 规则与别名缓存

`rulesPath` 按 `mtime`/`ctime`/`size`/`inode` 签名缓存文本（LRU 上限 128）；`sshConfigPath` 及 `Include` 文件仅缓存解析后的 `{ signature, aliases, includes }` 结构（不常驻原始配置文本），每次生成提示词前重新 `stat`：

- 文件内容变化后缓存自动失效（无需重启）；文件被删除或不可读时立即回退，不返回过期缓存；文件修改后的 2 秒内不信任时间戳签名、每次直接重读，避免同一毫秒内等长覆写命中旧缓存；
- 规则文件不可读时回退到 fail-safe 规则；SSH 配置缺失/不可读时显示「当前没有可用别名」；
- `allowedCommands`、`forceConfigPath` 等 volatile 配置仍每次实时读取；模板占位符为单遍替换，SSH 配置/路径值里出现的 `{{...}}` 保持字面量，不会被二次展开。

### Skill：ssh-agent-discovery

插件启用时注册（不随 `-F` 配置开关变化）。内容为 `skills/ssh-agent-discovery.md`，模型在需要 SSH 认证时会按描述加载。它要求：

- 优先检查当前 `$SSH_AUTH_SOCK`，并扫描正在运行的 ssh-agent；
- 用 `/proc/<pid>/comm` 找 `ssh-agent` 进程，从 `-a` 参数（兼容 `-a<sock>` 与 `-a <sock>`）或 `/tmp/ssh-*/agent.<pid>` 取 socket，并兜底扫描 `$XDG_RUNTIME_DIR`、`~/.ssh/agent/s.*` 与常见 `/tmp/ssh-*` 目录；
- 校验 socket 归属当前用户（`[ -O "$s" ]`），使用 `while IFS= read -r s` 安全遍历并用 `timeout 2 ssh-add -l`（无 `timeout` 时回退）丢弃输出、只看退出码地逐个验证，优先返回有可用身份的 socket；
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
dsh plugin --profile web add dsh-ssh-key-guard@0.5.5
```

宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名 `dsh-ssh-key-guard`。

## 测试

以下测试命令只在源码仓库内可用；npm 发布包不包含 `test/`。

```bash
npm test
```

或仓库根目录：

```bash
node plugins/dsh-ssh-key-guard/test/verify.mjs
node plugins/dsh-ssh-key-guard/test/client.test.mjs
```
