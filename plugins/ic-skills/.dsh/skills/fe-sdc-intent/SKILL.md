---
name: fe-sdc-intent
description: Author and audit front-end initial SDC timing intent (`create_clock`, generated clocks, clock groups, `set_max_delay -datapath_only`, IO budgets) without coarse `set_false_path` anti-patterns.
version: 1.0.0
mode: read-write
tools_required:
  - python3
tools_optional:
  - slang
  - verilator
---

# fe-sdc-intent — 前端初始 SDC 时序意图编写与审计

由前端设计工程师维护与审计的**初始 SDC 时序意图**（`fe_intent.sdc`）：确保时钟覆盖无盲区、异步关系明确、跨时钟域优先使用带上限的 `set_max_delay -datapath_only` 而非粗暴 `set_false_path`。明确不包含后端 MMMC / OCV / CTS / STA Signoff。

## Use when
- 新模块/子系统完成 RTL 后，编写交给综合与 `fe-cdc-rdc-review` 使用的初始 `fe_intent.sdc`。
- 审计现有 SDC 是否存在漏约束时钟、缺失 `set_clock_groups` 或掩盖 skew 的粗暴 `set_false_path`。

## Do NOT use when
- 仅执行只读 CDC/RDC 交叉审查（转用 `fe-cdc-rdc-review`）。
- 后端 CTS / 多工艺角 STA Signoff 约束收敛（超出前端范围）。

## Input / Output Contract
- **Inputs**：`spec.json` / `arch_spec.md` 时钟与接口预算、RTL 文件、可选现有 `.sdc`。
- **Outputs**：`fe_intent.sdc`（基于 `templates/fe_intent_template.sdc`）+ 约束覆盖审查报告。

## Workflow
1. **核对时钟与端口契约**：对照 `spec.json` 的 `clocks`、`resets` 与 `ports` 清单。
2. **编写/审查时钟定义**：补齐主时钟 `create_clock` 与衍生/分频/门控时钟 `create_generated_clock`。
3. **声明时钟组与异常约束**：
   - 异步时钟使用 `set_clock_groups -asynchronous`。
   - 异步 FIFO 格雷码与同步器路径使用 `set_max_delay -datapath_only`（阈值 ≤ `min(Tsrc, Tdst)`），禁用无理由跨时钟 `set_false_path`（`FE-SDC-003`）。
   - 每条 `set_multicycle_path` / `set_false_path` 前写明架构依据与失效条件。
4. **添加端口预算**：按 `spec.json` 频率与接口占比填写 `set_input_delay` / `set_output_delay`。
5. **交叉验证覆盖率**：
   ```bash
   python3 skills/fe-cdc-rdc-review/scripts/cdc_crosscheck.py --rtl <files.sv> --sdc fe_intent.sdc
   ```
   确保 `missing_in_sdc` 为空、`coarse_clock_false_paths` 为空（或均附具名理由）。

## Exit Criteria & Escalation
- **完成条件**：`cdc_crosscheck.py` 确认时钟 100% 覆盖、无未说明的粗暴 `set_false_path`、每条例外均有注释依据。
- **升级条件**：多时钟相位关系或外部 IO 预算缺失时，停止猜测并向架构/系统团队确认。

## References & Templates
- [`references/sdc_best_practices.md`](references/sdc_best_practices.md) — 前端 SDC 编写禁忌与 `max_delay` 计算准则
- [`templates/fe_intent_template.sdc`](templates/fe_intent_template.sdc) — 干净的前端初始 SDC 模板
