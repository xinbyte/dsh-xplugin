# Front-End Design Review & Handoff Checklist — `fe_axi_csr_cdc_bridge`

- **IP / Subsystem**: `fe_axi_csr_cdc_bridge`
- **Revision / RTL SHA-256**: `5ea2e5b68b0f031ac77635751d00f25a979ae7165ab218c526a1bc028b036fef`
- **Read-Only Integrity**: PASS (`engine/fingerprint.py verify`)
- **Active Toolchain Profile**: `commercial_vcs_verdi` (Tier 1 VCS/Verdi `W-2024.09-SP1` + Tier 2 Verilator/Yosys cross-check)

## 1. Gate Evidence Matrix (No Evidence Escalation)
| Gate | Skill | Tier | Evidence Level | Tool & Version | Status |
| :--- | :--- | :---: | :--- | :--- | :---: |
| Architecture | `fe-spec-arch` | Core | Contract Locked | `design_graph.py spec` | PASS |
| Bitfield / Wave | `fe-diagram-wave` | Core | Width Conserved | `bytefield_check.py`, `json.tool` | PASS |
| Bus Protocol | `fe-bus-protocol` | Core | Static Checked | `axi_static_check.py` | PASS |
| Elab & Lint (Tier 1) | `fe-lint-gate` | Tier 1 | `L2 LINT_CLEAN` | `vcs W-2024.09-SP1 (-kdb=only +lint=all,noVCDE)` | PASS (0 design diags) |
| Lint (Tier 2) | `fe-lint-gate` | Tier 2 | `L2 LINT_CLEAN` | `verilator 5.020 (-Wall)` | PASS (0 warnings) |
| Pre-Synth | `fe-synth-readiness` | Tier 2 | `L3 PRE_SYNTH_OK` | `yosys 0.33 (proc + check -assert)` | PASS (0 latches) |
| CDC / RDC | `fe-cdc-rdc-review` | Tier 2 | `L4 STRUCTURAL_CDC_PRECHECK` | `cdc_crosscheck.py --top fe_axi_csr_cdc_bridge` | PASS |
| Commercial CDC/Lint | `fe-cdc-rdc-review` | Tier 1 | `L5 COMMERCIAL_SIGNOFF` | `vc_static_shell` / `spyglass` | NOT_INSTALLED |
| KDB Walkthrough | `fe-diagram-wave` | Tier 1 | KDB Verified | `verdi W-2024.09-SP1 (-batch + DISPLAY/XAUTH)` | PASS |

## 2. FE -> DV Handoff Package
- [x] Frozen `spec/arch_spec.md` & `spec/spec.json` (`design_graph.py spec` PASS)
- [x] Strict WaveJSON `wave/axi_csr_wave.json` & `csr/ctrl_bitfield.md` (32/32 bits conserved)
- [x] SystemRDL 2.0 `csr/regs.rdl` (note: `peakrdl` `NOT_INSTALLED` locally; source validated manually)
- [x] Deterministic filelist `rtl/filelist.f`
- [x] Documented CDC assumptions, W1C `hwset` tie-break, and `SLVERR` behavior on full FIFO / empty read

## 3. FE -> PD Handoff Package
- [x] Frozen synthesizable SV-2017 RTL (`rtl/fe_axi_csr_cdc_bridge.sv` + 5 `primitives/prim_*.sv`)
- [x] Initial `sdc/fe_intent.sdc` (100% clock coverage, `create_generated_clock`, `set_max_delay -datapath_only 1.6`)
- [x] `prim_icg` with `scan_en_i` bypass for DFT scan-shift readiness
- [x] Zero black-box/SRAM macros; zero combinational cycles

## 4. Findings Register (Final Handoff Sign-Off)
| ID | Severity | Title | Evidence | Proposed verdict | Engineer Confirmation | Engineer | Date | Resolution |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| H01 | info | All FE gates pass; commercial VC Static/SpyGlass signoff remains required before tapeout | reports/lint_review_report.md | intent-ok (Option A) | Pending |  |  |  |
