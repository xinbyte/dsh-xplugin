---
name: fe-soc-integrate
description: Integrate SoC/subsystem top levels with deterministic Bender/FuseSoC filelists, Emacs verilog-batch-auto wiring, tie-off audits, address-map checks, and pinmux tables.
version: 1.0.0
mode: read-write
tools_required:
  - python3
tools_optional:
  - vcs
  - vlogan
  - verdi
  - bender
  - fusesoc
  - emacs
  - slang
  - verilator
  - pyipxact-de
---

# fe-soc-integrate — SoC 顶层集成、依赖治理与自动连线

治理多 IP 依赖（`Bender.yml` / `Bender.lock` 或 `FuseSoC` CAPI2 `.core`）、执行 Emacs `verilog-batch-auto` 自动连线、核查地址空间与 Pinmux 复位安全态，确保顶层集成可复现、零手工 `.f` 漂移。

## Use when
- 组装多 IP 子系统/SoC 顶层 wrapper、生成确定性 `.f` filelist。
- 更新子模块端口后刷新顶层 `/*AUTOINST*/` / `/*AUTOWIRE*/` 自动连线。
- 审计 Pinmux 默认复位态、悬空输入（`PINMISSING`）与地址映射重叠。

## Do NOT use when
- 设计单个 IP 内部微架构或数据通路（转用 `fe-spec-arch` / `fe-rtl-design`）。
- 涉及 IO Pad 环物理版图或封装 Ballmap 布线（后端 PD / 封装范围）。

## Input / Output Contract
- **Inputs**：子 IP RTL/包文件、IP-XACT/CSR 映射、顶层 `Bender.yml` 或 `.core`、Pinmux 需求表。
- **Outputs**：`top.sv`、`Bender.yml`（及 `Bender.lock`）、确定性 filelist、`pinmux_table.md` 与 `design_graph.py` 集成核查报告。

## Workflow
1. **双轨探活集成工具**：
   ```bash
   python3 engine/env_probe.py --json
   ```
   若 `commercial_vcs_verdi` 可用则优先 Tier 1 VCS+Verdi 顶层 Elaboration 走查；否则诚实降级 Tier 2（`VCS_LICENSE_UNAVAILABLE` / `MISSING_TOOL`）。
2. **治理依赖与生成 Filelist**：按 `templates/Bender.yml` 锁定 IP 版本（`Bender.lock`）或使用 FuseSoC 严格分离 `files_rtl` 与 `files_tb`；禁止手改生成的 `.f`。
3. **顶层自动连线**：若采用 Emacs `verilog-mode` 且 `emacs` 可用，执行：
   ```bash
   emacs --batch <top.sv> -f verilog-batch-auto
   git diff --exit-code <top.sv>
   ```
4. **地址映射与 Pinmux 审查**：确认无地址段重叠（推荐配合 `pyipxact-de` MCP），核查每个双向/输出 IO 的复位默认态与安全上下拉。
5. **层次与连通性预检**：
   - 运行 `python3 engine/design_graph.py rtl <rtl_files> --top <soc_top>`。
   - **Tier 1（首选）**：`vcs -full64 -sverilog -kdb=only +lint=all,noVCDE -top <soc_top> -f <files.f>` + `verdi -dbdir simv.daidir`（无头环境加 `xvfb-run -a` 或有效 `DISPLAY`+`XAUTHORITY`）核查跨层连线。
   - **Tier 2（兜底）**：`verilator --lint-only -Wall --top-module <soc_top>` 排查 `PINMISSING` 与 `MULTIDRIVEN`。

## Exit Criteria & Escalation
- **完成条件**：`Bender.lock`/filelist 一致、`design_graph.py` 无未解释黑盒/环路、零悬空输入端口、Pinmux 默认态安全。
- **升级条件**：若存在 IP 版本冲突或地址段重叠，停止自动裁决并提出方案交由 SoC 架构师确认。

## References & Templates
- [`references/integration_checklist.md`](references/integration_checklist.md) — SoC 顶层集成、Bender/FuseSoC 与 Pinmux 清单
- [`templates/Bender.yml`](templates/Bender.yml) — 标准 `Bender.yml` 依赖清单模板
