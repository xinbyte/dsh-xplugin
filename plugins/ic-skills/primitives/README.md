# 工艺无关黄金 RTL 原语库（`primitives/`）

所有原语均为 **Apache-2.0 原创编写**，基于 IEEE 1800-2017 可综合子集、lowRISC 与 Cummings 经典设计规范。在编写新模块前，Agent 必须**优先复用**下表原语，严禁重复手搓异步 FIFO、毛刺门控时钟或复位同步桥。

| 原语 | 功能说明 | 关键不变量 / 约束 |
| :--- | :--- | :--- |
| [`prim_icg.sv`](prim_icg.sv) | 带 `scan_en_i` 旁路的无毛刺时钟门控封装 | 行为模型采用 `negedge clk_i` 避免 Yosys `proc` 误报 Latch；流片前替换为 PDK 标准单元 ICG |
| [`prim_flop_2sync.sv`](prim_flop_2sync.sv) | 参数化两级/多级触发器同步器 | `d_i` 必须直连源时钟域 FF 输出；含 `ASYNC_REG` 属性 |
| [`prim_pulse_sync.sv`](prim_pulse_sync.sv) | 翻转电平脉冲同步器（内调 `prim_flop_2sync`） | 相邻源脉冲间隔须 > 2 个目的时钟周期 |
| [`prim_rst_sync.sv`](prim_rst_sync.sv) | 异步置位、同步释放低有效复位桥 | 禁止在复位引脚前接组合逻辑 |
| [`prim_skid_buf.sv`](prim_skid_buf.sv) | 1-deep 全吞吐 `valid/ready` 切时序缓冲 | `m_valid_o` 绝不组合依赖 `m_ready_i`；双向切断组合路径 |
| [`prim_fifo_sync.sv`](prim_fifo_sync.sv) | 同步 FWFT FIFO（`DEPTH >= 1`） | 含 `$clog2(1)` 边界保护 |
| [`prim_fifo_async.sv`](prim_fifo_async.sv) | Cummings 格雷码异步 FIFO | 源域寄存格雷码 + 高两位取反判满 + `DEPTH` 必须为 2 的幂（≥ 2） |
| [`prim_rr_arbiter.sv`](prim_rr_arbiter.sv) | 无饥饿掩码轮询仲裁器 | 含 `$clog2(1)` 边界保护；仅在 `gnt_valid_o && ready_i` 更新掩码 |

运行正/反例回归：

```bash
python3 tools/run_primitive_checks.py
```
