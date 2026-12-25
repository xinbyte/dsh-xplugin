# Pre-Synthesis Readiness Report

- **Top Module**: `<top_module>`
- **Evidence Level**: `L3 PRE_SYNTH_OK` (does NOT prove PDK timing, power, or formal equivalence)
- **RTL SHA-256**: `<sha256>` (Read-only integrity: PASS)
- **Yosys Version**: `<version>`

## 1. Gate Summary
| Check | Count | Verdict |
| :--- | :---: | :---: |
| `PROC_LATCH` (from `proc` log) | 0 | PASS |
| `CHECK_ASSERT` (from `check -assert`) | 0 | PASS |
| `YOSYS_ERROR` | 0 | PASS |
| `latch_cells` (`$dlatch`) | 0 | PASS |

## 2. Resource Estimate (`yosys stat`)
| Metric | Value | Notes |
| :--- | :---: | :--- |
| Wires / Wire Bits | 0 / 0 | |
| Cells | 0 | Generic RTLIL cells |
| FF Cells (`$dff`/`$adff`/`$adffe`) | 0 | |
| Latch Cells (`$dlatch`) | 0 | Must be 0 |
| Memories | 0 | |

## 3. Warnings & Recommendations
Summarize any unique warnings, black-box assumptions, or recommended RTL follow-ups (without modifying RTL).
