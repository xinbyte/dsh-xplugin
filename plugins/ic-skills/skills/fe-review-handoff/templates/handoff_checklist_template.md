# Front-End Design Review & Handoff Checklist

- **IP / Subsystem**: `<ip_name>`
- **Revision / RTL SHA-256**: `<sha256>`
- **Read-Only Integrity**: PASS (`engine/fingerprint.py verify`)
- **Language Mode**: English / Bilingual (switchable for cross-team review)

## 1. Gate Evidence Matrix (No Evidence Escalation)
| Gate | Skill | Evidence Level | Tool & Version | Status | Report SHA-256 |
| :--- | :--- | :--- | :--- | :---: | :--- |
| Lint | `fe-lint-gate` | `L2 LINT_CLEAN` | `verilator` / `slang` | PASS / NOT_RUN | `<hash>` |
| Pre-Synth | `fe-synth-readiness` | `L3 PRE_SYNTH_OK` | `yosys` | PASS / NOT_RUN | `<hash>` |
| CDC / RDC | `fe-cdc-rdc-review` | `L4 STRUCTURAL_CDC_PRECHECK` | `cdc_crosscheck.py` | PASS / NOT_RUN | `<hash>` |
| Low Power | `fe-lowpower-upf` | Intent Review | Manual / UPF tool | PASS / N/A | `<hash>` |
| FE SDC | `fe-sdc-intent` | Intent Review | `cdc_crosscheck.py` | PASS / NOT_RUN | `<hash>` |

## 2. FE -> DV Handoff Package
- [x] Frozen `arch_spec.md` & `spec.json` (`design_graph.py spec` PASS)
- [x] Timing waveforms (strict WaveJSON) & architecture diagram sources
- [x] SystemRDL `.rdl` + regenerated C header / docs / IP-XACT (zero diff)
- [x] Deterministic RTL filelist (`Bender.lock` / FuseSoC `.core`)
- [x] Documented edge cases, error recovery & known limitations

## 3. FE -> PD Handoff Package
- [x] Frozen synthesizable SV-2017 RTL filelist (zero simulation-only constructs)
- [x] Initial `fe_intent.sdc` (clock coverage 100%, no unjustified `set_false_path`)
- [x] `design.upf` (UPF 2.1/3.0, zero legacy `create_pst`, isolation clamps defined)
- [x] Black-box / SRAM macro list & clock/reset/power-domain matrix
- [x] Signed Waiver register (all items named, dated, with invalidation condition)

## 4. Findings Register (Final Handoff Sign-Off)
| ID | Severity | Title | Evidence | Proposed verdict | Engineer Confirmation | Engineer | Date | Resolution |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| H01 | info | All FE handoff artifacts match frozen SHA-256 | handoff_sha256.json | intent-ok | Pending |  |  |  |
