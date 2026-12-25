# 架构设计说明（ARCHITECTURE）

本仓库为 **数字 IC 前端设计全流程 Agent Skills 体系**（`github.com/xinbyte/dsh-xplugin/tree/main/plugins/ic-skills`），采用 **Apache-2.0** 协议发布，面向 ASIC / SoC / 大型 FPGA 资深数字前端工程师与主流 AI Coding Agent。

## 1. 核心架构决策记录（ADR）

### ADR-001：严格范围边界（Pure Digital Front-End）
- **决策**：100% 聚焦数字 IC 前端设计工程师完整工作流（需求与微架构、可视化、CSR、总线、RTL、静态 Lint、综合前检查、CDC/RDC、低功耗 UPF、SoC 集成、前端 SDC 意图、评审与交付）。
- **明确剔除**：后端物理设计（Floorplan / P&R / CTS / Routing / STA Signoff / DRC / LVS / GDSII）、纯模拟/RF/AMS 设计、以及仿真/UVM/覆盖率驱动验证（仅在 `fe-review-handoff` 定义 FE→DV 接口与交付契约）。
- **原因**：保持每个 Skill 的规则密度与工程确定性，避免跨 14 个领域的泛化稀释单点深度。

### ADR-002：单一事实源（SSOT）与多端零漂移同步
- **决策**：所有技能仅在 `skills/<name>/` 维护一份权威源码。由零依赖脚本 [`tools/sync_targets.py`](tools/sync_targets.py) 自动生成并校验：
  - `.agents/skills/<name>/`（Antigravity / Codex / DSH & OpenCode 兼容目录）
  - `.claude/skills/<name>/`（Claude Code / OpenCode 兼容目录）
  - `.cursor/rules/<name>.mdc`（Cursor Rules 投影）
  - `.dsh/skills/<name>/`（DeepSeek Harness 原生目录）
  - `.opencode/skills/<name>/`（OpenCode 原生目录）
  - `skills-manifest.json`（机器可读注册表，供工具与 CI 消费）
- **门禁**：CI 执行 `python3 tools/sync_targets.py --check`，只要出现 1 字节漂移立即失败。

### ADR-003：三层权威契约（Three-Tier Authority）
每个 Skill 必须遵循严格优先级：
1. **`RULES.md`（最高权威）**：永久编号规则（如 `FE-LINT-001`），规则号**永不复用或重排**。每条规则含 `MUST`/`MUST NOT`、`Why` 与 `Check`。
2. **`SKILL.md`（操作手册，严格 ≤ 150 行）**：YAML Frontmatter + `Use when` / `Do NOT use when` + 输入输出契约 + 编号步骤流 + 退出与 3 轮不收敛升级条件。
3. **`references/`、`templates/`、`scripts/`（按需加载）**：大体积参考表、检查清单、模板和脚本按步骤渐进读取，避免上下文膨胀。

冲突裁决顺序：`RULES.md` > `SKILL.md` > `references/` & `templates/`。

### ADR-004：零 Python 安装 + 零第三方依赖确定性引擎（Air-gapped Ready）
- **决策**：**安装阶段零 Python 依赖**，统一由纯 POSIX `install.sh` 与 [`INSTALL.md`](INSTALL.md) Agent 安装提示词原生分发至 `dsh` / `opencode` / `agents` / `claude` / `cursor`（`install.py` 仅作可选兼容后备）。运行时 `engine/` 与 `tools/` 全部使用 **Python 3.10+ 标准库**，零第三方 `pip` 依赖。
- **分工原则**：大模型只负责架构权衡、代码实现、根因分析与方案建议；凡是文件哈希（SHA-256）、工具探测、诊断解析（`slang`/`verilator`/`verible`/`yosys`/`SpyGlass`）、违规跨轮次指纹追踪、报告完整性检查、模块图与组合环预检，一律由确定性脚本执行。

### ADR-005：只读评审与证据不越级契约
- **只读评审 Skill**（`fe-lint-gate`、`fe-synth-readiness`、`fe-cdc-rdc-review`、`fe-review-handoff`）严禁修改用户的 RTL、SDC、Waiver 或 Filelist，并通过 `engine/fingerprint.py` 在运行前后比对 SHA-256。
- **证据等级不可越级**：
  1. `SYNTAX_OK`（`slang` / `verilator` 语法与语义编译通过）
  2. `LINT_CLEAN`（多引擎静态 Lint 无未解释违规）
  3. `PRE_SYNTH_OK`（`yosys` `proc` 零 Latch + `check -assert` 通过）
  4. `STRUCTURAL_CDC_PRECHECK`（开源双通道 RTL→SDC 交叉预检）
  5. `COMMERCIAL_SIGNOFF`（SpyGlass / JasperGold / Questa CDC / Formality / PrimeTime 等商业签核工具报告）
- **严禁工具缺失时伪造 PASS**：工具未安装时必须标注 `MISSING_TOOL / NOT_RUN` 或 `BLOCKED`。

### ADR-006：黄金原语库与反例驱动门禁
- `primitives/` 提供 8 个工艺无关可综合 SV-2017 原语（ICG、2-FF 同步器、脉冲同步器、复位同步桥、Skid Buffer、同步 FIFO、异步格雷码 FIFO、轮询仲裁器）。
- `tests/fixtures/bad_rtl/` 提供故意埋雷的反例 RTL，用于验证静态规则引擎与 EDA 工具回归能够 **100% 精准检出**。

### ADR-007：开源协议合规隔离
- 本仓库采用 Apache-2.0。所有原语、规则、文档与脚本均基于公开标准（IEEE 1800-2017、IEEE 1801 UPF、IEEE 1685 IP-XACT、AMBA 规范、SystemRDL 2.0、lowRISC Style Guide、Cummings 经典论文）及 Apache-2.0/MIT 最佳实践原创编写。
- 严禁拷贝任何 BSL-1.1（如 `Gateflow-Plugin`）或 GPL 代码。

### ADR-008：商用 VCS + Verdi 优先、开源兜底双轨调度
- **决策**：在检测到 Synopsys `vcs` + `verdi` 可用且 License 正常时，强制优先启用 Tier 1 商用前端流（`vlogan -kdb +lint=all,noVCDE` + `vcs -kdb=only +lint=all,noVCDE` + `verdi -dbdir simv.daidir` 静态走查，`vc_static_shell`/`spyglass` 优先于开源预检）；无商用工具或 License 不可用（`VCS_LICENSE_UNAVAILABLE`）时自动诚实降级至 Tier 2 开源确定性工具链（`slang` / `verilator` / `verible` / `yosys` / `naja-scope`）。
- **边界**：VCS/Verdi 在本仓库中用于纯前端编译、Elaboration、静态 Lint、KDB 架构走查以及模块级定向冒烟自测（`fe-unit-smoke-tb`），严禁引入大型 UVM/覆盖率签核验证平台。
- **规范来源**：详见 [`shared/toolchain_priority.md`](shared/toolchain_priority.md)。

### ADR-009：Human-in-the-Loop Co-Pilot Principle（人为主体副驾驶原则）
- **决策**：坚持“**决策权归人、Diff 优先小步可控、机械活全自动化**”。架构/折中/RTL 最终改动与 Waiver 由工程师拍板；修改已有 RTL 须优先呈现最小 Diff 或 `//@` 骨架，严禁未经确认重写已有逻辑；例化生成、增量静态扫雷、VCS/Verdi 命令拼装与位宽/FIFO/4KB 计算全部交给纯标准库 CLI（`tools/fe_assist.py` 与 `engine/static_audit.py`）。
- **规范来源**：详见 [`shared/human_in_the_loop.md`](shared/human_in_the_loop.md)。

## 2. 仓库分层视图

```mermaid
flowchart TB
  subgraph SSOT["Single Source of Truth"]
    SH["shared/ 公共知识底座"]
    PR["primitives/ 黄金原语库"]
    EN["engine/ 零依赖确定性引擎"]
    SK["skills/ 13 个核心前端 Skill"]
    MC["mcp/ MCP Server 预设"]
  end

  subgraph GEN["Generated Mirrors (sync_targets.py)"]
    AG[".agents/skills/"]
    CL[".claude/skills/"]
    CU[".cursor/rules/"]
    DS[".dsh/skills/"]
    OP[".opencode/skills/"]
    MF["skills-manifest.json"]
  end

  subgraph QA["Verification & CI"]
    VR["tools/validate_repo.py"]
    UT["tests/test_engine_*.py"]
    PC["tools/run_primitive_checks.py"]
    IN["sh install.sh --dry-run"]
  end

  SK --> GEN
  SH & PR & EN --> SK
  SSOT & GEN --> QA
```

## 3. 失败恢复与熔断策略
详规见 [`shared/failure_recovery.md`](shared/failure_recovery.md)。所有异常被归入 12 类失败模式并映射到 3 种确定性策略：
- `refine`：保留产物，定向修复缺陷并回退指定步骤
- `regenerate`：丢弃坏产物，修正参数/输入后重跑生成器
- `escalate`：立即停机，保留证据与候选方案交由工程师裁决（连续 **3 轮**不收敛强制升级）
