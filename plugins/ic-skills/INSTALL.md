# ic-skills 安装指南（零 Python · 原生支持 DSH / OpenCode · Agent 提示词驱动）

本仓库**安装阶段完全不依赖 Python**，仅需 POSIX `sh` 与常见基础命令（或直接把下方提示词粘贴给你的 AI Coding Agent 自动完成）。

> **依赖边界说明**：安装 Skill 文件本身 **0 Python 依赖**；实际运行 Skill 内部引用的 `engine/`、`tools/fe_assist.py` 或 `skills/*/scripts/` 等确定性脚本时，仍需 Python 3.10+ 标准库（零第三方 `pip` 依赖）。

---

## 一、推荐方式：复制提示词指引 Agent 自动安装

把下面整段提示词直接粘贴给 **DeepSeek Harness（DSH）**、**OpenCode**、Claude Code、Cursor、Antigravity 或 Codex（可按需把“用户级”改成“当前项目级”）：

```text
请帮我安装 ic-skills（https://git.ixinb.com/xinb/ic-skills.git），要求全程不依赖 Python 执行安装：

1. 探测当前运行环境与目标 Agent：
   - 若当前在 DeepSeek Harness (dsh) 中，目标为 dsh（用户级 ${DSH_HOME:-~/.dsh}/skills，项目级 <project>/.dsh/skills）；
   - 若当前在 OpenCode 中，目标为 opencode（用户级 ${XDG_CONFIG_HOME:-~/.config}/opencode/skills，项目级 <project>/.opencode/skills）；
   - 若无法确定或我同时使用多端，优先询问目标（支持 dsh, opencode, agents, claude, cursor, all），默认用户级安装；如我指定“装到当前项目”，传 --dest-root <项目根目录>。
2. 准备仓库源码（不要把技能装进 ic-skills 仓库自身目录里，避免 project 级覆盖 user 级）：
   - 若本地已有 ic-skills 克隆目录，直接复用并检查是否为持久目录；
   - 否则克隆到持久路径（例如 ~/.local/share/ic-skills）：
     git clone https://git.ixinb.com/xinb/ic-skills.git ~/.local/share/ic-skills
   - 若因私有仓库权限失败，请立即停下并向我确认本地路径或 Git 认证方式，不要猜测或打印任何密钥。
3. 使用纯 POSIX 脚本执行预览与安装（禁止调用 python3 / install.py）：
   - 先预览（不写盘）：sh <repo>/install.sh --target <target> --link --dry-run
     （若只是临时目录克隆且之后会删除，改用 --copy）
   - 若目标目录中已存在同名非本仓库技能，先向我确认是否覆盖；否则执行正式安装：
     sh <repo>/install.sh --target <target> --link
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
Install ic-skills (https://git.ixinb.com/xinb/ic-skills.git) with zero Python during installation:
1. Detect the current agent target (dsh -> ${DSH_HOME:-~/.dsh}/skills or <project>/.dsh/skills; opencode -> ${XDG_CONFIG_HOME:-~/.config}/opencode/skills or <project>/.opencode/skills; also supports agents/claude/cursor/all). Default to user-level unless I ask for project-level (--dest-root <project>).
2. Reuse an existing local checkout or clone to ~/.local/share/ic-skills (do not install inside the ic-skills repo itself). If git auth fails, stop and ask—never guess or print tokens.
3. Run POSIX `sh <repo>/install.sh --target <target> --link --dry-run` first (use `--copy` if the checkout is temporary), confirm no unrelated same-name skills would be overwritten, then run without `--dry-run`. Do NOT invoke python3 or install.py.
4. Verify each installed entry is strictly one level deep (`<root>/<skill-name>/SKILL.md`), kebab-case, non-dangling, and matches the expected count (13 for full install). Remind me to reload the session if needed. Report clearly that Python 3.10+ is only needed later when executing `engine/` helper scripts.
```

---

## 二、原生目录与优先级对照表

| Target (`--target`) | 仓库镜像源（SSOT 同步生成） | 用户级默认路径 | 项目级路径（`--dest-root DIR`） | 备注与约束 |
| :--- | :--- | :--- | :--- | :--- |
| **`dsh`** | `.dsh/skills/` | `${DSH_HOME:-~/.dsh}/skills/<name>` | `DIR/.dsh/skills/<name>` | DSH `rank 100`（项目）/ `400`（用户）；**仅扫描一级 `<name>/SKILL.md`**、kebab-case、`description` < 500 字符、跟随软链接 |
| **`opencode`** | `.opencode/skills/` | `${XDG_CONFIG_HOME:-~/.config}/opencode/skills/<name>` | `DIR/.opencode/skills/<name>` | OpenCode 原生最高优先级目录（低于 `opencode.json` 显式配置）；ID 由目录名推导 |
| **`agents`** | `.agents/skills/` | `${DSH_AGENTS_HOME:-~/.agents}/skills/<name>` | `DIR/.agents/skills/<name>` | 跨工具标准目录，**DSH 与 OpenCode 均原生兼容读取**（DSH `rank 200/500`；Antigravity/Codex 共用） |
| **`claude`** | `.claude/skills/` | `~/.claude/skills/<name>` | `DIR/.claude/skills/<name>` | Claude Code（OpenCode 亦兼容读取） |
| **`cursor`** | `.cursor/rules/` | `~/.cursor/rules/<name>.mdc` | `DIR/.cursor/rules/<name>.mdc` | Cursor Rules `.mdc` 投影 |

> **说明**：DeepSeek Harness 已于 2026-08-09 移除旧版 `.dsh-plugin/plugin.json` 仓库插件机制，因此本仓库严格采用官方长期稳定的原生文件系统发现路径，不生成废弃清单文件。

---

## 三、手动零 Python 安装（`install.sh` 与原生命令）

### 3.1 使用纯 POSIX `install.sh`

```sh
# 克隆到持久目录（推荐，便于后续 git pull 升级）
git clone https://git.ixinb.com/xinb/ic-skills.git ~/.local/share/ic-skills

# 查看全部 13 个 Skill 及读写模式（无需 Python）
sh ~/.local/share/ic-skills/install.sh --list

# 仅安装到 DeepSeek Harness（软链接模式，git pull 自动生效）
sh ~/.local/share/ic-skills/install.sh --target dsh --link

# 仅安装到 OpenCode（软链接模式）
sh ~/.local/share/ic-skills/install.sh --target opencode --link

# 同时安装到 DSH 和 OpenCode（支持逗号分隔多目标）
sh ~/.local/share/ic-skills/install.sh --target dsh,opencode --link

# 安装到全部 5 个目标端（默认 --copy 拷贝模式，克隆目录删除后仍可用）
sh ~/.local/share/ic-skills/install.sh --target all

# 按项目级安装（写入 <project>/.dsh/skills 与 <project>/.opencode/skills）
sh ~/.local/share/ic-skills/install.sh --target dsh,opencode --link --dest-root /path/to/your-rtl-project

# 仅安装指定 Skill（可重复传入）
sh ~/.local/share/ic-skills/install.sh --target opencode --skill fe-lint-gate --skill fe-cdc-rdc-review --link

# 预览模式（不修改磁盘）
sh ~/.local/share/ic-skills/install.sh --target all --dry-run
```

### 3.2 不运行任何脚本：直接软链接或拷贝

**DSH 原生（或兼容 `~/.agents/skills`）**：

```sh
mkdir -p "${DSH_HOME:-$HOME/.dsh}/skills"
for s in "$HOME/.local/share/ic-skills/.dsh/skills"/*; do
  [ -d "$s" ] && ln -sfn "$s" "${DSH_HOME:-$HOME/.dsh}/skills/$(basename "$s")"
done
```

**OpenCode 原生**：

```sh
mkdir -p "${XDG_CONFIG_HOME:-$HOME/.config}/opencode/skills"
for s in "$HOME/.local/share/ic-skills/.opencode/skills"/*; do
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
    "~/.local/share/ic-skills/.opencode/skills"
  ]
}
```

### 4.2 DeepSeek Harness（profile `cordis.yml`）

```yaml
- id: skill-filesystem
  config:
    customSkillDirs:
      - /path/to/ic-skills/.dsh/skills
```

> 配置后直接指向本地克隆目录，`git pull` 即完成全部升级。

---

## 五、升级、卸载与排查

- **升级**：
  - 使用 `--link` 或配置文件原地引用：在克隆目录执行 `git pull` 即可生效。
  - 使用 `--copy`：`git pull` 后重新执行相同 `sh install.sh ...` 命令覆盖更新。
- **卸载**（同时支持删除拷贝目录与软链接）：
  ```sh
  sh ~/.local/share/ic-skills/install.sh --target dsh,opencode --uninstall
  sh ~/.local/share/ic-skills/install.sh --target all --uninstall --dry-run
  ```
- **常见问题**：
  1. **DSH 看不到某个 Skill**：检查是否为 `<root>/<name>/SKILL.md` 一级结构（切勿把整个 `skills/` 再多套一层目录）；确认名称为 kebab-case 且 `description` < 500 字符（`python3 tools/validate_repo.py` 已强制校验）。
  2. **OpenCode 未加载或被覆盖**：OpenCode 优先级为 `.claude/skills` < `.agents/skills` < `~/.config/opencode/skills` < 项目 `.opencode/skills` < `opencode.json` `skills` 数组；排查是否存在同名覆盖或 `permissions` 限制了 `skill` 动作。
  3. **跨机/临时目录安装后软链接失效**：临时克隆后删除目录会导致 `--link` 悬空；请改用默认 `--copy` 模式。
  4. **关于旧版 `install.py`**：仓库仍保留 [`install.py`](install.py) 作为兼容后备（同样支持 `opencode` 和 `dsh`），但日常安装与 CI 均以零 Python 的 `install.sh` 与本文提示词流程为准。
