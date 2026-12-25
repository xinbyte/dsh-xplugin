---
name: fe-review-handoff
description: Strictly read-only senior front-end Code Review, documentation aggregation, and OpenTitan-style FE->DV / FE->PD handoff signoff checklist validated by `report_checker.py`.
version: 1.0.0
mode: read-only
tools_required:
  - python3
tools_optional:
  - vcs
  - verdi
  - vc_static_shell
  - spyglass
  - slang
  - verilator
  - yosys
  - naja-scope
---

# fe-review-handoff — 资深前端 Code Review 与 FE→DV / FE→PD 签核交付

严格只读的最终评审与交付聚合 Skill：对标 OpenTitan Signoff Checklist，核验所有上游产物哈希一致、证据等级如实标注、无未签字 `Pending` 项，输出完整的 **FE→DV** 与 **FE→PD** 交付包清单（**不包含** DV UVM 验证或 PD 后端实现）。

## Use when
- IP / 子系统完成 RTL、Lint、综合预检、CDC/RDC、UPF 与初始 SDC 后，准备发起资深前端 Code Review 或正式交付 DV / PD。
- 聚合分散的设计文档、寄存器文档、波形与检查日志形成单一交付摘要。

## Do NOT use when
- 需要修改代码或补充约束（回退对应 `fe-rtl-design` / `fe-sdc-intent`）。
- 编写 UVM Testbench / Coverage Plan 或执行 P&R / STA Signoff。

## Input / Output Contract
- **Inputs**：冻结的 RTL/Filelist、`spec.json`、`.rdl`/生成物、`fe_intent.sdc`、`design.upf`、以及 `fe-lint-gate` / `fe-synth-readiness` / `fe-cdc-rdc-review` 输出报告（全只读）。
- **Outputs**：`handoff_checklist.md`（基于 `templates/handoff_checklist_template.md`）+ 统一 SHA-256 交付清单 JSON。

## Workflow
1. **快照并核对版本一致性**：
   ```bash
   python3 engine/env_probe.py --json
   python3 engine/fingerprint.py snapshot <all_deliverables> --out <out>/handoff_sha256.json
   ```
   确认 Lint/Synth/CDC 报告引用的 RTL 哈希与当前冻结版本完全相同（`FE-HO-005`）。
2. **资深前端 Code Review 与统一静态审计**：运行 `python3 engine/static_audit.py <rtl_files> --format md`（PR 增量可用 `--git-diff`），对照 `references/senior_review_rubric.md` 审查；具备 Verdi KDB 时优先用 `verdi -dbdir simv.daidir`（无头 `-batch` 需 `DISPLAY`+`XAUTHORITY` 或 `xvfb-run -a`）辅助走查。
3. **汇总双轨门禁证据矩阵**：如实填写每一道门禁的 Tier（`commercial_vcs_verdi` / `oss_fallback`）、证据等级（`L1`–`L5`）与工具版本；License 失效标 `VCS_LICENSE_UNAVAILABLE`，未执行标 `MISSING_TOOL / NOT_RUN`。所有豁免与签核均由具名工程师拍板（`shared/human_in_the_loop.md`）。
4. **填写 FE→DV 与 FE→PD 交付清单**：确认 `spec.json`、CSR 同源产物、时钟/复位/电源域矩阵与已知限制完整。
5. **运行确定性终检门禁**：
   ```bash
   python3 engine/fingerprint.py verify <out>/handoff_sha256.json <all_deliverables>
   python3 engine/report_checker.py <out>/handoff_checklist.md --require-confirmation
   ```

## Exit Criteria & Escalation
- **完成条件**：所有交付物哈希一致、`report_checker.py --require-confirmation` 返回 `PASS`、无 `Pending` 或未豁免阻断项。
- **升级条件**：任一门禁缺报告、哈希错配或存在未具名 Waiver 时，**阻止 Handoff 签核**并升级给设计负责人。

## References & Templates
- [`references/senior_review_rubric.md`](references/senior_review_rubric.md) — 资深前端 Code Review 评分表与交付边界
- [`templates/handoff_checklist_template.md`](templates/handoff_checklist_template.md) — OpenTitan 风格 FE→DV / FE→PD 签核清单模板
