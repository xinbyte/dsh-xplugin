# 主流片上总线协议关键参数与前端约束矩阵

| 协议 | 握手模型 | 突发边界 | 响应/错误语义 | 典型前端坑点 |
| :--- | :--- | :--- | :--- | :--- |
| **AXI4** | 5 独立通道 `VALID/READY` | **4KB**，INCR≤256，WRAP 2/4/8/16 | `BRESP`/`RRESP` 2-bit；`BVALID` 等 `AW`+`WLAST` | `VALID` 依赖 `READY`、`WSTRB` 窄传输错位、同 ID 乱序 |
| **AXI4-Lite** | 5 独立通道 `VALID/READY` | 仅单拍（无 `AxLEN`/`WLAST`） | `OKAY`/`SLVERR`/`DECERR` | 误假设 `AW` 与 `W` 总是同拍到达 |
| **AXI4-Stream** | 单通道 `TVALID/TREADY` | 无地址；以 `TLAST` 分包 | 无响应通道 | 忽视 `TKEEP=0` 字节；长 `TREADY` 组合链 |
| **APB3/APB4** | 两拍 `PSEL`/`PENABLE`/`PREADY` | 仅单拍 | `PSLVERR`（仅在 `PREADY=1` 有效） | APB4 读事务 `PSTRB` 未清零；`IDLE` 直跳 `ACCESS` |
| **AHB / AHB5** | 地址/数据流水线 + `HREADY` | **1KB** | 两拍 `ERROR` 响应 | Wait state 期间改动地址；错用当前周期 `HSEL` |
| **CHI** | Credit `LCRDV` + Flit | Cacheline | `Comp`/`DBIDResp` | 通道缓冲区循环等待死锁；`TxnID` 提前复用 |
| **TileLink 1.7.1** | `valid/ready`，层级 `A<B<C<D<E` | 按 `2^size` 对齐 | `d_source` 回显 `a_source` | 高优先级通道反压阻塞低优先级通道 |
