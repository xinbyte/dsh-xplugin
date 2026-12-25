---
name: fe-spec-arch
description: Decompose requirements into a senior-grade digital IC front-end microarchitecture spec and machine-readable spec.json interface/timing lock before RTL coding.
version: 1.0.0
mode: read-write
tools_required:
  - python3
tools_optional:
  - naja-scope
---

# fe-spec-arch — 需求澄清、微架构设计与接口契约锁定

将 PRD 或系统需求拆解为可执行的数字 IC 前端微架构文档 `arch_spec.md` 与机器可读契约 `spec.json`（锁定端口、位宽、时钟域、复位极性、握手语义与流水线延迟）。权威层级：`RULES.md` > `SKILL.md` > `references/` & `templates/`。

## Use when
- 新建 IP / 子系统 / 模块，需要将需求转化为微架构与接口契约。
- 修改已有模块接口、时钟/复位拓扑或缓冲策略前需锁定契约。
- 为 `fe-diagram-wave`、`fe-csr-rdl`、`fe-bus-protocol`、`fe-rtl-design` 提供上游事实源。

## Do NOT use when
- 已有冻结的 `spec.json`，仅需编写 RTL（转用 `fe-rtl-design`）。
- 仅需静态 Lint / 综合预检 / CDC 评审（转用对应只读门禁 Skill）。
- 涉及后端 Floorplan/P&R/STA Signoff、模拟电路或 UVM 测试平台搭建。

## Input / Output Contract
- **Inputs**：需求文档 / PRD、顶层参数约束、目标工艺/FPGA 频率预算、可选已有 RTL 文件。
- **Outputs**：`arch_spec.md`（基于 `templates/arch_spec_template.md`）+ `spec.json`（基于 `templates/spec_template.json`）。

## Workflow
1. **通读规则与术语**：加载 `RULES.md` 及仓库 `shared/glossary.md`、`shared/failure_recovery.md`。
2. **识别范围与未决问题**：梳理目标边界、丢包/保序/反压策略、复位极性、时钟关系；缺失关键事实立即按 `FE-SPEC-002` 向工程师提供 ≥2 个方案提问。
3. **建立时钟/复位/电源域矩阵**：列出全部主/衍生时钟、同步/异步关系、复位桥策略及是否涉及掉电域（供 `fe-lowpower-upf` 消费）。
4. **推导带宽、缓冲与定点位宽**：按 `FE-SPEC-004` / `FE-SPEC-005` 写出 FIFO 深度、背压切拍与算术位宽增长公式。
5. **划分层次与复用黄金原语**：明确子模块边界与复用的 `primitives/` 原语（`prim_fifo_async`、`prim_skid_buf`、`prim_rr_arbiter` 等）。
6. **生成契约文件并校验**：写出 `arch_spec.md` 与 `spec.json`，运行确定性校验：
   ```bash
   python3 engine/design_graph.py spec spec.json
   ```
   若基于现有 RTL 演进，同时执行 `python3 engine/design_graph.py rtl <files.sv> --top <top>`。
7. **自检并移交**：核对 `RULES.md` 全部 `FE-SPEC-*` 条款，将下游待绘图/待生成 CSR/待实现 RTL 事项列出。

## Exit Criteria & Escalation
- **完成条件**：`arch_spec.md` 无未闭环的致命歧义，`spec.json` 通过 `engine/design_graph.py spec`（退出码 0）。
- **升级条件**：连续 **3 轮**契约校验失败或遇到关键需求冲突（`spec_gap`），停止猜测并保留方案对比表升级给工程师拍板。

## References & Templates
- [`references/microarch_checklist.md`](references/microarch_checklist.md) — 资深前端微架构评审 12 项必查清单
- [`templates/arch_spec_template.md`](templates/arch_spec_template.md) — 中文/双语微架构规格书模板
- [`templates/spec_template.json`](templates/spec_template.json) — 机器可读接口/时序锁示例
