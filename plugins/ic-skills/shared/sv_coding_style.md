# 可综合 SystemVerilog-2017 前端编码规范（SV Coding Style）

**参考基线**：IEEE 1800-2017 可综合子集、lowRISC SystemVerilog Coding Style Guide、Clifford E. Cummings（Sunburst Design）FSM/CDC/Reset 经典规范（均按 Apache-2.0 精神原创整理）。

## 1. 语言子集与文件组织

- **默认标准**：IEEE 1800-2017，文件扩展名 `.sv`（包文件 `*_pkg.sv`），模块名与文件名严格一对一匹配。
- **强制启用**：所有端口与内部信号统一使用 `logic`，禁止混用 `reg`/`wire`（多驱动三态仅限顶层 IO Pad 边界使用 `wire`/`inout`）。
- **包与作用域**：禁止在综合 RTL 中随意 `import pkg::*;` 造成命名污染，推荐在端口列表使用 `import pkg::*;` 或显式 `pkg::type_t`。
- **禁止出现**：`#delay`、`$display`（非 `ifdef` 隔离）、`initial` 给 ASIC 触发器赋初值、`===`/`!==`、`string`/`queue`/动态数组进入综合路径。
- **综合属性禁忌**：禁止 `// synopsys full_case`、`// synopsys parallel_case` 与无证明的 `unique0 case`。

## 2. 命名规范

| 对象 | 命名规则 | 示例 |
| :--- | :--- | :--- |
| 模块名 | `lower_snake_case`（IP 前缀） | `uart_rx_ctrl`, `prim_fifo_async` |
| 参数 / `localparam` | `UPPER_SNAKE_CASE` | `DATA_WIDTH`, `ADDR_BITS` |
| 类型 (`typedef`) | `*_e`（枚举）、`*_t`（结构体/位宽类型） | `state_e`, `axi_req_t` |
| 端口方向后缀 | `_i`（输入）、`_o`（输出）、`_io`（双向） | `clk_i`, `rst_ni`, `valid_o`, `ready_i` |
| 复位低有效 | `rst_n` / `*_rst_ni`（低有效）、`rst_i`（高有效） | `rst_ni`（同模块内禁止混用极性） |
| 寄存器当前值 / 次态 | `*_q`（触发器输出）、`*_d`（组合次态输入） | `state_q`, `state_d`, `cnt_q`, `cnt_d` |
| 时钟门控 / 跨时钟信号 | `*_gclk`、`*_sync`、`*_gray` | `core_gclk`, `en_sync`, `wptr_gray_q` |
| 例化名 | `u_<subblock>` | `u_tx_fifo`, `u_rst_sync` |

## 3. 过程块与防 Latch 规范

- **时序逻辑**：一律使用 `always_ff @(posedge clk_i)` 或 `always_ff @(posedge clk_i or negedge rst_ni)`，**严格只使用非阻塞赋值 `<=`**。
- **组合逻辑**：一律使用 `always_comb`，**严格只使用阻塞赋值 `=`**。
- **默认赋值铁律**：`always_comb` 块顶部必须给**每一个**被赋值的左值信号赋默认值（防止隐式 Latch）。
- **FSM 三段/两段规范**：
  - 状态类型必须显式指定位宽：`typedef enum logic [1:0] { ST_IDLE = 2'd0, ... } state_e;`
  - `case (state_q)` 必须包含 `default: state_d = ST_IDLE;` 安全恢复分支。
  - 状态机输出建议寄存化或清晰分离控制与数据通路。

## 4. 位宽、有符号运算与 `$clog2` 安全

- **显式位宽字面量**：除参数化计算或 `0`/`1` 边界常量外，避免无位宽整数字面量（使用 `DATA_WIDTH'(1)` 或 `'0` / `'1`）。
- **有符号与无符号严禁混算**：若一个表达式同时含 `signed` 与 `unsigned`，SystemVerilog 会将**整个表达式**提升为 `unsigned`。必须显式 `$signed()`/`$unsigned()` 并写清扩展位宽。
- **防位宽截断**：加法/乘法需显式指定累加结果位宽（如 `{1'b0, a} + {1'b0, b}` 或 `localparam int unsigned SUM_W = W + 1;`）。
- **`$clog2(1)` 保护铁律**：任何由参数 `N` 推导的地址/索引位宽，禁止直接写 `[$clog2(N)-1:0]`，必须写：
  ```systemverilog
  localparam int unsigned PTR_W = (DEPTH <= 1) ? 1 : $clog2(DEPTH);
  ```

## 5. 复位、时钟与黄金原语复用

- **严禁手写组合时钟门控**：禁止 `assign gclk = clk_i & en_i;`，必须例化 [`primitives/prim_icg.sv`](../primitives/prim_icg.sv)（含 `scan_en_i` 旁路）。
- **异步复位规范**：低有效异步复位须先经过 [`primitives/prim_rst_sync.sv`](../primitives/prim_rst_sync.sv) 实现“异步置位、同步释放”，禁止组合逻辑直接驱动触发器复位脚。
- **跨时钟域原语**：单比特电平 → `prim_flop_2sync`；单比特脉冲 → `prim_pulse_sync`；多比特数据流 → `prim_fifo_async`（源域格雷码打拍 + 高两位取反判满）。
- **反压切时序**：跨模块长 `ready` 组合链 → `prim_skid_buf`。

## 6. 骨架与实现分离（`//@` 方向注释）

在 `fe-rtl-design` 两段式流程中，Phase A 生成模块端口、类型、原语例化与 `//@` 逻辑骨架注释（标注输入/输出流向、状态转移、关键位宽公式）；Phase B 在不篡改锁定契约（`spec.json`）的前提下填充可综合实现。

## 7. 参数合法性自检

对于依赖“深度必须为 2 的幂”等约束的模块（如 `prim_fifo_async`），在可综合代码中以 `elaboration` 检查（`if ((DEPTH < 2) || ((DEPTH & (DEPTH - 1)) != 0))` 或 `$error` 在 `generate` 块内触发编译期阻断）保护，杜绝静默综合错误。注意：使用各引擎均兼容的写法并在 `verilator`/`yosys`/`slang` 中验证。
