# ic-skills — 数字 IC 前端设计全流程 Agent Skills

> **纯粹、确定性、可进流片流程的数字 IC 前端设计 Agent Skills 仓库（Apache-2.0）**
> 面向 ASIC / SoC / 大型 FPGA 资深数字前端工程师，开箱支持 **Claude Code / Cursor / Antigravity / Codex / OpenCode / DeepSeek Harness**。
>
> 目录与文档：[sinkagi.com/zh/ic-skills/](https://sinkagi.com/zh/ic-skills/) · [English](https://sinkagi.com/en/ic-skills/)

- **严格范围**：仅覆盖数字 IC 前端设计全流程（Spec → 微架构 → 可视化 → CSR → 总线 → RTL → 静态 Lint/综合预检/CDC/RDC/UPF → SoC 集成 → 前端 SDC → 评审交付）。
- **零容忍剔除**：不含后端物理设计（P&R/CTS/STA Signoff/DRC/LVS）、不含纯模拟/RF/AMS、不含仿真/UVM Testbench。
- **零第三方依赖**：`engine/` 与 `tools/` 100% 使用 Python 3.10+ 标准库，内网 / Air-gapped 服务器即拷即用。
- **证据不越级**：评审类 Skill 强制只读（SHA-256 前后核对）；工具缺失时如实报 `MISSING_TOOL / NOT_RUN`，严禁伪造通过。

## 30 秒看懂：端到端前端工作流

```mermaid
flowchart LR
  S1["01 fe-spec-arch<br/>需求/微架构/spec.json"] --> S2["02 fe-diagram-wave<br/>WaveJSON/位域/RTLView"]
  S1 --> S3["03 fe-csr-rdl<br/>SystemRDL+PeakRDL"]
  S1 --> S4["04 fe-bus-protocol<br/>AXI/APB/AHB/CHI/TL"]
  S2 & S3 & S4 --> S5["05 fe-rtl-design<br/>两段式 SV-2017 RTL"]
  S5 --> S6["06 fe-lint-gate<br/>slang/verilator/verible"]
  S5 --> S13["13 fe-unit-smoke-tb<br/>模块定向冒烟 TB"]
  S6 --> S7["07 fe-synth-readiness<br/>Yosys proc+check"]
  S7 --> S8["08 fe-cdc-rdc-review<br/>独立 RTL→SDC 预签核"]
  S8 --> S9["09 fe-lowpower-upf<br/>UPF 2.1/3.0 & ICG"]
  S9 --> S10["10 fe-soc-integrate<br/>Bender/FuseSoC/AUTOs"]
  S10 --> S11["11 fe-sdc-intent<br/>前端初始 SDC 审计"]
  S11 --> S12["12 fe-review-handoff<br/>FE→DV / FE→PD 交付"]
```

## 13 个核心数字前端 Skill 速查表

| # | Skill | 阶段 | 模式 | 核心确定性工具/脚本 | 关键产出 |
| :-: | :--- | :--- | :---: | :--- | :--- |
| 01 | [`fe-spec-arch`](skills/fe-spec-arch/SKILL.md) | 架构设计 | 写文档/JSON | `engine/design_graph.py` | `arch_spec.md`, `spec.json` |
| 02 | [`fe-diagram-wave`](skills/fe-diagram-wave/SKILL.md) | 可视化 | 写图表 | `wavejson-render` v3, `bytefield-svg`, `RTLView` v1.2, `netlistsvg` | SVG/PNG 时序图、位域图、架构图 |
| 03 | [`fe-csr-rdl`](skills/fe-csr-rdl/SKILL.md) | CSR 寄存器 | 生成（禁手写） | `peakrdl` (`regblock`/`cheader`/`html`/`ipxact`) | `.rdl` + SV/C/HTML/MD/IP-XACT |
| 04 | [`fe-bus-protocol`](skills/fe-bus-protocol/SKILL.md) | 总线接口 | 写/审计 | `slang`, `verilator`, 协议核查脚本 | 适配器/Skid Buffer + 协议合规表 |
| 05 | [`fe-rtl-design`](skills/fe-rtl-design/SKILL.md) | RTL 实现 | 写 RTL（两段式） | `primitives/`, `slang`, `verilator`, `verible` | `proposal.md` → `//@` 骨架 → `.sv` |
| 06 | [`fe-lint-gate`](skills/fe-lint-gate/SKILL.md) | 静态 Lint | **严格只读** | `slang` JSON, `verilator` SARIF, `verible`, `SpyGlass` 解析 | 分阶段 `lint_report.md`, `violations.csv` |
| 07 | [`fe-synth-readiness`](skills/fe-synth-readiness/SKILL.md) | 综合预检 | **严格只读** | `yosys` (`proc` Latch 捕获 + `check -assert` + `stat`) | `synth_readiness.md`, 门数/FF/Latch |
| 08 | [`fe-cdc-rdc-review`](skills/fe-cdc-rdc-review/SKILL.md) | CDC/RDC | **严格只读** | 独立 RTL/SDC 双通道提取 + 交叉核对 | `cdc_rdc_report.md`, 7 类同步证据表 |
| 09 | [`fe-lowpower-upf`](skills/fe-lowpower-upf/SKILL.md) | 低功耗 | 写 UPF/审计 | UPF 2.1/3.0 语义与层次核查脚本 | `design.upf`, Isolation/ICG 清单 |
| 10 | [`fe-soc-integrate`](skills/fe-soc-integrate/SKILL.md) | SoC 集成 | 生成/连线 | `bender`, `fusesoc`, `verilog-batch-auto`, `pyipxact-de` | `top.sv`, `Bender.yml`/`.lock`, `.f` |
| 11 | [`fe-sdc-intent`](skills/fe-sdc-intent/SKILL.md) | 前端 SDC | 写/审计 | SDC 时钟覆盖与异常规则核查脚本 | `fe_intent.sdc`, 约束覆盖审查报告 |
| 12 | [`fe-review-handoff`](skills/fe-review-handoff/SKILL.md) | 评审交付 | **严格只读** | `engine/report_checker.py`, `engine/static_audit.py` | `handoff_checklist.md`, 签核摘要 |
| 13 | [`fe-unit-smoke-tb`](skills/fe-unit-smoke-tb/SKILL.md) | 模块冒烟 | 写 TB/自测 | VCS+FSDB+Verdi（Tier 1）/ Verilator, Icarus（Tier 2） | `tb_*_smoke.sv`, `smoke_tb_report.md` |

## 工程师日常高频辅助命令速查卡（`fe_assist.py`）

秉承 **“人为主体（Human-in-the-Loop）”** 原则（详见 [`shared/human_in_the_loop.md`](shared/human_in_the_loop.md)），把重复体力活交给零依赖 CLI：

```bash
# 1. 一键生成对齐的信号声明与模块例化模板（告别手敲上百个端口）
python3 tools/fe_assist.py inst primitives/prim_skid_buf.sv --name u_slice

# 2. 提交前 3 秒增量静态扫雷（只报当前 git diff 改动行，不拿历史代码刷屏）
python3 tools/fe_assist.py diff-review --base HEAD

# 3. 一键生成本机可直接复制运行的 VCS / FSDB / Verdi 命令
python3 tools/fe_assist.py verdi-cmd --filelist rtl/filelist.f --top top_ip --fsdb wave.fsdb

# 4. 确定性前端速算（异步 FIFO 2 次幂/格雷码、4KB 边界、定点乘加位宽）
python3 tools/fe_assist.py calc --fifo-depth 5 --addr-map 0x0F00 512 --bitwidth mac 16 12 --stages 8
```

## 安装（单一 npm 包多 Agent 插件 / 零 Python 脚本）

**`ic-skills` 已发布为单一零运行时依赖的 npm 多端插件包**（同时保持零 Python 安装脚本与 Agent 提示词安装），严格遵循各家 Agent 公开插件与技能规范。完整说明、目录优先级与中英双语提示词见 [`INSTALL.md`](INSTALL.md)。

### 方式 1：单一 npm 包原生插件安装（v1.2.1 推荐）

- **DeepSeek Harness（DSH）**：通过官方 `dsh.bundle.patch`（`cordis.patch.yml`）与 `ctx.skills.registerProvider` 注册全部 13 个懒加载内置 Skill（`rank 600` 低于项目/用户覆盖，自动注入 `IC_SKILLS_ROOT` 运行时路径，附带 `icon.svg` 与 `locale/{zh,en}.json`）：
  ```bash
  dsh plugin --profile web add ic-skills@1.2.1
  ```
  > 也可在 profile 的 `cordis.yml` 中配置 `config.skills` 数组按需启用子集；npm 同时提供防御性别名包 `icskill`。
- **OpenCode v2**：原生导出 `.` 与 `./server`（严格遵循先预加载再注册同步可重放 `ctx.skill.transform` 的规范，保留项目/用户同名覆盖，支持 `options.skills` 过滤）：
  ```bash
  opencode plugin add ic-skills
  ```
  或在 `opencode.jsonc` 中配置：
  ```jsonc
  {
    "$schema": "https://opencode.ai/config.json",
    "plugins": [
      "ic-skills"
      // 或按需过滤：["ic-skills", { "skills": ["fe-lint-gate", "fe-cdc-rdc-review"] }]
    ]
  }
  ```
- **通用 CLI（`npx ic-skills`）**：零依赖将技能拷贝或软链接到任意支持端（含原生 `.cursor/skills/`）：
  ```bash
  npx ic-skills --list
  npx ic-skills --target dsh,opencode,cursor-skills --link
  npx ic-skills --target all --dest-root /path/to/your-rtl-project
  ```
- **Agent Plugins 1.1.0（Cursor / OpenAI Codex / Antigravity / VS Code）**：仓库及 npm 包根目录提供严格合规的 [`plugin.json`](plugin.json)（`1.1.0` 封闭 Schema）、[`assets/icon.png`](assets/icon.png)（512×512 PNG）与 [`assets/icon.svg`](assets/icon.svg)，支持直接作为通用 Agent Plugin 加载。
- **Claude Code**：提供标准 [`.claude-plugin/plugin.json`](.claude-plugin/plugin.json)（依赖默认 `skills/` 发现，无根级 `bin/` 冲突目录，兼容 `claude.ai` / Cowork / Claude Code CLI）。

> **脚本路径提示**：通过 DSH / OpenCode 插件加载时，适配器会自动向技能正文注入 `IC_SKILLS_ROOT` 与 `SKILL_DIR`；若以 `--copy` 方式把单个技能拷到其他目录后运行 `skills/*/scripts/*.py`，设置环境变量 `IC_SKILLS_ROOT=/path/to/ic-skills` 即可复用 `engine/`、`tools/`、`shared/` 与 `primitives/`。

### 方式 2：复制提示词指引 Agent 自动安装（无 npm / 内网环境）

直接粘贴给你的 DSH / OpenCode / Claude Code / Cursor / Antigravity / Codex：

```text
请安装 ic-skills（https://github.com/xinbyte/dsh-xplugin/tree/main/plugins/ic-skills），全程不要使用 Python：
1. 克隆到持久目录（如 ~/.local/share/ic-skills；若已有本地克隆则直接复用，勿装进仓库自身）。
2. 自动识别当前 Agent（dsh / opencode / agents / claude / cursor / cursor-skills），先执行
   sh <repo>/plugins/ic-skills/install.sh --target <target> --link --dry-run 预览，确认无冲突后去掉 --dry-run 安装。
3. 自检每个技能为一级 <root>/<name>/SKILL.md、无悬空软链接、数量完整（全量 13 个），并提醒我重载会话。
（完整规则与异常分支见仓库根目录 INSTALL.md。）
```

### 方式 3：零 Python `install.sh` 一行安装

```sh
git clone https://github.com/xinbyte/dsh-xplugin.git ~/.local/share/ic-skills
sh ~/.local/share/ic-skills/plugins/ic-skills/install.sh --target dsh,opencode --link
```

更多常用参数：

```sh
sh install.sh --list                                       # 查看全部 13 个 Skill 及读写模式（无 Python）
sh install.sh --target dsh --link                          # 原生安装到 ${DSH_HOME:-~/.dsh}/skills
sh install.sh --target opencode --link                     # 原生安装到 ${XDG_CONFIG_HOME:-~/.config}/opencode/skills
sh install.sh --target cursor-skills --link                # 原生安装到 ~/.cursor/skills（Cursor Agent Skills）
sh install.sh --target agents --link                       # 装到 ~/.agents/skills（DSH / OpenCode / Codex / Cursor 共用）
sh install.sh --target dsh,opencode --dest-root /path/proj # 项目级安装（.dsh/skills 与 .opencode/skills）
sh install.sh --target opencode --skill fe-lint-gate       # 按名称安装指定 Skill（可重复传入）
sh install.sh --target all --dry-run                       # 预览安装路径，不写入磁盘（默认 --copy）
sh install.sh --target all --uninstall                     # 卸载已安装的技能（兼容拷贝与软链接）
```

> 原地配置引用（`opencode.json` / DSH `cordis.yml`）与旧版兼容脚本 `install.py` 说明见 [`INSTALL.md`](INSTALL.md)。

## 推荐 MCP Server 搭配

详见 [`mcp/README.md`](mcp/README.md) 与 [`mcp/mcp-presets.json`](mcp/mcp-presets.json)：

| MCP Server | 协议 | 核心价值 | 离线/内网 |
| :--- | :---: | :--- | :---: |
| **`naja-scope`** | Apache-2.0 | Elaborated SV/网表层次追踪与 Logic Cone（CVA6 基准 17/17，省 5x Token） | 支持（本地 pip/wheel） |
| **`corvidex-mcp`** | MIT | 混合检索 + `Veridian`/`vhdl_ls` LSP 符号查询 | 支持（官方 Air-gapped 包） |
| **`pyipxact-de`** | Apache-2.0/MIT | IEEE 1685 IP-XACT schema 校验、地址映射与总线检查 | 支持 |
| **`vivado-mcp`** | Apache-2.0 | FPGA 原型流程的 RTL/XDC/CDC 检查与钩子 | 支持 |

## 仓库结构

- `shared/` — 术语表、SV-2017 编码圣经、15 大 LLM RTL 致命陷阱、总线协议红线、失败恢复、VCS+Verdi 双轨优先级、人为主体规范
- `primitives/` — 8 个工艺无关黄金可综合原语（均过 VCS / Verilator / Yosys 三方零警告零 Latch）
- `engine/` — 零依赖 Python 3.10+ 确定性引擎（含 `static_audit.py` 统一静态代码审查与 `--git-diff` 增量模式）
- `skills/` — **唯一事实源**（13 个 Skill，每个含 `RULES.md` + `SKILL.md` ≤150 行 + `references/` + `templates/`）
- `adapters/`、`cli/`、`assets/`、`locale/`、`icon.svg`、`package.json`、`plugin.json`、`.claude-plugin/`、`cordis.patch.yml` — 单 npm 包多 Agent 插件适配层（DSH Bundle / OpenCode v2 / Agent Plugins 1.1.0 / Claude Code / `npx ic-skills`）
- `.agents/`、`.claude/`、`.cursor/`、`.dsh/`、`.opencode/`、`skills-manifest.json` — 由 `tools/sync_targets.py` 自动生成并受 CI `--check` 门禁保护
- `INSTALL.md`、`install.sh`、`CHANGELOG.md` — 多端安装指南、零 Python POSIX 安装脚本与版本变更日志（`install.py` 仅作可选兼容后备）
- `tools/`、`scripts/` — `fe_assist.py`、`sync_targets.py`、`validate_repo.py`、`run_primitive_checks.py` 与 `verify-npm-compat.mjs` 多端规范兼容校验
- `evals/` — `cases.yaml`（覆盖全部 13 个 Skill，共 26 条正向/越界用例）
- `examples/` — 端到端参考 IP `fe_axi_csr_cdc_bridge`（含定向冒烟 TB 与脱敏报告）
- `tests/` — 纯 `unittest` 引擎单测、`bad_rtl/` 反例夹具及 `vcs_logs_real/` 脱敏日志夹具

## 常用验证命令

```bash
python3 tools/validate_repo.py --require-all-skills
python3 tools/sync_targets.py --check
python3 -m unittest discover -s tests -v
python3 tools/run_primitive_checks.py
sh -n install.sh && sh install.sh --target all --dry-run
npm run verify
```

## 文档与术语规范

- **主语言**：中文为主，简洁工程化表达；专业术语保留标准英文缩写，首次出现时展开（详见 [`shared/glossary.md`](shared/glossary.md)）。
- **跨团队评审报告**：模板支持中文 / 英文 / 双语切换；`Findings Register` 字段严格采用工业标准英文枚举（`Pending`、`Fix RTL`、`Fix SDC`、`Fix lint setup`、`Waive`、`Need more info`）。
- **开源协议**：[Apache-2.0](LICENSE)。
