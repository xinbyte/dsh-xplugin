# 资深数字前端 Code Review 评分准则与交付边界

## 1. 人工资深视角 8 大必查项
1. **架构与契约一致性**：实现是否忠实反映 `spec.json` 的延迟、吞吐、背压与异常策略？
2. **微架构简洁度**：是否存在不必要的状态、过深的组合逻辑锥或冗余缓冲？
3. **黄金原语复用**：时钟门控、同步器、复位桥、异步 FIFO 与 Skid Buffer 是否均复用 `primitives/`？
4. **15 大致命陷阱零命中**：重点人工复核有符号混算（AP-02）、CDC 重汇聚（AP-08）、AXI 协议保持性（AP-11/12）与粗暴 `set_false_path`（AP-14）。
5. **边界与参数化**：`DEPTH=1`、`NUM_REQ=1`、最大/最小负值输入是否安全？
6. **复位与 X 态卫生**：复位是否覆盖所有控制触发器与有效信号？数据通路未复位寄存器是否证明无 X 泄漏？
7. **CSR 与依赖零漂移**：`.rdl` 生成物、`Bender.lock` 与 Emacs `AUTOs` 是否均与源一致？
8. **文档与可维护性**：非显而易见的时序假设、Magic Number 与 Waiver 失效条件是否写清？

## 2. 交付边界（严禁越界）
- **FE → DV 交付物**：冻结 `spec.json`/`arch_spec.md`、波形图、RTL filelist、CSR `.rdl`/C-header/Markdown/IP-XACT、已知限制与接口不变量说明（**不含 UVM Testbench 代码**）。
- **FE → PD 交付物**：冻结 RTL filelist、`fe_intent.sdc`、`design.upf`、黑盒/SRAM 宏清单、时钟/复位/电源域矩阵、Waiver 汇总（**不含 Floorplan / P&R / STA Signoff**）。
