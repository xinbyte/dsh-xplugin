# 两段式 `//@` 骨架规范与黄金原语选用指南

## 1. `//@` 方向注释契约（Phase A → Phase B）
在骨架文件中，用 `//@` 注释清晰锁定实现约束，使人类 10 秒能审完架构、Agent 在 Phase B 不会跑偏：
- `//@ BLOCK <name>`: 子块职责、输入/输出与时钟域
- `//@ PRIMITIVE <prim_*>`: 必须例化的 `primitives/` 原语及关键参数
- `//@ FSM <state_e>`: 状态列表、转移条件与 `default` 恢复态
- `//@ WIDTH <expr>`: 位宽/溢出/符号性推导公式（含 `$clog2(1)` 保护）
- `//@ INVARIANT <rule>`: 例如 `valid` 不依赖 `ready`、复位期间 `valid=0`

## 2. 黄金原语快速选用表（严禁重复手搓）
| 场景 | 必须复用的原语 | 禁止的手写反例 |
| :--- | :--- | :--- |
| 时钟门控 | `primitives/prim_icg.sv` | `assign gclk = clk & en;` |
| 单比特电平 CDC | `primitives/prim_flop_2sync.sv` | 单级 FF 或组合逻辑直连 |
| 单比特脉冲 CDC | `primitives/prim_pulse_sync.sv` | 直接拉宽或 2-FF 漏采脉冲 |
| 异步复位同步释放 | `primitives/prim_rst_sync.sv` | 组合复位或直接释放 |
| `valid/ready` 反压切拍 | `primitives/prim_skid_buf.sv` | 长组合 `ready` 直通链 |
| 同步缓冲队列 | `primitives/prim_fifo_sync.sv` | 未做 `$clog2(1)` 保护的手写指针 |
| 异步数据流 CDC | `primitives/prim_fifo_async.sv` | 二进制指针同步或未打拍格雷码 |
| 多主轮询仲裁 | `primitives/prim_rr_arbiter.sv` | 固定优先级导致饥饿 |
