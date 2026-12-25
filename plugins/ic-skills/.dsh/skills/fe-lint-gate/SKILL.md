---
name: fe-lint-gate
description: Strictly read-only phased static RTL lint review using slang JSON, verilator SARIF/text, verible-verilog-lint, and commercial SpyGlass reports with SHA-256 integrity checks and Findings Register.
version: 1.0.0
mode: read-only
tools_required:
  - python3
tools_optional:
  - vcs
  - vlogan
  - verdi
  - vc_static_shell
  - spyglass
  - slang
  - verilator
  - verible-verilog-lint
---

# fe-lint-gate — 多引擎静态 Lint 只读分阶段评审

对用户的 RTL、Filelist、Waiver 保持**绝对只读**（前后 SHA-256 强校验），遵循 **VCS + Verdi 优先、开源兜底**双轨调度，整合 `vcs`/`vlogan`、SpyGlass、`slang`、`verilator`、`verible` 日志解析，产出分级根因报告、跨阶段台账与待签字 `Findings Register`。

## Use when
- 需要对 RTL 执行多引擎静态 Lint 评审或复核商业 VCS / SpyGlass 违规报告。
- 设计师修复 RTL 后进入新一轮 Phase 复跑，统计 `new`/`remaining`/`reopened`/`fixed`。

## Do NOT use when
- 用户要求直接修改 RTL 或修复 Lint 警告（转用 `fe-rtl-design`，本 Skill 严格只读）。
- 需要做 Yosys 综合前 Latch/面积检查（转用 `fe-synth-readiness`）。

## Input / Output Contract
- **Inputs**：RTL 文件/Filelist、顶层模块名、可选现有 Lint 报告与 Waiver（全只读）、输出目录。
- **Outputs**：`lint_report.md`、`violations.csv`、`lint_state.json`、`excerpts.md`、`phase_NN/` 指纹与日志。

## Workflow
1. **双轨探活与锁指纹**：
   ```bash
   python3 engine/env_probe.py --json
   python3 engine/fingerprint.py snapshot <filelist_or_rtl> --out <out>/phase_NN/pre_sha256.json
   ```
   若 `commercial_vcs_verdi` 可用则优先 Tier 1；若 License 失败标 `VCS_LICENSE_UNAVAILABLE` 并降级 Tier 2（`FE-LINT-008`）。
2. **执行工具或接收报告**：按 `references/lint_tool_commands.md` 运行 `vcs -full64 -sverilog -kdb=only +lint=all,noVCDE`（或开源 `slang`/`verilator`/`verible`），亦可直接接收用户提供的 SpyGlass/VCS 日志。
3. **先扫日志再解析**：
   ```bash
   python3 engine/diag_parser.py scan-log <out>/phase_NN/run.log --exit-code <code>
   python3 engine/diag_parser.py parse <report> --tool auto --out <out>/phase_NN/violations.json
   ```
   若退出码 4（`BLOCKING`），先报告阻塞或 `license_unavailable` 原因，暂停违规统计。
4. **跨阶段追踪、统一静态审计与摘录上下文**：
   ```bash
   python3 engine/phase_tracker.py --state <out>/lint_state.json --phase phase_NN --rtl-sha256 <hash> --diags <out>/phase_NN/violations.json --ledger-out <out>/violations.csv
   python3 engine/static_audit.py --git-diff --diags <out>/phase_NN/violations.json --format md
   python3 skills/fe-lint-gate/scripts/lint_excerpts.py --diags <out>/phase_NN/violations.json --out <out>/phase_NN/excerpts.md
   ```
5. **逐组读 RTL 写报告**：参考 `excerpts.md`（有 KDB 时可用 `verdi -dbdir simv.daidir` 辅助走查），填入结论、`file:line` 证据、≥2 个处理方案与推荐理由（决策权归人）；保留 `Engineer Confirmation` 为 `Pending`。
6. **只读校验与报告门禁**：
   ```bash
   python3 engine/fingerprint.py verify <out>/phase_NN/pre_sha256.json <filelist_or_rtl>
   python3 engine/report_checker.py <out>/lint_report.md
   ```

## Exit Criteria & Escalation
- **完成条件**：前后 SHA-256 零篡改、`report_checker.py` 返回 `PASS`、所有计数与工具日志对齐。
- **升级条件**：`non_converging: true`（连续 **3 轮**未收敛）或存在阻塞级配置错误时，立即升级工程师裁决。

## References & Templates
- [`scripts/lint_excerpts.py`](scripts/lint_excerpts.py) — 按根因分组自动抽取只读 RTL 上下文片段
- [`references/lint_tool_commands.md`](references/lint_tool_commands.md) — VCS/Verdi/`slang`/`verilator`/`verible`/SpyGlass 命令模板
- [`templates/lint_report_template.md`](templates/lint_report_template.md) — 分阶段评审报告与 `Findings Register` 模板
