# ic-skills 安装指南（单 npm 包多 Agent 插件 · 零 Python · 原生支持 DSH / OpenCode / Cursor / Claude / Codex / Antigravity）

本仓库提供**单一零运行时依赖的 npm 多端插件包**与**零 Python POSIX 安装脚本**两条主路径，可按环境直接通过包管理器、插件清单、纯 Shell 脚本或 Agent 提示词安装。

> **依赖边界说明**：安装 Skill 文件本身 **0 Python 依赖**；实际运行 Skill 内部引用的 `engine/`、`tools/fe_assist.py` 或 `skills/*/scripts/` 等确定性脚本时，仍需 Python 3.10+ 标准库（零第三方 `pip` 依赖）。

---

## 零、推荐方式：单一 npm 包原生插件安装（v1.2.1）

| 客户端 / 规范 | 安装方式 | 技术细节 |
| :--- | :--- | :--- |
| **DeepSeek Harness (DSH)** | `dsh plugin --profile web add ic-skills` | 通过 `dsh.bundle.patch`（`cordis.patch.yml`）加载 `ic-skills/dsh`，使用 `ctx.skills.registerProvider` 注册 `rank 600` 懒加载内置技能（保留项目/用户同名覆盖），自动注入 `IC_SKILLS_ROOT` 与 `SKILL_DIR`，并附带 `icon.svg`、`locale/{zh,en}.json` 与 `dsh.compatibility`；支持 `config.skills` 过滤 |
| **OpenCode v2** | `opencode plugin add ic-skills` | 导出 `.` 与 `./server`，按 OpenCode v2 规范先预加载全部技能再注册同步可重放 `ctx.skill.transform`，启用 `autoinvoke: true` 并保留用户/项目同名覆盖；支持 `opencode.jsonc` `["ic-skills", { "skills": [...] }]` |
| **通用 CLI (`npx`)** | `npx ic-skills --target all` | 零依赖 Node CLI（`cli/ic-skills.mjs`），支持 `--target dsh,opencode,agents,claude,cursor,cursor-skills,all`、`--skill`、`--link`、`--dest-root`、`--dry-run`、`--uninstall` |
| **Agent Plugins 1.1.0**（Cursor / OpenAI Codex / Antigravity / VS Code） | 直接安装仓库或 npm 包根目录 | 根目录 [`plugin.json`](plugin.json) 严格符合 `agent-plugins.org/schemas/1.1.0/plugin.schema.json`，搭配 `assets/icon.png`（512×512 PNG）与 `assets/icon.svg` |
| **Claude Code** | 作为 Claude Code 插件加载 | [`.claude-plugin/plugin.json`](.claude-plugin/plugin.json) 依赖默认 `skills/` 自动发现、无根级 `bin/` 目录冲突，兼容 Claude Code CLI、`claude.ai` 与 Cowork |

> **DSH / OpenCode 运行时路径与 `IC_SKILLS_ROOT`**：通过 DSH 或 OpenCode 插件适配器加载时，正文头部会自动注入 `IC_SKILLS_ROOT`（指向安装后的包根目录）与 `SKILL_DIR`；若采用 `--copy` 方式将单个技能目录独立拷贝到别处后调用 `skills/fe-lint-gate/scripts/lint_excerpts.py` 或 `skills/fe-unit-smoke-tb/scripts/run_smoke_tb.py`，请显式设置环境变量 `IC_SKILLS_ROOT=/path/to/ic-skills`。

---

## 一、无 npm / 内网环境：复制提示词指引 Agent 自动安装

把下面整段提示词直接粘贴给 **DeepSeek Harness（DSH）**、**OpenCode**、Claude Code、Cursor、Antigravity 或 Codex（可按需把“用户级”改成“当前项目级”）：

```text
请帮我安装 ic-skills（https://github.com/xinbyte/dsh-xplugin/tree/main/plugins/ic-skills），要求全程不依赖 Python 执行安装：

1. 探测当前运行环境与目标 Agent：
   - 若当前在 DeepSeek Harness (dsh) 中，目标为 dsh（用户级 ${DSH_HOME:-~/.dsh}/skills，项目级 <project>/.dsh/skills）；
   - 若当前在 OpenCode 中，目标为 opencode（用户级 ${XDG_CONFIG_HOME:-~/.config}/opencode/skills，项目级 <project>/.opencode/skills）；
   - 若当前在 Cursor 中，可选 cursor-skills（原生 Agent Skills：~/.cursor/skills 或 <project>/.cursor/skills）或 cursor（传统 .cursor/rules/*.mdc）；
   - 若无法确定或我同时使用多端，优先询问目标（支持 dsh, opencode, agents, claude, cursor, cursor-skills, all），默认用户级安装；如我指定“装到当前项目”，传 --dest-root <项目根目录>。
2. 准备仓库源码（不要把技能装进 ic-skills 仓库自身目录里，避免 project 级覆盖 user 级）：
   - 若本地已有 ic-skills 克隆目录，直接复用并检查是否为持久目录；
   - 否则克隆到持久路径（例如 ~/.local/share/ic-skills）：
     git clone https://github.com/xinbyte/dsh-xplugin.git ~/.local/share/ic-skills
   - 若因私有仓库权限失败，请立即停下并向我确认本地路径或 Git 认证方式，不要猜测或打印任何密钥。
3. 使用纯 POSIX 脚本执行预览与安装（禁止调用 python3 / install.py）：
   - 先预览（不写盘）：sh <repo>/plugins/ic-skills/install.sh --target <target> --link --dry-run
     （若只是临时目录克隆且之后会删除，改用 --copy）
   - 若目标目录中已存在同名非本仓库技能，先向我确认是否覆盖；否则执行正式安装：
     sh <repo>/plugins/ic-skills/install.sh --target <target> --link
     （按需支持 --skill <name> 重复传入只装部分技能，或 --dest-root <project> 项目级安装）
4. 安装后自检（仍无需 Python）：
   - 确认目标根目录下每个技能为严格一级结构：<target_root>/<skill-name>/SKILL.md（禁止多嵌一层目录）；
   - 核对技能数量（全量应为 13 个，或与 --skill 过滤数量一致）；
   - 检查技能名均为 kebab-case，且软链接（--link 模式）未悬空；
   - 若环境里没有 python3，仅如实提醒“Skill 安装已完成，后续运行 engine/ 自动化脚本时才需要 Python 3.10+”，不要因此报错失败。
5. 完成后输出：已安装目标路径、安装模式（link/copy）、技能清单与数量，并提醒我重新加载/重启会话（如需要）。
```

> 若在英文会话中使用，可直接复制下方精简英文版：

```text
Install ic-skills (https://github.com/xinbyte/dsh-xplugin/tree/main/plugins/ic-skills) with zero Python during installation:
1. Detect the current agent target (dsh -> ${DSH_HOME:-~/.dsh}/skills or <project>/.dsh/skills; opencode -> ${XDG_CONFIG_HOME:-~/.config}/opencode/skills or <project>/.opencode/skills; cursor-skills -> ~/.cursor/skills or <project>/.cursor/skills; also supports agents/claude/cursor/all). Default to user-level unless I ask for project-level (--dest-root <project>).
2. Reuse an existing local checkout or clone to ~/.local/share/ic-skills (do not install inside the ic-skills repo itself). If git auth fails, stop and ask—never guess or print tokens.
3. Run POSIX `sh <repo>/plugins/ic-skills/install.sh --target <target> --link --dry-run` first (use `--copy` if the checkout is temporary), confirm no unrelated same-name skills would be overwritten, then run without `--dry-run`. Do NOT invoke python3 or install.py.
4. Verify each installed entry is strictly one level deep (`<root>/<skill-name>/SKILL.md`), kebab-case, non-dangling, and matches the expected count (13 for full install). Remind me to reload the session if needed. Report clearly that Python 3.10+ is only needed later when executing `engine/` helper scripts.
```

---

## 二、原生目录与优先级对照表

| Target (`--target`) | 仓库镜像源（SSOT 同步生成） | 用户级默认路径 | 项目级路径（`--dest-root DIR`） | 备注与约束 |
| :--- | :--- | :--- | :--- | :--- |
| **`dsh`** | `.dsh/skills/`（或 npm `skills/`） | `${DSH_HOME:-~/.dsh}/skills/<name>` | `DIR/.dsh/skills/<name>` | DSH `rank 100`（项目）/ `400`（用户），高于 npm bundle `rank 600`；**仅扫描一级 `<name>/SKILL.md`**、kebab-case、`description` < 500 字符、跟随软链接 |
| **`opencode`** | `.opencode/skills/`（或 npm `skills/`） | `${XDG_CONFIG_HOME:-~/.config}/opencode/skills/<name>` | `DIR/.opencode/skills/<name>` | OpenCode 原生最高优先级目录（低于 `opencode.json` 显式配置）；ID 由目录名推导 |
| **`agents`** | `.agents/skills/`（或 npm `skills/`） | `${DSH_AGENTS_HOME:-~/.agents}/skills/<name>` | `DIR/.agents/skills/<name>` | 跨工具标准目录，**DSH、OpenCode、Cursor、Antigravity 与 Codex 均原生兼容读取**（DSH `rank 200/500`） |
| **`claude`** | `.claude/skills/`（或 npm `skills/`） | `~/.claude/skills/<name>` | `DIR/.claude/skills/<name>` | Claude Code（OpenCode 与 Cursor 亦兼容读取） |
| **`cursor-skills`** | `skills/` | `~/.cursor/skills/<name>` | `DIR/.cursor/skills/<name>` | Cursor 原生 Agent Skills 目录（推荐优先于旧 `.mdc` 投影） |
| **`cursor`** | `.cursor/rules/`（npm 包内动态渲染） | `~/.cursor/rules/<name>.mdc` | `DIR/.cursor/rules/<name>.mdc` | Cursor 兼容 Rules `.mdc` 投影（`install.sh` 在无 `.cursor/rules/` 时自动按 POSIX `awk` 动态生成） |

> **说明**：DeepSeek Harness 已移除旧版 `.dsh-plugin/plugin.json` 仓库插件机制，因此本仓库在 DSH 上同时支持官方 npm Bundle（`dsh.bundle.patch` + `registerProvider`）与原生文件系统目录发现两条长期稳定路径。

---

## 三、手动零 Python 安装（`install.sh` 与原生命令）

### 3.1 使用纯 POSIX `install.sh`

```sh
# 克隆到持久目录（推荐，便于后续 git pull 升级）
git clone https://github.com/xinbyte/dsh-xplugin.git ~/.local/share/ic-skills

# 查看全部 13 个 Skill 及读写模式（无需 Python）
sh ~/.local/share/ic-skills/plugins/ic-skills/install.sh --list

# 仅安装到 DeepSeek Harness（软链接模式，git pull 自动生效）
sh ~/.local/share/ic-skills/plugins/ic-skills/install.sh --target dsh --link

# 仅安装到 OpenCode（软链接模式）
sh ~/.local/share/ic-skills/plugins/ic-skills/install.sh --target opencode --link

# 同时安装到 DSH 和 OpenCode（支持逗号分隔多目标）
sh ~/.local/share/ic-skills/plugins/ic-skills/install.sh --target dsh,opencode --link

# 安装到全部 5 个目标端（默认 --copy 拷贝模式，克隆目录删除后仍可用）
sh ~/.local/share/ic-skills/plugins/ic-skills/install.sh --target all

# 按项目级安装（写入 <project>/.dsh/skills 与 <project>/.opencode/skills）
sh ~/.local/share/ic-skills/plugins/ic-skills/install.sh --target dsh,opencode --link --dest-root /path/to/your-rtl-project

# 仅安装指定 Skill（可重复传入）
sh ~/.local/share/ic-skills/plugins/ic-skills/install.sh --target opencode --skill fe-lint-gate --skill fe-cdc-rdc-review --link

# 预览模式（不修改磁盘）
sh ~/.local/share/ic-skills/plugins/ic-skills/install.sh --target all --dry-run
```

### 3.2 不运行任何脚本：直接软链接或拷贝

**DSH 原生（或兼容 `~/.agents/skills`）**：

```sh
mkdir -p "${DSH_HOME:-$HOME/.dsh}/skills"
for s in "$HOME/.local/share/ic-skills/plugins/ic-skills/.dsh/skills"/*; do
  [ -d "$s" ] && ln -sfn "$s" "${DSH_HOME:-$HOME/.dsh}/skills/$(basename "$s")"
done
```

**OpenCode 原生**：

```sh
mkdir -p "${XDG_CONFIG_HOME:-$HOME/.config}/opencode/skills"
for s in "$HOME/.local/share/ic-skills/plugins/ic-skills/.opencode/skills"/*; do
  [ -d "$s" ] && ln -sfn "$s" "${XDG_CONFIG_HOME:-$HOME/.config}/opencode/skills/$(basename "$s")"
done
```

> 若希望只维护一份目录同时被 **DSH、OpenCode、Antigravity、Codex** 读取，也可只链接到 `${DSH_AGENTS_HOME:-$HOME/.agents}/skills/`（即 `--target agents --link`）。

---

## 四、零拷贝/零软链接：原地配置文件引用

### 4.1 OpenCode（`opencode.json` / `opencode.jsonc`）

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "skills": [
    "~/.local/share/ic-skills/plugins/ic-skills/.opencode/skills"
  ]
}
```

### 4.2 DeepSeek Harness（profile `cordis.yml`）

```yaml
- id: skill-filesystem
  config:
    customSkillDirs:
      - /path/to/ic-skills/plugins/ic-skills/.dsh/skills
```

> 配置后直接指向本地克隆目录，`git pull` 即完成全部升级。

---

## 五、升级、卸载与排查

- **升级**：
  - 使用 `--link` 或配置文件原地引用：在克隆目录执行 `git pull` 即可生效。
  - 使用 `--copy`：`git pull` 后重新执行相同 `sh install.sh ...` 命令覆盖更新。
- **卸载**（同时支持删除拷贝目录与软链接）：
  ```sh
  sh ~/.local/share/ic-skills/plugins/ic-skills/install.sh --target dsh,opencode --uninstall
  sh ~/.local/share/ic-skills/plugins/ic-skills/install.sh --target all --uninstall --dry-run
  ```
- **常见问题**：
  1. **DSH 看不到某个 Skill**：检查是否为 `<root>/<name>/SKILL.md` 一级结构（切勿把整个 `skills/` 再多套一层目录）；确认名称为 kebab-case 且 `description` < 500 字符（`python3 tools/validate_repo.py` 已强制校验）。
  2. **OpenCode 未加载或被覆盖**：OpenCode 优先级为 `.claude/skills` < `.agents/skills` < `~/.config/opencode/skills` < 项目 `.opencode/skills` < `opencode.json` `skills` 数组；排查是否存在同名覆盖或 `permissions` 限制了 `skill` 动作。
  3. **跨机/临时目录安装后软链接失效**：临时克隆后删除目录会导致 `--link` 悬空；请改用默认 `--copy` 模式。
  4. **关于旧版 `install.py`**：仓库仍保留 [`install.py`](install.py) 作为兼容后备（同样支持 `opencode` 和 `dsh`），但日常安装与 CI 均以零 Python 的 `install.sh` 与本文提示词流程为准。
