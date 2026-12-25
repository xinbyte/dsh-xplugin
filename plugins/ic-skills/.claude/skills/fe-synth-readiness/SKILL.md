---
name: fe-synth-readiness
description: Strictly read-only pre-synthesis structural gate using Yosys (`proc` latch detection + `check -assert` + `stat` cell/FF/latch/logic-depth summary).
version: 1.0.0
mode: read-only
tools_required:
  - python3
tools_optional:
  - yosys
  - slang
---

# fe-synth-readiness — Yosys 综合前结构预检（严格只读）

利用开源 `Yosys` 在无工艺库环境下执行综合前结构性预检，**同时捕获 `proc` 阶段的 Latch 推断与 `check -assert` 结构错误**，并统计 FF/Latch/单元数量与潜在面积异常。证据等级：**L3 `PRE_SYNTH_OK`**（不替代商业综合与时序签核）。

## Use when
- RTL 通过静态 Lint 后、进入商业综合（DC/Genus）或 FPGA 实现前的快速结构筛查。
- 排查隐式锁存器、未驱动/多驱动连线、组合环与异常 FF/RAM 推断。

## Do NOT use when
- 需要修改 RTL 消除 Latch（转用 `fe-rtl-design`）。
- 需要工艺库 PPA 优化、P&R 或 STA Signoff（超出前端范围）。

## Input / Output Contract
- **Inputs**：RTL 文件/Filelist、顶层模块名（全只读）。
- **Outputs**：`synth_readiness.md`（基于 `templates/synth_readiness_template.md`）、`yosys_raw.log`、`yosys_diags.json`。

## Workflow
1. **探活并锁定输入指纹**：
   ```bash
   python3 engine/env_probe.py --tools yosys slang
   python3 engine/fingerprint.py snapshot <rtl_files> --out <out>/pre_sha256.json
   ```
   缺少 `yosys` 时标 `MISSING_TOOL / NOT_RUN` 并终止（`FE-SYN-005`）。
2. **运行 Yosys 综合前检查（严禁加 `-q`）**：
   ```bash
   yosys -p "read_verilog -sv <files>; hierarchy -check -top <top>; proc; opt; check -assert; stat" > <out>/yosys_raw.log 2>&1
   ```
   含复杂 SV 接口/结构体时，可配合 `yosys-slang` 插件使用 `read_slang`。
3. **确定性日志解析**：
   ```bash
   python3 engine/diag_parser.py parse <out>/yosys_raw.log --tool yosys --out <out>/yosys_diags.json
   python3 engine/diag_parser.py scan-log <out>/yosys_raw.log --exit-code <code>
   ```
   重点核查 `PROC_LATCH`（避开 `No latch inferred` 误报）与 `CHECK_ASSERT`。
4. **提取资源与异常评估**：调用 `parse_yosys_stat` 汇总 wires/cells/FF/latch/memories，标记异常值与风险。
5. **只读核验与报告输出**：验证 `engine/fingerprint.py verify` 通过，按模板产出 `synth_readiness.md` 并显式声明证据等级为 `L3 PRE_SYNTH_OK`。

## Exit Criteria & Escalation
- **完成条件**：`PROC_LATCH == 0`、`CHECK_ASSERT == 0`、`latch_cells == 0`、SHA-256 零篡改。
- **升级条件**：Yosys 0.33 原生 SV 前端不支持特定语法（如复杂 unpacked struct/interface）时，记录报错并建议 `yosys-slang` 或商业 Elaboration；连续 **3 轮**不收敛则升级。

## References & Templates
- [`references/yosys_pitfalls.md`](references/yosys_pitfalls.md) — Yosys `proc` 陷阱与 `yosys-slang` 说明
- [`templates/synth_readiness_template.md`](templates/synth_readiness_template.md) — 综合前预检报告模板
