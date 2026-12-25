# 片上总线协议前端设计红线（Bus Protocol Rules）

覆盖 AMBA **AXI4 / AXI4-Lite / AXI4-Stream**、**APB3/APB4**、**AHB/AHB5**、**CHI** 与 **TileLink 1.7.1** 的可综合前端实现与审计红线。

## 1. AMBA AXI4 / AXI4-Lite / AXI4-Stream

| ID | 协议红线 | 适用 | 检查要点 |
| :--- | :--- | :--- | :--- |
| BUS-AXI-001 | **`VALID` 绝不可组合依赖 `READY`** | AXI4 / Lite / Stream | Master/Source 的 `*_valid` 逻辑锥内不得包含同通道 `*_ready`（防止死锁与组合环） |
| BUS-AXI-002 | **握手前信号稳定性** | AXI4 / Lite / Stream | `valid && !ready` 期间，`valid` 与所有载荷/地址/控制信号必须保持不变 |
| BUS-AXI-003 | **复位期间 `VALID` 清零** | AXI4 / Lite / Stream | 复位有效期间及释放前第一拍，所有 `*_valid` 必须驱动为 `0` |
| BUS-AXI-004 | **禁止 `READY` 长组合直通链** | AXI4 / Lite / Stream | 跨模块边界或级联互连超过 1 级组合逻辑时，必须插入 `prim_skid_buf` 切定时序 |
| BUS-AXI-005 | **Burst 长度公式** | AXI4 | 实际传输拍数为 `AxLEN + 1`（INCR 最大 256 拍；WRAP 仅 2/4/8/16 拍且起始地址须对齐） |
| BUS-AXI-006 | **禁止跨 4KB 地址边界** | AXI4 | 单笔突发传输的起始与结束字节地址必须落在同一 4KB 窗口内 |
| BUS-AXI-007 | **`WLAST` 与 `WSTRB` 对齐** | AXI4 / Lite | `WLAST` 精确在最后一拍（第 `AWLEN + 1` 拍）拉高；窄传输（narrow transfer）`WSTRB` 须与低位地址对齐 |
| BUS-AXI-008 | **写响应依赖规则** | AXI4 / Lite | Slave 的 `BVALID` 必须等待 `AW` 与最后一拍 `W`（含 `WLAST`）均握手后才允许拉高 |
| BUS-AXI-009 | **读响应依赖规则** | AXI4 / Lite | Slave 的 `RVALID` 必须等待对应 `AR` 握手后才允许拉高；`RLAST` 对齐最后一拍 |
| BUS-AXI-010 | **`TKEEP`/`TLAST` 语义** | AXI4-Stream | 字节使能 `TKEEP=0` 处禁止作为有效载荷解析；`TLAST` 标志包边界且与空闲周期解耦 |
| BUS-AXI-011 | **Exclusive / ID 保序** | AXI4 | 同 `AxID` 交易必须严格保序返回；跨 ID 允许乱序但需显式记录 ROB/Reorder 深度 |

## 2. AMBA APB3 / APB4

- **两拍状态机**：`IDLE`（`PSEL=0, PENABLE=0`）→ `SETUP`（`PSEL=1, PENABLE=0`）→ `ACCESS`（`PSEL=1, PENABLE=1`）；禁止从 `IDLE` 直接跳 `ACCESS`。
- **保持约束**：从 `SETUP` 进入 `ACCESS` 直至 `PREADY=1`，`PADDR`/`PWRITE`/`PWDATA`/`PSTRB`/`PPROT` 必须保持不变。
- **读操作 `PSTRB`**：APB4 读传输（`PWRITE=0`）时，Master 必须将 `PSTRB` 置为全 `0`。
- **APB4 响应**：不支持 `PREADY` 拉低超过看门狗预算时，应由桥接层报告 `PSLVERR` 或超时错误，避免总线挂死。

## 3. AMBA AHB / AHB5

- **流水线地址/数据相位分离**：地址相位在 `HREADY=1` 时采样，对应数据相位在下一周期生效；Slave 若拉低 `HREADYOUT`（插入 wait state），Master 须保持地址/控制信号不变。
- **`HTRANS` 语义**：`IDLE`/`BUSY` 时 Slave 必须返回 `OKAY`（`HRESP=0`）且不得阻塞 `HREADYOUT=0`；`ERROR` 响应在 AHB-Lite/AHB5 为严格两拍（第 1 拍 `HREADYOUT=0, HRESP=1`，第 2 拍 `HREADYOUT=1, HRESP=1`）。
- **突发边界**：禁止跨 1KB 地址边界（区别于 AXI 的 4KB）。
- **总线选择信号**：顶层互联需按上一周期锁存的 `HSELx` 路由读数据 `HRDATA` 与 `HREADYOUT`。

## 4. AMBA CHI（Coherent Hub Interface）

- **Credit 机制**：每条通道（REQ/RSP/DAT/SNP）使用独立 `LCRDV` 信用量；`LCRDV` 初始化后严禁在无信用时发送 flit；注意 `Link` 激活握手状态机（`STOP`→`ACTIVATE`→`RUN`→`DEACTIVATE`）。
- **Snoop 与死锁避免**：`SNP` 与 `RSP`/`DAT` 之间严禁产生环形资源依赖；`CompDBIDResp`/`DBIDResp` 缓冲池须独立分配，避免满载互锁。
- **事务标识**：`TxnID` 在在途事务未完成前严禁复用；`Order` 字段严格区分保序与非保序请求。
- **注意**：本仓库仅提供前端接口设计与协议合规检查，不涉及一致性验证 VIP。

## 5. TileLink 1.7.1（TL-UL / TL-UH / TL-C）

- **通道层级严格无环**：`A`（请求）< `B`（探测）< `C`（释放/探针响应）< `D`（响应/授权）< `E`（授权确认）。高优先级通道**绝不能**因等待低优先级通道而反压阻塞（防止协议死锁）。
- **有效/就绪铁律**：与 AXI 相同，`a_valid`/`d_valid` 等绝不可组合依赖对应 `*_ready`；突发消息多拍期间 `opcode`/`param`/`size`/`source`/`address` 保持不变。
- **尺寸对齐**：`address` 必须按 `2^size` 字节对齐；TL-UL 仅允许单拍读写（`PutFullData`/`PutPartialData`/`Get`），`size` 不超过数据总线宽度。
- **`d_source` 回显**：Slave 返回的 `d_source` 必须与请求 `a_source` 完全一致，`d_size` 与请求 `a_size` 一致。
