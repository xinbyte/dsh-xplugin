---
name: fe-lowpower-upf
description: Author and audit IEEE 1801 UPF 2.1/3.0 front-end power intent (supply sets, power domains, isolation clamps, retention) and RTL ICG clock-gating compliance.
version: 1.0.0
mode: read-write
tools_required:
  - python3
tools_optional:
  - slang
  - verilator
---

# fe-lowpower-upf — IEEE 1801 UPF 2.1/3.0 低功耗前端设计审查

编写并审计前端电源意图（UPF 2.1/3.0）、掉电域→常开域 Isolation Clamp 策略、Retention 状态保持与 RTL 级 `prim_icg` 时钟门控合规性（不含后端 PG Mesh / IR-Drop）。

## Use when
- 多电压域或可关断电源域 SoC/IP 需要编写初始 `design.upf`。
- 审计现有 UPF 是否存在过时 `create_pst`、缺失 Isolation、Clamp 值不安全或手写毛刺时钟门控。

## Do NOT use when
- 仅需时钟域/复位域交叉预检（转用 `fe-cdc-rdc-review`）。
- 涉及物理电源网布线、Decap 填充或 IR-Drop 签核（后端 PD 范围）。

## Input / Output Contract
- **Inputs**：`arch_spec.md` 电源域规划、顶层 RTL 层次（`engine/design_graph.py rtl`）、可选现有 `.upf`。
- **Outputs**：`design.upf`（基于 `templates/upf_21_template.upf`）+ 低功耗/ICG/Isolation 合规清单。

## Workflow
1. **通读规则并提取 RTL 层次**：
   ```bash
   python3 engine/design_graph.py rtl <files.sv> --top <top>
   ```
   确认每个掉电域对应独立模块层次（`FE-UPF-002`）。
2. **编写/审查 Supply Set 与 Power State**：采用 `create_supply_set` + `add_power_state`（禁用旧版 `create_pst`）。
3. **规划 Isolation 与 Clamp 值**：逐条核查 `switchable → always_on` 边界信号，保证控制有效信号（如 `valid`、`req`、`irq`）默认 Clamp 为非激活态（通常 `0`，低有效信号为 `1`）。
4. **规划 Retention 与上下电时序**：写明 `ISO Assert → Reset Assert → Power Off → Power On → Reset Deassert → ISO Deassert` 顺序。
5. **审计 RTL 级 ICG**：确认全部动态时钟门控均例化 `primitives/prim_icg.sv` 并接通 `scan_en_i`。
6. **输出检查结论**：若无商业 UPF 工具（如 VC LP / Conformal LP），明确标注仅完成语法/意图审查，不宣称商业低功耗签核。

## Exit Criteria & Escalation
- **完成条件**：UPF 无过时 `create_pst`、所有跨域接口具备明确 Isolation Clamp 与状态转移顺序、RTL 零手写组合门控时钟。
- **升级条件**：若掉电域恢复策略（冷启重配 vs Retention FF）未定，提供方案对比交由架构师决策。

## References & Templates
- [`references/upf_fe_checklist.md`](references/upf_fe_checklist.md) — UPF 2.1/3.0 与前端低功耗检查清单
- [`templates/upf_21_template.upf`](templates/upf_21_template.upf) — IEEE 1801 UPF 2.1 标准模板
