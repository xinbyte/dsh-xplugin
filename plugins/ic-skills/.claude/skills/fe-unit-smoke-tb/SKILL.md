---
name: fe-unit-smoke-tb
description: Author and execute lightweight, standalone SystemVerilog directed unit smoke testbenches (VCS+FSDB+Verdi Tier 1, Verilator/Icarus Tier 2 fallback) with watchdog and 3-layer log checks; NO UVM or coverage signoff platforms.
version: 1.0.0
mode: read-write
tools_required:
  - python3
tools_optional:
  - vcs
  - verdi
  - verilator
  - iverilog
---

# fe-unit-smoke-tb — 前端模块级定向冒烟自测（VCS + FSDB + Verdi）

专为数字前端设计工程师日常自测打造的**轻量级定向冒烟 TB 技能**。严格禁止大型 UVM、随机约束覆盖率签核平台；所有产物仅限无外部依赖的纯 SV 自检 TB、脱敏冒烟报告与一键开波命令。

## Use when
- 新写或修改 RTL 模块后，需要快速跑通复位、基本功能、边界与反压定向自检。
- 需要用 VCS + FSDB 导出波形并通过 Verdi 一键秒开定位问题。

## Do NOT use when
- 构建芯片级/IP 级 UVM Testbench、随机激励 VIP 或功能覆盖率签核平台（超出前端范围）。
- 仅执行静态 Lint、综合预检或只读 CDC 审查（转用 `fe-lint-gate` / `fe-synth-readiness` / `fe-cdc-rdc-review`）。

## Input / Output Contract
- **Inputs**：待测 RTL、`filelist.f`（可选 `spec.json`）。
- **Outputs**：`tb/tb_<module>_smoke.sv`、`reports/smoke_tb_report.md`、一键 `verdi -dbdir simv.daidir -ssf wave.fsdb` 调试命令。

## Workflow
1. **双轨环境探活**：
   ```bash
   python3 engine/env_probe.py --json
   ```
   若 `commercial_vcs_verdi` 可用则走 Tier 1（VCS+FSDB+Verdi）；否则降级 Tier 2（`verilator --binary` / `iverilog` + VCD）。
2. **编写定向自检 TB**：基于 `templates/tb_smoke_template.sv`，必须包含：
   - 独立时钟与异步/同步复位释放检查
   - 基本功能定向用例 + 边界/反压用例
   - 独立看门狗超时（触发 `[FINISH] FAIL`）
   - 条件编译 `$fsdbDumpfile("wave.fsdb"); $fsdbDumpvars(0, <tb>);`（`+define+DUMP_FSDB`）
   - 唯一结束标记 `[FINISH] PASS` / `[FINISH] FAIL`
3. **运行并执行严格 3 层日志校验**：
   ```bash
   python3 skills/fe-unit-smoke-tb/scripts/run_smoke_tb.py \
     --filelist rtl/filelist.f --tb tb/tb_<module>_smoke.sv --top tb_<module>_smoke
   ```
4. **输出调试命令与失败升级**：无论 PASS/FAIL 均输出 `verdi -dbdir simv.daidir -ssf wave.fsdb`；若 FAIL，只提供根因与 ≥2 个修复选项，**严禁擅自弱化断言**（`FE-STB-006`）。
5. **归档脱敏报告并清理临时产物**：仅保留 TB 源码与脱敏报告，删除 `simv*`/`csrc/`/`*.fsdb`（`FE-STB-007`）。

## Exit Criteria & Escalation
- **完成条件**：3 层日志校验全通过（非空 + 零 `[FAIL]`/`Error-`/`Fatal` + 含 `[FINISH] PASS`），报告记录工具版本、证据等级与 `VERDI_CMD`。
- **升级条件**：连续 **3 轮**修复仍未通过或 `VCS_LICENSE_UNAVAILABLE` 无兜底仿真器时，保留现场与波形命令交工程师接管。

## References & Templates
- [`scripts/run_smoke_tb.py`](scripts/run_smoke_tb.py) — VCS+FSDB 优先 / 开源兜底冒烟执行与 3 层日志校验器
- [`references/smoke_tb_guide.md`](references/smoke_tb_guide.md) — 定向冒烟 TB 编写规范与 Verdi 开波说明
- [`templates/tb_smoke_template.sv`](templates/tb_smoke_template.sv) — 标准零依赖 SV 定向自检 TB 模板
