# dsh-gitea-cli

向 Agent 注入官方 gitea-cli 的 `gt` Skill（含 references），并在插件包内附带官方 `gt` 二进制，免去用户自行安装。

## 更新说明

当前版本 `0.2.0` 新增薄型运行时包装层 `shim/gt`（硬禁 `auth token`、拦截不可逆删除与交互陷阱、超长日志自动落盘防爆上下文且不破坏 `--json`/`--jq`）、构建期 `lib/skill-meta.json` 预提取、`lib/frontmatter.js` 模块拆分及 256 KiB 分块 / 异步流式 SHA-256 校验。完整变更见 [CHANGELOG.md](CHANGELOG.md)。

## 包内二进制

| 项 | 值 |
|---|---|
| 命令 | `gt` |
| 版本 | 2.1.0（2026-11-30） |
| 平台 | Linux amd64（x86_64） |
| 来源 | <https://gitea.com/gitea/cli/releases/tag/v2.1.0> |
| 下载地址 | <https://dl.gitea.com/gitea-cli/2.1.0/gitea-cli-2.1.0-linux-amd64> |
| SHA-256 | `9213ab0a6b955f92e8e5e6cbcff811c58d53762cac96e7a84c79061deb0c010d` |
| 许可 | MIT，全文见 `assets/LICENSE-gitea-cli.txt` |

二进制位于包的 `bin/gt`，版本与校验信息在 `bin/gt-version.json`。当前只内置 Linux amd64 版本，
包声明了 `os: linux`、`cpu: x64` 和 `dsh.bundle.platforms: [linux]`：其它平台安装会被 npm/pnpm 拒绝，
DSH 也会跳过该 bundle。需要等插件补充对应平台的二进制产物与包声明后再支持。

### 启动校验

插件加载（`apply`）时会先校验内置 `gt`，校验通过后才注册官方 `gt` skill：

- `bin/gt` 存在、是普通文件且可执行；
- `bin/gt-version.json` 可读，包含非空 `version` 与合法 `sha256`；
- 当前运行时平台/架构（`process.platform`/`process.arch`）与 `bin/gt-version.json` 的 `platform` 一致，否则返回 `platform-mismatch` 并跳过注册；
- `bin/gt` 的 SHA-256 与 `bin/gt-version.json` 中的 `sha256` 一致（256 KiB 分块计算消除 36 MB 内存峰值，并按 `stat` 签名缓存；另导出异步 `validateGtBinaryAsync()`）。

任何一项失败都会通过 `ctx.logger.warn` 输出明确诊断并跳过 skill 注册（校验失败不抛同步异常），
避免 Agent 拿到不可用的工具。

### 薄型包装层 `shim/gt`（无感运行时护栏）

不改动上游 `bin/gt` 原文件，通过 `PATH={{GT_SHIM_DIR}}:{{GT_BIN_DIR}}:$PATH` 透明接入：

- 自动设置 `GITEA_CLI_NO_UPDATE_NOTIFIER=1`；
- 硬禁 `gt auth token`（即使前置 `-R` 等全局参数，退出码 `4`）；
- 阻止 `-e` / `--editor` / `-w` / `--web` / `--interactive` / `--select` 交互陷阱（基于构建期从内置 `gt` 提取的 `lib/gt-cli-meta.json` 精确区分命令别名、多级子命令及布尔/带值短选项，退出码 `2`；显式 `DSH_GT_ALLOW_INTERACTIVE=1` 可放行）；
- 仅拦截不可逆删除 `repo delete` / `release delete`（含别名 `repo rm` / `release rm`，退出码 `2`；用户确认后设 `DSH_GT_ALLOW_DELETE=1` 放行），常规读/评/建 PR/查 CI 无感直通；
- 对超长 `run logs` / `pr diff` / `api` / `issue view` / `pr view` 非 JSON 输出（默认 `> 32 KiB`，`--raw-full` 或 `DSH_GT_MAX_OUTPUT_BYTES=0` 关闭）自动落盘为 `0600` 临时文件并返回 40 行头部 + 80 行尾部摘要与路径；带 `--json`/`--jq` 时仅在超过 `256 KiB` 时落盘并提示路径，绝不从中间截断破坏 JSON 结构。

## 注入的 Skill：官方 gt

插件启用时通过 DSH 的 `skills` 服务注册官方 `gt` skill；插件停用或卸载后 skill 随之移除。

- 官方来源：<https://gitea.com/gitea/cli> 的 `skills/gt`，版本 tag `v2.1.0`（与内置二进制一致）。
- 包内位置：`skills/gt/SKILL.md` 和 6 个 `skills/gt/references/*.md`，均为官方原文。
- 来源与各文件 SHA-256 记录在 `assets/UPSTREAM-gt-skill.json`，测试会校验这些文件未被改动。

注册时的适配（不修改官方正文）：

1. 构建期（`scripts/build.mjs`）预解析 `SKILL.md` 生成 `lib/skill-meta.json`，运行时 SHA-256 一致即零解析命中；不匹配时无缝回退至 `lib/frontmatter.js` 严格解析。
2. 在正文前加入 `skills/PLUGIN.md`：`export PATH=<shim>:<bin>:$PATH` 与 `export GITEA_CLI_NO_UPDATE_NOTIFIER=1`。
3. 注册时设置 `path` 与 `resourceBase` 指向 `skills/gt`，官方 `references/*.md` 相对链接可直接解析。

## 调用示例

在插件安装目录中：

```bash
export PATH="$PWD/shim:$PWD/bin:$PATH"
export GITEA_CLI_NO_UPDATE_NOTIFIER=1
gt --version
gt issue list -R owner/repo --json number,title,state
```

DSH 中的 Agent 不需要自己寻找路径：加载 `gt` skill 后会得到带 PATH 设置的完整官方指南。

## 登录

在插件目录中执行，按提示完成即可：

```bash
export PATH="$PWD/shim:$PWD/bin:$PATH"
gt auth login --host https://gitea.example.org
```

无法交互或 CI 环境不执行登录，直接设置 `GITEA_TOKEN` 和 `GITEA_CLI_HOST` 两个环境变量即可。

## 配置

本插件没有配置项。

## 安装

```bash
dsh plugin --profile web add dsh-gitea-cli@0.2.0
```

宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名 `dsh-gitea-cli`。包只支持 Linux x64。

## 测试

以下测试命令只在源码仓库内可用；npm 发布包不包含 `test/`。

```bash
npm test
```

测试会校验：只注册一个官方 `gt` runtime skill、description 来自官方 frontmatter、官方正文与
references 的 SHA-256 与来源清单一致、相对引用文件齐全、前言中的 PATH 使用当前安装目录并正确转义、
内置二进制存在且可执行、版本与 SHA-256 正确，并运行 `gt --version` 和 `gt schema` 冒烟。
加固回归测试还会使用临时目录和可注入路径验证：缺失、不可执行、哈希不匹配或版本元数据损坏的内置二进制会
告警并跳过注册，合法二进制路径可正常注册；以及 BOM、引号、折叠/字面块、注释等合法 frontmatter 解析，
和格式异常、缺少 `description` 时明确告警并跳过注册。
