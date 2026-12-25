# UPF 2.1/3.0 与前端低功耗审查清单

1. **现代化语法**：全文件采用 `upf_version 2.1`（或 `3.0`）、`create_supply_set`、`add_power_state`，禁止 `create_pst` / `add_pst_state`。
2. **Isolation Clamp 安全性**：
   - `valid`、`req`、`we`、`en`、高有效 `irq` → `-clamp_value 0`
   - 低有效 `rst_n`、`cs_n`、`req_n` → `-clamp_value 1`
   - 保持上一拍状态的特殊接口 → 显式评估 `-clamp_value latch` 的面积与仿真成本
3. **Isolation 控制信号电源**：`isolation_signal` 必须来自**常开域（AON）**，绝不能由自身即将掉电的域驱动。
4. **Power Switch 控制顺序**：上下电控制必须由常开 PMU 严格分拍执行，严禁 ISO 使能与 Power Switch 同时翻转。
5. **RTL 门控时钟与 DFT**：全部门控时钟统一例化 `prim_icg`，`scan_en_i` 旁路接通顶层测试模式信号。
6. **诚实声明边界**：静态检查不等同于 VC LP / Conformal LP 等商业工具的正式低功耗等价与电气签核。
