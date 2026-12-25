---
name: fe-csr-rdl
description: Author Accellera SystemRDL 2.0 single-source-of-truth CSR definitions and generate SV regblocks, C headers, docs, and IP-XACT via PeakRDL without hand-writing CSR RTL.
version: 1.0.0
mode: read-write
tools_required:
  - python3
tools_optional:
  - peakrdl
  - slang
  - verilator
---

# fe-csr-rdl — SystemRDL 2.0 + PeakRDL 单一事实源 CSR 自动化

以 Accellera SystemRDL 2.0（`.rdl`）为唯一事实源，通过 PeakRDL 全家桶一键同步生成可综合 SystemVerilog 寄存器块、C 头文件、Markdown/HTML 文档与 IEEE 1685 IP-XACT。**严禁手写或手改生成的 CSR RTL。**

## Use when
- 为新 IP / 子系统设计寄存器映射（地址偏移、字段权限、`W1C`/`RC`/`RW` 副作用、复位值）。
- 修改现有 `.rdl` 后需要同步重生成 SV/C/文档/IP-XACT 并核对零漂移。
- 审计外部寄存器握手、硬件/软件写冲突优先级与 CDC 边界。

## Do NOT use when
- 设计非寄存器的数据通路控制逻辑（转用 `fe-rtl-design`）。
- 仅需绘制寄存器位域可视化图片（转用 `fe-diagram-wave`）。
- 编写寄存器 UVM RAL 序列或固件驱动测试。

## Input / Output Contract
- **Inputs**：`arch_spec.md` 中的寄存器表与总线类型（`axi4-lite` / `apb4` / `apb3`）。
- **Outputs**：`<ip>_csr.rdl`（源头）及 PeakRDL 生成的 `out/regblock/`、`out/<ip>_regs.h`、`out/<ip>_regs.md`、`out/<ip>_ipxact.xml`。

## Workflow
1. **通读规则并探活 PeakRDL**：
   ```bash
   python3 engine/env_probe.py --tools peakrdl slang verilator
   ```
   若缺少 `peakrdl`，按 `FE-CSR-005` 仅交付校验后的 `.rdl` 源并标注 `MISSING_TOOL / NOT_RUN`。
2. **编写/更新 SystemRDL 2.0**：按 `templates/sample_ip_csr.rdl` 与 `references/systemrdl_quickref.md` 写明每个字段的 `sw`、`hw`、`onwrite`/`onread`、`reset` 与 `desc`。
3. **核查地址对齐与 CDC 边界**：确认无地址/位域重叠；标记跨时钟域寄存器（`hw` 侧连接 `prim_flop_2sync`/`prim_pulse_sync` 或 `external` 握手接口）。
4. **运行 PeakRDL 生成全套产物**：
   ```bash
   peakrdl regblock <ip>_csr.rdl -o out/regblock --cpuif axi4-lite
   peakrdl c-header <ip>_csr.rdl -o out/<ip>_regs.h
   peakrdl markdown <ip>_csr.rdl -o out/<ip>_regs.md
   peakrdl ipxact   <ip>_csr.rdl -o out/<ip>_ipxact.xml
   ```
5. **复检零漂移与 Lint**：在有 `verilator`/`slang` 时对生成 SV 跑编译检查；CI 中重跑生成并检查 `git diff --exit-code`。

## Exit Criteria & Escalation
- **完成条件**：`.rdl` 符合 `FE-CSR-001`..`006`，PeakRDL 所有可用目标零错误输出，且无手改生成文件。
- **升级条件**：硬件/软件写冲突语义（`hw` vs `sw` 优先级）或跨时钟域同步需求不明确时，提供 ≥2 个方案升级工程师拍板；连续 **3 轮**生成报错则升级。

## References & Templates
- [`references/systemrdl_quickref.md`](references/systemrdl_quickref.md) — 常见 CSR 访问语义、副作用与 PeakRDL CLI 速查
- [`templates/sample_ip_csr.rdl`](templates/sample_ip_csr.rdl) — 标准 SystemRDL 2.0 示例（含 RW/W1C/RO/脉冲）
