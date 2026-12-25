# 7 类合法 CDC 同步机制与 RDC 核查标准

| # | 机制名称 | 适用信号类型 | RTL 结构证据要求（否则标 `claimed`） | 对应约束 / 风险 |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `two-flop synchronizer` | 单比特电平 | 源端 FF 直连 `prim_flop_2sync`（≥2 级 `ASYNC_REG`），无前置组合逻辑 | `set_max_delay -datapath_only` |
| 2 | `pulse/toggle` | 单比特脉冲 | 源域翻转触发器 → 2-FF 同步 → 目的域边沿 XOR（`prim_pulse_sync`） | 源脉冲间隔须 > 2 目的周期 |
| 3 | `req-ack handshake` | 低频多比特控制字 | `req` 2-FF 正向同步 + 源端数据保持 + `ack` 2-FF 反向同步 | 数据保持至 `ack` 同步返回 |
| 4 | `async FIFO (Gray)` | 高吞吐多比特数据流 | `prim_fifo_async`（源域寄存格雷码 + 高两位取反判满 + 2 的幂深度） | 格雷码 `max_delay` ≤ `min(Tsrc, Tdst)` |
| 5 | `gray counter` | 连续递增/递减计数器 | 每次仅变 1 bit 的寄存格雷码跨越 2-FF 同步器 | 禁止直接同步二进制计数值 |
| 6 | `dmux/mux-recirculation` | 偶发多比特数据总线 | 数据稳定保持 + 独立同步使能控制目的域采样使能端 | 使能到达前数据须稳定 ≥1 目的周期 |
| 7 | `static/quasi-static` | 启动后不变的配置寄存器 | 明确证明功能期间无翻转且有 Waiver/设计假设记录 | 需具名责任人与失效条件 |

## RDC（跨复位域）必查 3 项
1. 每个异步复位域必须经过 `prim_rst_sync` 实现异步置位、同步释放。
2. 禁止组合门控驱动异步复位脚（`AP-10`）。
3. 若域 A（被局部软复位）向域 B（常开/独立复位）输出控制信号，必须有隔离或复位序列证明，防止域 A 复位期间输出毛刺误触发域 B。
