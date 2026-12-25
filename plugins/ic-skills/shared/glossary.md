# 数字 IC 前端术语表（Glossary）

**规范要求**：文档与评审报告中首次出现缩写时须展开全称；跨团队英文或双语交付时优先使用下表标准译名与英文缩写。

| 缩写 | 英文全称 | 中文说明 |
| :--- | :--- | :--- |
| **ASIC** | Application-Specific Integrated Circuit | 专用集成电路 |
| **SoC** | System on Chip | 片上系统 |
| **FE** | Front-End | 数字前端设计（本仓库唯一范围） |
| **DV** | Design Verification | 设计验证（本仓库仅定义 FE→DV 交付契约） |
| **PD** | Physical Design | 物理设计/后端（本仓库仅定义 FE→PD 交付契约） |
| **RTL** | Register-Transfer Level | 寄存器传输级 |
| **SV** | SystemVerilog | IEEE 1800 硬件描述与验证语言（本仓库默认 IEEE 1800-2017 可综合子集） |
| **FSM** | Finite State Machine | 有限状态机 |
| **CSR** | Control and Status Register | 控制与状态寄存器 |
| **RDL** | Register Description Language | SystemRDL 2.0 寄存器描述语言（单一事实源） |
| **IP-XACT** | IEEE 1685 IP-XACT | IP 封装、寄存器映射与互连元数据标准 |
| **CDC** | Clock-Domain Crossing | 跨时钟域 |
| **RDC** | Reset-Domain Crossing | 跨复位域 |
| **MTBF** | Mean Time Between Failures | 平均无故障时间（亚稳态评估指标） |
| **ICG** | Integrated Clock Gating | 集成时钟门控单元 |
| **UPF** | Unified Power Format | IEEE 1801 统一低功耗格式（推荐 2.1 / 3.0） |
| **ISO** | Isolation Cell | 电源域隔离单元（掉电域→常开域 Clamp） |
| **SDC** | Synopsys Design Constraints | 时序约束文件格式 |
| **STA** | Static Timing Analysis | 静态时序分析（前端仅编审初始 SDC 意图，不做 Signoff） |
| **AMBA** | Advanced Microcontroller Bus Architecture | ARM 片上总线架构（AXI4/Lite/Stream、APB、AHB、CHI） |
| **AXI** | Advanced eXtensible Interface | 高性能突发片上总线协议 |
| **APB** | Advanced Peripheral Bus | 低带宽外设寄存器总线 |
| **AHB** | Advanced High-performance Bus | 单周期流水线共享总线 |
| **CHI** | Coherent Hub Interface | 一致性片上互连协议 |
| **TL** | TileLink | 开源一致性片上互连标准（1.7.1） |
| **FIFO** | First-In, First-Out | 先进先出缓冲队列 |
| **ECC** | Error-Correcting Code | 纠错码 |
| **SARIF** | Static Analysis Results Interchange Format | 静态分析结果交换 JSON 标准格式 |
| **Waiver** | Rule Waiver / Exception | 具名、具期、具失效条件的违规豁免 |
| **SSOT** | Single Source of Truth | 单一事实源 |
| **PPA** | Power, Performance, and Area | 功耗、性能与面积 |
| **DFT** | Design for Testability | 可测性设计（前端仅预留 `scan_en` 旁路接口等钩子） |
| **MCP** | Model Context Protocol | AI Agent 与确定性工具/数据源的协议接口 |
| **Air-gapped** | Air-gapped Environment | 无外网隔离内网环境（企业 EDA 服务器常态） |

## 证据等级标准词汇（严禁越级混用）

| 等级 | 英文标识 | 实际证明的事实 | 不能证明的事实 |
| :---: | :--- | :--- | :--- |
| L1 | `SYNTAX_OK` | SV 词法/语法/类型与层次绑定通过（`slang`/`verilator`） | 无 Latch、无 CDC、面积/时序达标 |
| L2 | `LINT_CLEAN` | 静态语义/风格/位宽/组合环检查无未处理违规 | 综合映射、CDC 亚稳态签核、功能正确 |
| L3 | `PRE_SYNTH_OK` | `yosys` `proc` 零 Latch 且 `check -assert` 通过 | 目标工艺库时序、正式等价性、商业签核 |
| L4 | `STRUCTURAL_CDC_PRECHECK` | 双通道 RTL→SDC 交叉预检与 7 类同步结构核查 | 商业工具完整 CDC/RDC/GLC 签核 |
| L5 | `COMMERCIAL_SIGNOFF` | SpyGlass/Questa/JasperGold/Design Compiler/Genus 等商业签核报告 | 流片全部条件（仍需 DV/PD/STA/DRC/LVS） |
| — | `MISSING_TOOL` / `NOT_RUN` | 所需确定性工具未安装或未执行 | 严禁记为 PASS |
