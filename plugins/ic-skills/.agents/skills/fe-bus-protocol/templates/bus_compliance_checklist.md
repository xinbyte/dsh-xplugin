# 总线协议前端合规审计表

- **模块名称**：`<module_name>`
- **协议类型**：AXI4 / AXI4-Lite / AXI4-Stream / APB4 / AHB5 / CHI / TileLink
- **RTL 版本（SHA-256）**：`<sha256_prefix>`

| 规则 ID | 检查项 | 结果 (`PASS`/`FAIL`/`N/A`) | RTL 证据 (`file:line`) | 备注 |
| :--- | :--- | :---: | :--- | :--- |
| `FE-BUS-001` | `*_valid` 不组合依赖 `*_ready` | PASS | `<file>:<line>` | |
| `FE-BUS-002` | `valid && !ready` 期间信号与载荷保持稳定 | PASS | `<file>:<line>` | |
| `FE-BUS-003` | 复位期间所有 `*_valid == 0` | PASS | `<file>:<line>` | |
| `FE-BUS-004` | 边界长 `ready` 链已插入 `prim_skid_buf` | PASS | `<file>:<line>` | |
| `FE-BUS-005` | 突发长度、4KB/1KB 边界与 `WSTRB`/`TKEEP` 合规 | PASS | `<file>:<line>` | |
| `FE-BUS-006` | 协议专属相位/信用/通道层级无死锁 | PASS | `<file>:<line>` | |

## 静态检查执行状态
- `engine/design_graph.py rtl`：`<PASS / FAIL>`
- `slang`：`<EXECUTED / MISSING_TOOL>`
- `verilator --lint-only -Wall`：`<EXECUTED / MISSING_TOOL>`
