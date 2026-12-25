---
name: fe-bus-protocol
description: Design and audit synthesizable AMBA AXI4/AXI4-Lite/AXI4-Stream, APB3/4, AHB/AHB5, CHI, and TileLink 1.7.1 interfaces and adapters against protocol invariants.
version: 1.0.0
mode: read-write
tools_required:
  - python3
tools_optional:
  - slang
  - verilator
  - yosys
---

# fe-bus-protocol — 片上总线协议设计与合规审计

面向 AMBA AXI4 / AXI4-Lite / AXI4-Stream、APB3/4、AHB/AHB5、CHI 与 TileLink 1.7.1 的可综合接口适配器设计、Skid Buffer 时序切拍与前端协议合规审计（不含 VIP/UVM 验证平台）。

## Use when
- 编写或封装标准片上总线 Master/Slave 接口、协议桥接器（如 AXI4-Lite→APB）或 Register Slice。
- 审计现有总线 RTL 是否存在 `valid` 依赖 `ready`、跨 4KB/1KB 边界、`WLAST`/`WSTRB` 错位或 `ready` 长组合链。

## Do NOT use when
- 仅设计寄存器映射表（转用 `fe-csr-rdl`）。
- 编写总线 UVM VIP 或随机激励测试平台（超出 FE 范围）。

## Input / Output Contract
- **Inputs**：`spec.json` 接口定义、目标总线协议与位宽/ID/突发参数、或待审计的 `.sv` 文件。
- **Outputs**：协议适配器/封装 `.sv`（复用 `primitives/prim_skid_buf.sv`）+ 基于 `templates/bus_compliance_checklist.md` 的合规审查表。

## Workflow
1. **通读协议红线**：加载 `RULES.md`、`shared/bus_protocol_rules.md` 及 `references/protocol_matrix.md`。
2. **锁定总线参数与通道清单**：确认数据/地址/ID 位宽、是否支持窄传输/突发/乱序、每条通道的握手与复位状态。
3. **检查关键不变量**：
   - AXI/TL：`valid` 逻辑锥绝不包含同通道 `ready`；`valid && !ready` 保持稳定；复位 `valid=0`。
   - APB：`IDLE→SETUP→ACCESS` 状态合法；读传输 `PSTRB=0`。
   - AHB：地址/数据相位分离；1KB 边界；两拍 `ERROR` 响应。
   - CHI：独立 `LCRDV` 信用池与 `TxnID` 生命周期无环。
4. **插入反压切拍原语**：对模块边界或长组合链例化 `prim_skid_buf` 并说明延迟影响。
5. **静态验证**：运行 `python3 skills/fe-bus-protocol/scripts/axi_static_check.py <files.sv>`、`python3 engine/design_graph.py rtl <files.sv>` 及可用的 `vcs`/`verilator`/`slang` 检查；缺失工具如实标注 `MISSING_TOOL / NOT_RUN`。

## Exit Criteria & Escalation
- **完成条件**：所有 `FE-BUS-*` 合规项有明确 RTL 行号证据，零 `valid→ready` 组合依赖与零组合环。
- **升级条件**：涉及协议子集裁剪（如是否支持 Unaligned/Exclusive/Coherent Snoop）未在 `spec.json` 明确时，提供 ≥2 个选项升级工程师决定。

## References & Templates
- [`scripts/axi_static_check.py`](scripts/axi_static_check.py) — AXI4/Lite/Stream 静态风险扫描脚本
- [`references/protocol_matrix.md`](references/protocol_matrix.md) — 五大总线协议核心约束速查矩阵
- [`templates/bus_compliance_checklist.md`](templates/bus_compliance_checklist.md) — 总线协议前端合规审计表
