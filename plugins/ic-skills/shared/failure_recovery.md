# 失败分类与确定性恢复策略（Failure Recovery）

本规范定义 12 类前端工程失败模式到 3 种确定性恢复动作的映射，以及**连续 3 轮不收敛强制熔断升级**原则，杜绝 Agent 在报错中陷入死循环或盲目打补丁。

## 1. 三种恢复动作

| 策略 | 英文标识 | 行为定义 |
| :--- | :--- | :--- |
| **定向修复** | `refine` | 保留现有产物，只针对脚本定位的缺陷执行最小改动，并回到 `loop_back_to` 指定步骤复检 |
| **重新生成** | `regenerate` | 丢弃损坏或严重偏离契约的产物，修正上游输入/配置后重新调用确定性生成器（如 PeakRDL / Bender / `//@` 实现） |
| **升级人类** | `escalate` | **立即停止自动重试**，冻结现场日志、SHA-256 指纹与违规分组，提出 ≥2 个可选方案交由工程师裁决 |

## 2. 12 类失败模式映射表

| # | 失败类别 | 典型现象 | 恢复策略 | 默认 `loop_back_to` / 动作 |
| :-: | :--- | :--- | :---: | :--- |
| F01 | `syntax_semantic` | `slang` / `verilator` 语法、类型或端口位宽报错 | `refine` | 回到 `fe-rtl-design` 修复具体行并重跑 Lint |
| F02 | `lint_defect` | Latch、位宽截断、有符号混算、不完整 `case` | `refine` | 评审模式仅出报告；设计模式修 RTL 后复跑 |
| F03 | `connectivity` | 未连接端口、孤立模块、多驱动、组合环（`design_graph` / `UNOPTFLAT`） | `refine` | 核对 `spec.json` 或 `AUTOs` 并修复连线 |
| F04 | `protocol_violation` | AXI `valid` 依赖 `ready`、Burst 跨 4KB、APB 非法跳转 | `refine` | 按 `shared/bus_protocol_rules.md` 重构边界握手 |
| F05 | `synth_structure` | `yosys` `proc` 推断出 Latch、`check -assert` 失败或面积异常 | `refine` | 补齐默认值 / 拆解组合逻辑 / 检查原语映射 |
| F06 | `cdc_rdc_defect` | 无同步器跨域、多比特总线并行 2-FF、异步复位未过同步桥 | `refine` | 改用 `prim_flop_2sync` / `prim_pulse_sync` / `prim_fifo_async` / `prim_rst_sync` |
| F07 | `generated_drift` | PeakRDL CSR 产物、Bender `.f`、Emacs AUTO 块与源定义不一致 | `regenerate` | 严禁手改生成物，修正源文件后重跑生成器 |
| F08 | `tool_error` | 工具崩溃、临时目录损坏、解析器返回异常退出码 | `regenerate` | 清理临时工作目录、记录日志并重试 1 次；再失败转 `escalate` |
| F09 | `input_setup` | 缺少 filelist/SDC/top 模块名、未找到模块黑盒、文件路径错误 | `escalate` | 列出缺失清单并向工程师索取选项 |
| F10 | `tool_missing` | 本地缺少 `slang` / `verilator` / `yosys` / `peakrdl` / 商业 CDC 工具 | `escalate` | 标注 `MISSING_TOOL / NOT_RUN`，附安装指南，**严禁伪造 PASS** |
| F11 | `spec_gap` | 接口时序语义、复位极性、丢包/反压策略、电源域归属未定义 | `escalate` | 禁止猜测设计意图，提供 ≥2 个方案供工程师拍板 |
| F12 | `resource_limit` | 超时、内存不足、单模块扇出/规模超出上下文或工具上限 | `escalate` | 提出模块拆分或分层评审方案，请求工程师确认 |

## 3. 3 轮不收敛熔断器（Non-Convergence Circuit Breaker）

- 对同一违规指纹集合或同一修复目标，最多允许 **3 轮** `refine` / `regenerate` 迭代。
- 判断是否收敛使用 `engine/phase_tracker.py` 的**稳定指纹去重计数**（按工具/规则/文件名/对象/消息模板匹配，不按行号），避免“修好 1 个又引入 2 个”的伪收敛。
- 触发第 3 轮后仍未清零或违规数反弹时，**强制转为 `escalate`**：
  1. 保留最新 `phase_NN/` 完整日志与 SHA-256 指纹；
  2. 总结已尝试的 3 轮改动及其结果趋势（`new` / `remaining` / `reopened` / `fixed`）；
  3. 明确指出最小未决问题（smallest unresolved question）并列出 ≥2 个处理选项。

## 4. 只读评审 Skill 特殊约束
对 `fe-lint-gate`、`fe-synth-readiness`、`fe-cdc-rdc-review`、`fe-review-handoff` 四个只读 Skill，即使面对 F01–F06，也**绝不允许**自动改写用户 RTL/SDC/Waiver；其 `refine` 动作仅指修正报告格式/分组或重新解析日志，RTL 修改必须以选项形式写入报告并交由工程师或 `fe-rtl-design` 执行。
