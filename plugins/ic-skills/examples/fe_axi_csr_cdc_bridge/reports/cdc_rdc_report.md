# CDC / RDC Structural Pre-Signoff Report — `fe_axi_csr_cdc_bridge`

- **Top Module**: `fe_axi_csr_cdc_bridge`
- **Evidence Level**: `L4 STRUCTURAL_CDC_PRECHECK` (does NOT replace commercial SpyGlass / VC Static / Questa CDC/RDC signoff; `vc_static_shell` and `spyglass` are `NOT_INSTALLED` in this environment)
- **RTL Combined SHA-256**: `5ea2e5b68b0f031ac77635751d00f25a979ae7165ab218c526a1bc028b036fef` (Read-only integrity: PASS)
- **Dual-Channel Script**: `skills/fe-cdc-rdc-review/scripts/cdc_crosscheck.py --top fe_axi_csr_cdc_bridge`

## 1. Clock & Reset Domain Matrix (Pass 1 RTL / Pass 2 SDC Reconciled)
| Domain | RTL Clock | SDC Clock (Target) | Reset & Bridge | Missing in SDC | Unused in RTL |
| :--- | :--- | :--- | :--- | :---: | :---: |
| `cfg` | `clk_cfg_i` | `clk_cfg` (`clk_cfg_i`, 5.0 ns) | `rst_cfg_ni` -> `prim_rst_sync` | No | No |
| `core` | `clk_core_i` | `clk_core` (`clk_core_i`, 2.0 ns) | `rst_core_ni` -> `prim_rst_sync` | No | No |
| `core_gated` | `core_gclk` | `core_gclk` (`gclk_o`, gen from `clk_core_i`) | `rst_core_sync_n` | No | No |

- `needs_clock_group_declaration`: `false` (`set_clock_groups -asynchronous` declared)
- `coarse_clock_false_paths`: `[]` (all CDC paths bounded with `set_max_delay -datapath_only 1.6`)

## 2. Crossing Inventory (7 Legal Mechanisms)
| ID | Source (`file:line`) | Dest (`file:line`) | Signal Type | Mechanism | Evidence Depth |
| :--- | :--- | :--- | :--- | :--- | :--- |
| X01 | `fe_axi_csr_cdc_bridge.sv:229` (`ctrl_en_q`) | `u_sync_ctrl_en` | single-bit quasi-static | `two-flop synchronizer` | RTL verified (`prim_flop_2sync`) |
| X02 | `fe_axi_csr_cdc_bridge.sv:230` (`ctrl_cg_en_q`) | `u_sync_cg_en` | single-bit quasi-static | `two-flop synchronizer` | RTL verified (`prim_flop_2sync`) |
| X03 | `u_cmd_fifo_async` (`wclk=clk_cfg_i`) | `rclk=clk_core_i` | 32-bit command stream | `async FIFO (Gray)` | RTL verified (`prim_fifo_async`) |
| X04 | `u_rsp_fifo_async` (`wclk=clk_core_i`) | `rclk=clk_cfg_i` | 32-bit response stream | `async FIFO (Gray)` | RTL verified (`prim_fifo_async`) |

## 3. RDC & SDC Exception Assessment
- Both `rst_cfg_ni` and `rst_core_ni` pass through dedicated `prim_rst_sync` bridges (async assert, sync deassert; no combinational gating).
- All 5 `set_max_delay -datapath_only 1.6` constraints limit Gray/sync skew to `0.8 * min(2.0 ns, 5.0 ns)`.
- Zero blanket `set_false_path` constraints used.

## 4. Findings Register (Designer Sign-Off Ledger)
| ID | Severity | Title | Evidence | Proposed verdict | Engineer Confirmation | Engineer | Date | Resolution |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| C01 | info | All 4 CDC crossings use verified prim_* structures; commercial signoff pending | fe_axi_csr_cdc_bridge.sv:260 | not CDC | Pending |  |  |  |
