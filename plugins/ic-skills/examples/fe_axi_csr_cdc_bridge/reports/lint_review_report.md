# Static Lint Review Report — `fe_axi_csr_cdc_bridge` (Phase 01)

- **Top Module**: `fe_axi_csr_cdc_bridge`
- **RTL Combined SHA-256**: `5ea2e5b68b0f031ac77635751d00f25a979ae7165ab218c526a1bc028b036fef` (6 files)
- **Read-Only Integrity Check**: PASS (`engine/fingerprint.py verify`)
- **Active Toolchain Profile**: `commercial_vcs_verdi` (Tier 1) + Tier 2 cross-check
- **Tools Executed**:
  - `vcs` `W-2024.09-SP1_Full64` (`-full64 -sverilog -kdb=only +lint=all,noVCDE`): **0 design errors, 0 design lint warnings**, KDB generated in 0.566s (1 host-env note: `LINX_KRNL` unsupported kernel banner — non-RTL)
  - `verilator` `5.020` (`--lint-only -Wall`): **0 warnings, 0 errors**
  - `yosys` `0.33` (`hierarchy -check; proc; opt; check -assert; stat`): **0 `PROC_LATCH`, 0 `CHECK_ASSERT`** (4 benign `Replacing memory \sync_q with list of registers` notes)
  - `axi_static_check.py`: **PASS (0 findings)**
  - `vc_static_shell` / `spyglass` / `slang`: `MISSING_TOOL / NOT_INSTALLED`
- **Parser & Count Reconciliation**: `diag_parser.py` matched VCS/Yosys logs with delta = 0.

## 1. Overview & Phase Trend
| Phase | Fatal | Error | Warning | Info | New | Remaining | Reopened | Fixed |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| phase_01 | 0 | 0 | 0 | 1 | 1 | 0 | 0 | 0 |

## 2. Log Scan Assessment
- Design status: `OK` (zero `BLOCKING` design lines; `simv.daidir` KDB generated cleanly with `-kdb=only`, zero `simv` binary linked).
- Host environment note: `Warning-[LINX_KRNL]` reported by VCS wrapper on container Linux kernel; documented as non-RTL infrastructure note.

## 3. Group Analysis (Worst Severity First)
- **G01 [INFO] — `LINX_KRNL` (Host kernel banner)**
  - Verdict: `setup-or-false-positive`
  - Explanation: Synopsys VCS `W-2024.09-SP1` wrapper emits an informational warning when running on a newer Linux kernel version than listed in its matrix.
  - Evidence: `<REPO>/examples/fe_axi_csr_cdc_bridge/rtl/filelist.f` (wrapper stdout before compilation)
  - Option A (Recommended): Run in qualified OS/kernel image or retain as documented infrastructure note.
  - Option B: Keep monitoring for unexpected tool crashes across kernel upgrades.
  - Residual Risk: Low (compile, elab, and KDB generation completed with exit code 0).

## 4. Open Questions
None blocking Phase 01 review.

## 5. Findings Register (Designer Sign-Off Ledger)
| ID | Severity | Title | Evidence | Proposed verdict | Engineer Confirmation | Engineer | Date | Resolution |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| G01 | info | Host kernel LINX_KRNL wrapper note (0 RTL defects) | vcs stdout (filelist.f) | setup-or-false-positive (Option A) | Pending |  |  |  |
