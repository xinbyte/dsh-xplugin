# Yosys 综合前预检关键踩坑与 `yosys-slang` 指南

1. **`check -assert` 不抓 Latch**：Latch 是在 `proc`（`PROC_DLATCH`）阶段报告 `Latch inferred for signal` 的。若加 `-q` 静默参数或只看 `check -assert` 退出码，会漏掉致命锁存器！
2. **小心 `No latch inferred for signal`**：Yosys 会对每个无 Latch 信号打印 `No latch inferred...`，正则解析必须使用负向回顾断言排除该行（`engine/diag_parser.py` 已内置此修复）。
3. **复杂 SystemVerilog 语法边界**：Ubuntu 自带 Yosys 0.33 的 `read_verilog -sv` 对 `function automatic` 内 `return`、复杂 `interface`、`struct packed` 偶有局限；遇到解析错误应优先切换 `yosys-slang`（`read_slang`），不得为此破坏规范 SV-2017 代码。
4. **逻辑深度粗估**：如需快速观察关键组合深度，可在独立只读命令中追加 `techmap; abc -g simple; ltp` 估算最深路径层级（仅供相对比较，**严禁**替代工艺库 STA）。
