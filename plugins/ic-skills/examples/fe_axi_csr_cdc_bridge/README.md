# Reference Front-End IP: `fe_axi_csr_cdc_bridge`

端到端纯数字 IC 前端设计参考 IP（Dogfooding 样例），完整跑通 `ic-skills` 12-Skill 工作流（严禁包含 UVM/仿真测试平台、后端 P&R/STA Signoff 或模拟电路）。

## 目录结构
- `spec/arch_spec.md` & `spec/spec.json` — 微架构规格与机器可读接口/时序锁（`fe-spec-arch`）
- `csr/regs.rdl` & `csr/ctrl_bitfield.md` — SystemRDL 2.0 寄存器源头与位域守恒表（`fe-csr-rdl` + `fe-diagram-wave`）
- `wave/axi_csr_wave.json` — 严格 WaveJSON 握手时序图源（`fe-diagram-wave`）
- `rtl/fe_axi_csr_cdc_bridge.sv` & `rtl/filelist.f` — 复用 `primitives/`（`prim_rst_sync`, `prim_icg`, `prim_flop_2sync`, `prim_fifo_async`, `prim_skid_buf`）的可综合 SV-2017 RTL（`fe-rtl-design` + `fe-bus-protocol`）
- `sdc/fe_intent.sdc` — 前端初始 SDC 时序意图（含 `create_generated_clock`、`set_clock_groups -asynchronous` 与 `set_max_delay -datapath_only`，禁用粗暴 `set_false_path`）（`fe-sdc-intent`）
- `reports/` — 脱敏后的只读 Lint 报告、`excerpts.md`、CDC/RDC 双通道交叉报告与 `handoff_checklist.md`（`fe-lint-gate` + `fe-cdc-rdc-review` + `fe-review-handoff`）
