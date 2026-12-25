# Static Lint Review Report (Phase 01)

- **Top Module**: `<top_module>`
- **RTL Combined SHA-256**: `<sha256>`
- **Read-Only Integrity Check**: PASS (`engine/fingerprint.py verify`)
- **Tools Executed**: `verilator` (v5.020) / `slang` (MISSING_TOOL) / `verible-verilog-lint` (MISSING_TOOL)
- **Parser & Count Reconciliation**: Matched tool summary line (delta = 0).

## 1. Overview & Phase Trend
| Phase | Fatal | Error | Warning | Info | New | Remaining | Reopened | Fixed |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| phase_01 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

## 2. Log Scan Assessment
- Status: `OK` (zero `BLOCKING` lines; degrading items listed below if any).

## 3. Group Analysis (Worst Severity First)
Describe each group (`G01`, `G02`, ...) with Verdict, Explanation, RTL Evidence (`file:line`), Option A/B (with effect and risk), Recommended Option, and Residual Risk.

## 4. Open Questions
List any unresolved design-intent questions with >=2 concrete options.

## 5. Findings Register (Designer Sign-Off Ledger)
| ID | Severity | Title | Evidence | Proposed verdict | Engineer Confirmation | Engineer | Date | Resolution |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| G01 | info | Clean baseline example row | rtl/top.sv:1 | intent-ok (Option A) | Pending |  |  |  |
