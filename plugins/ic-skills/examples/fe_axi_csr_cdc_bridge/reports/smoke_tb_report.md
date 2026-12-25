# Directed Unit Smoke TB Report — `fe_axi_csr_cdc_bridge`

- **DUT Top**: `fe_axi_csr_cdc_bridge`
- **TB Top**: `tb_fe_axi_csr_cdc_bridge_smoke` (`tb/tb_fe_axi_csr_cdc_bridge_smoke.sv`)
- **RTL Combined SHA-256**: `5ea2e5b68b0f031ac77635751d00f25a979ae7165ab218c526a1bc028b036fef`
- **Simulator (Tier 1)**: Synopsys `vcs` `W-2024.09-SP1_Full64` (`-full64 -sverilog -kdb -debug_access+all -timescale=1ns/1ps +define+DUMP_FSDB`)
- **Result**: **`PASS`** (`sim_exit_code: 0`)
- **FSDB Generated**: **`true`** (`wave.fsdb` created in isolated scratch dir and cleaned after verification; not committed)
- **Scope Note**: Standalone directed SV designer self-check only (zero UVM / constrained-random / coverage signoff frameworks).

## 1. Directed Scenarios Verified
1. **Async reset release (200 MHz `clk_cfg_i` / 500 MHz `clk_core_i`)**: confirmed `s_axil_bvalid_o`, `s_axil_rvalid_o`, `m_cmd_valid_o`, and `irq_o` all held at `0` during reset.
2. **AXI4-Lite CSR loopback & error handling**: `CTRL` write/readback (`0x0000_0001`), `STATUS` (`cmd_ready=1`, `rsp_valid=0`), and empty `RSP_RX` read returning `SLVERR` (`2'b10`).
3. **CDC command async FIFO & backpressure stability**: pushed 3 beats (`DEAD_0001`, `BEEF_0002`, `CAFE_0003`), held `m_cmd_ready_i=0` for 5 `clk_core_i` cycles asserting `m_cmd_valid_o=1` and stable `m_cmd_data_o=DEAD_0001`, then drained all 3 in strict FIFO order.
4. **CDC response async FIFO, IRQ & W1C clear**: sent `1234_5678` from 500 MHz domain, observed `irq_o=1` on 200 MHz domain, read back `1234_5678` (`OKAY`), cleared via `IRQ_STATUS` W1C write (`0x1`), verified `irq_o=0`.
5. **Independent watchdog**: active (`2000` `clk_cfg_i` cycles); did not trigger.

## 2. Strict 3-Layer Log Verification (`run_smoke_tb.py`)
| Layer | Check | Status |
| :---: | :--- | :---: |
| 1 | Simulation log non-empty | PASS |
| 2 | Zero `[FAIL]` / `Error-[` / `Fatal` lines (excluding host `LINX_KRNL` banner) | PASS |
| 3 | Explicit `[FINISH] PASS` marker present | PASS |

> **Calibration fix captured during first run**: VCS reported `Error-[ITSFM] Illegal timescale` when mixing timescale-free ASIC RTL with a `timescale`-bearing TB. Fixed in `skills/fe-unit-smoke-tb/scripts/run_smoke_tb.py` by passing `-timescale=1ns/1ps`.

## 3. Waveform Debug Command
```bash
verdi -dbdir simv.daidir -ssf wave.fsdb
# Headless SSH server: DISPLAY=<X11_DISPLAY> XAUTHORITY=<USER_HOME>/.Xauthority verdi -dbdir simv.daidir -ssf wave.fsdb
# Without VNC: xvfb-run -a verdi -dbdir simv.daidir -ssf wave.fsdb
```
