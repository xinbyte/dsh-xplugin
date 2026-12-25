---
name: fe-rtl-design
description: Execute two-stage synthesizable SystemVerilog-2017 RTL design (proposal + //@ skeleton, then golden-primitive implementation and self-check against 15 traps).
version: 1.0.0
mode: read-write
tools_required:
  - python3
tools_optional:
  - vcs
  - vlogan
  - verdi
  - slang
  - verilator
  - verible-verilog-lint
  - verible-verilog-format
  - yosys
---

# fe-rtl-design — 两段式可综合 SystemVerilog-2017 RTL 设计

采用 **Phase A（设计提案 `proposal.md` + `//@` 骨架）→ Phase B（复用 `primitives/` 黄金原语填充可综合 SV-2017 实现 + 确定性 Lint 自检）** 的两段式架构，彻底消除 LLM 一次性盲写 RTL 的结构性 Bug。

## Use when
- 已有冻结的 `spec.json` / `arch_spec.md`，需要编写可综合 SystemVerilog-2017 RTL 模块。
- 根据工程师在只读评审报告中批准的 `Fix RTL` 决定执行定向修复。

## Do NOT use when
- 需求与接口契约尚未确定（先用 `fe-spec-arch`）。
- 用户要求的是只读 Lint / 综合预检 / CDC 评审（严禁改代码，转用 Group B）。
- 涉及 CSR 寄存器块手写（必须走 `fe-csr-rdl` 生成）。

## Input / Output Contract
- **Inputs**：`spec.json`、`arch_spec.md`、可选现有 RTL（修复场景）。
- **Outputs**：`proposal.md` + `rtl/<module>.sv`（含 `//@` 骨架阶段及完整实现）+ P1–P7 自检摘要与真实工具检查日志。

## Workflow
1. **通读规则与编码底座**：加载 `RULES.md`、`shared/sv_coding_style.md`、`shared/fe_anti_patterns.md`、`shared/toolchain_priority.md`。
2. **Phase A — 设计提案与 `//@` 骨架**：按 `templates/proposal_template.md` 写出模块层次、状态机表、原语复用映射与流水线时序；生成仅含参数、端口、类型、原语例化与 `//@` 方向注释（标注流向/位宽/复位/状态转移）的 `.sv` 骨架。
3. **契约核对**：确认骨架端口与 `spec.json` 100% 一致（`FE-RTL-006`）。
4. **Phase B — 实现与黄金原语复用**：在骨架中填入可综合 SV-2017 逻辑；严格遵守 `$clog2(1)` 保护、`always_comb` 默认赋值、单一复位极性、`prim_*` 原语复用。
5. **双轨静态自检与工具闭环**：
   - 运行 `python3 engine/env_probe.py --json` 与 `python3 engine/design_graph.py rtl rtl/<module>.sv --top <module>`。
   - **Tier 1（首选）**：若 `commercial_vcs_verdi` 可用，执行 `vcs -full64 -sverilog -kdb=only +lint=all,noVCDE -top <module> rtl/<module>.sv`（配合 `verdi -dbdir simv.daidir` 或 `xvfb-run -a` 静态走查）。
   - **Tier 2（兜底）**：若缺失或 `VCS_LICENSE_UNAVAILABLE`，诚实记录并运行 `slang` / `verilator --lint-only -Wall` / `verible-verilog-lint`。
6. **P1–P7 写后核查**：逐项对照 `references/two_stage_guide.md` 输出自检表，移交 `fe-lint-gate` 与 `fe-synth-readiness`。

## Exit Criteria & Escalation
- **完成条件**：所有可用静态检查工具零错误/零未解释警告，P1–P7 全通过，端口与 `spec.json` 一致。
- **升级条件**：同一缺陷连续 **3 轮** `refine` 不收敛，或发现 `spec.json` 存在内在矛盾，立即停机升级工程师裁决。

## References & Templates
- [`references/two_stage_guide.md`](references/two_stage_guide.md) — `//@` 骨架注释契约与黄金原语选用指南
- [`templates/proposal_template.md`](templates/proposal_template.md) — Phase A 设计提案模板
- [`templates/sv_module_skeleton.sv`](templates/sv_module_skeleton.sv) — 标准 `//@` SV-2017 模块骨架模板
