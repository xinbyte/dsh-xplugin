# dsh-gitea-cli

向 Agent 注入官方 gitea-cli 的 `gt` Skill（含 references），并在插件包内附带官方 `gt` 二进制，免去用户自行安装。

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

## 注入的 Skill：官方 gt

插件启用时通过 DSH 的 `skills` 服务注册官方 `gt` skill；插件停用或卸载后 skill 随之移除。

- 官方来源：<https://gitea.com/gitea/cli> 的 `skills/gt`，版本 tag `v2.1.0`（与内置二进制一致）。
- 包内位置：`skills/gt/SKILL.md` 和 6 个 `skills/gt/references/*.md`，均为官方原文。
- 来源与各文件 SHA-256 记录在 `assets/UPSTREAM-gt-skill.json`，测试会校验这些文件未被改动。

注册时的适配（不修改官方正文）：

1. 解析 `SKILL.md` 的 YAML frontmatter，使用其中的官方 `description` 做模型路由，剥离 frontmatter 后保留正文。
2. 在正文前加入 `skills/PLUGIN.md`：要求每次 `bash` 调用先执行
   `export PATH=<插件 bin 目录>:$PATH` 和 `export GITEA_CLI_NO_UPDATE_NOTIFIER=1`，这样官方正文中的
   `gt ...` 命令会直接命中内置二进制。前言同时禁止 `gt upgrade`、替换内置二进制和打印 token。
3. 注册时设置 `path` 与 `resourceBase` 指向 `skills/gt`，DSH 会把该目录作为 skill 基础目录，
   官方正文里的 `references/monitoring.md`、`references/resources.md` 等相对链接可直接解析。

内置二进制仅支持 Linux x86_64；在其它平台上前言中的 `gt --version` 会失败，应向用户报告平台限制。

## 调用示例

在插件安装目录中：

```bash
export PATH="$PWD/bin:$PATH"
export GITEA_CLI_NO_UPDATE_NOTIFIER=1
gt --version
gt issue list -R owner/repo --json number,title,state
```

DSH 中的 Agent 不需要自己寻找路径：加载 `gt` skill 后会得到带 PATH 设置的完整官方指南。

## 登录

在插件目录中执行，按提示完成即可：

```bash
export PATH="$PWD/bin:$PATH"
gt auth login --host https://gitea.example.org
```

无法交互或 CI 环境不执行登录，直接设置 `GITEA_TOKEN` 和 `GITEA_CLI_HOST` 两个环境变量即可。

## 配置

本插件没有配置项。

## 安装

```bash
# npm 官方源（首发后可用）
dsh plugin --profile web add dsh-gitea-cli@0.1.1

# 自建 Gitea 的 tarball
dsh plugin --profile web add https://git.ixinb.com/api/packages/xinb/generic/dsh-gitea-cli/0.1.1/dsh-gitea-cli-0.1.1.tgz
```

发布到 npm 官方源之前的安装方式见仓库根 README。

## 测试

以下测试命令只在源码仓库内可用；npm 发布包不包含 `test/`。

```bash
npm test
```

测试会校验：只注册一个官方 `gt` runtime skill、description 来自官方 frontmatter、官方正文与
references 的 SHA-256 与来源清单一致、相对引用文件齐全、前言中的 PATH 使用当前安装目录并正确转义、
内置二进制存在且可执行、版本与 SHA-256 正确，并运行 `gt --version` 和 `gt schema` 冒烟。
