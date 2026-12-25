# `fe_axi_csr_cdc_bridge` 微架构规格书

- **版本**：v1.1.0
- **状态**：Frozen (Reference Dogfooding IP)
- **契约文件**：[`spec.json`](spec.json)
- **范围声明**：纯数字 IC 前端设计参考 IP（不含 UVM/仿真测试平台、后端 P&R/STA Signoff 或模拟电路）。

## 1. 功能概述
实现一个典型的 ASIC/SoC 前端跨时钟域子系统桥接模块，串联以下 4 个核心前端构建块：
1. **AXI4-Lite 从端 CSR 接口（`s_axil_*`，运行在 `clk_cfg_i` / 200 MHz）**：支持 `CTRL`（使能/软复位/门控使能）、`STATUS`（异步空满与 FSM 状态只读）、`CMD_TX`（写入命令推送至异步 FIFO）、`RSP_RX`（只读返回状态）与 `IRQ_STATUS`（W1C）。
2. **输入/输出反压 Skid Buffer**：在核心侧命令流与响应流边界例化 `prim_skid_buf`，切断 `ready` 长组合路径。
3. **双时钟异步命令/状态 FIFO**：例化两个 `prim_fifo_async`（`ADDR_W=3`，深度 8），严格在源域打拍格雷码后跨时钟域。
4. **核心侧三段式控制 FSM + 时钟门控**：运行在 `clk_core_i`（500 MHz）经过 `prim_icg` 门控后的 `core_gclk`，执行 `ST_IDLE -> ST_FETCH -> ST_EXEC -> ST_RESP` 安全状态流转，并在异常/复位时返回 `ST_IDLE`。

## 2. 时钟、复位与电源域矩阵
| 时钟域 | 频率目标 | 关系 | 复位与同步桥 | 用途 |
| :--- | :---: | :--- | :--- | :--- |
| `clk_cfg_i` | 200 MHz (5.0 ns) | 异步于 `clk_core_i` | `rst_cfg_ni` → `prim_rst_sync` | AXI4-Lite CSR 寄存器与命令发起端 |
| `clk_core_i` | 500 MHz (2.0 ns) | 异步于 `clk_cfg_i` | `rst_core_ni` → `prim_rst_sync` | 核心 FSM、命令执行与响应产生端 |
| `core_gclk` | 500 MHz (derived) | 由 `clk_core_i` 经 `prim_icg` 门控 | 同 `clk_core_i` | 动态低功耗门控核心逻辑 |

## 3. 黄金原语复用清单
- `prim_rst_sync` × 2（配置域与核心域各自异步置位、同步释放）
- `prim_icg` × 1（核心 FSM 门控时钟，含 `scan_en_i` 旁路）
- `prim_flop_2sync` × 1（`cfg_enable` 单比特准稳态控制位同步至核心域）
- `prim_fifo_async` × 2（命令 `cfg→core` 与响应 `core→cfg`）
- `prim_skid_buf` × 2（核心侧命令输出与响应输入切时序）

## 4. CDC 边界与 SDC 策略
- 两个时钟域之间使用 `set_clock_groups -asynchronous` 声明关系。
- 异步 FIFO 格雷码指针与 `prim_flop_2sync` 输入路径使用 `set_max_delay -datapath_only 1.6`（`0.8 × min(2.0 ns, 5.0 ns)`），严禁粗暴 `set_false_path`。
