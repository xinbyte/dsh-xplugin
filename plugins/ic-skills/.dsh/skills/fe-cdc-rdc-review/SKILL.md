---
name: fe-cdc-rdc-review
description: Strictly read-only dual-channel RTL->SDC CDC/RDC structural pre-signoff verifying 7 sync mechanisms with RTL evidence, reset bridges, and Findings Register.
version: 1.0.0
mode: read-only
tools_required:
  - python3
tools_optional:
  - slang
  - verilator
  - naja-scope
---

# fe-cdc-rdc-review — 独立 RTL→SDC 双通道 CDC/RDC 预签核（严格只读）

采用 **先独立解析 RTL 提取时钟/复位域 → 再独立解析 SDC 提取约束 → 最后交叉核对** 的双通道方法，逐条核查 **7 类合法同步机制** 与 RDC 复位释放安全。证据等级：**L4 `STRUCTURAL_CDC_PRECHECK`**（明确不替代 SpyGlass/Questa CDC 商业签核）。

## Use when
- 需要审查多时钟/多复位 RTL 与对应 SDC 的覆盖率、缺失 `set_clock_groups` 或可疑跨域路径。
- 需要复核商业 CDC/RDC 报告并生成待签字的 `Findings Register` 台账。

## Do NOT use when
- 需要修改 RTL 添加同步器或修改 SDC（转用 `fe-rtl-design` / `fe-sdc-intent`）。
- 仅做单时钟模块静态 Lint（转用 `fe-lint-gate`）。

## Input / Output Contract
- **Inputs**：RTL 源文件/Filelist + SDC 约束文件（缺任一须按 `FE-CDC-002` 询问），可选商业 CDC 报告与 Waiver（全只读）。
- **Outputs**：`cdc_rdc_report.md`（基于 `templates/cdc_rdc_report_template.md`）、`crosscheck.json`、`pre_sha256.json`。

## Workflow
1. **锁定只读指纹**：
   ```bash
   python3 engine/fingerprint.py snapshot <rtl_and_sdc_files> --out <out>/pre_sha256.json
   ```
2. **执行双通道独立提取与交叉核对**：
   ```bash
   python3 skills/fe-cdc-rdc-review/scripts/cdc_crosscheck.py --rtl <files.sv> --sdc <constraints.sdc> --out <out>/crosscheck.json
   ```
   确认脚本先后独立输出 `rtl_clocks` 与 `sdc_clocks`，再计算差集（SDC 漏约束、RTL 未使用时钟、未声明异步关系）。
3. **7 类同步机制与 RDC 证据核查**：对照 `references/cdc_7_mechanisms.md` 核查每一处跨域信号的 RTL 行号证据；仅凭实例名推断的标 `claimed`。同步排查 AP-06 / AP-07 / AP-08 / AP-10 / AP-14。
4. **商业报告归一化（若有）**：通过 `engine/diag_parser.py` 解析 SpyGlass 等报告并按根因分组。
5. **输出报告与只读校验**：填入固定 4 选 1 结论（`fix RTL`/`fix SDC`/`waive`/`not CDC`），运行：
   ```bash
   python3 engine/fingerprint.py verify <out>/pre_sha256.json <rtl_and_sdc_files>
   python3 engine/report_checker.py <out>/cdc_rdc_report.md
   ```

## Exit Criteria & Escalation
- **完成条件**：SHA-256 零篡改、`crosscheck.json` 无未解释遗漏时钟、所有发现均入 `Findings Register` 且 `report_checker.py` 通过。
- **升级条件**：缺少 SDC 或时钟关系意图不明时立即提问升级；连续 **3 轮**不收敛则升级。

## References & Templates
- [`scripts/cdc_crosscheck.py`](scripts/cdc_crosscheck.py) — 零依赖双通道 RTL→SDC 时钟交叉核对脚本
- [`references/cdc_7_mechanisms.md`](references/cdc_7_mechanisms.md) — 7 类合法 CDC 同步机制与 RDC 核查标准
- [`templates/cdc_rdc_report_template.md`](templates/cdc_rdc_report_template.md) — CDC/RDC 预签核报告与台账模板
