# Rules: fe-synth-readiness

Authority: `RULES.md` > `SKILL.md` > `references/` & `templates/`. Rule IDs are permanent and never reused.

- **FE-SYN-001 Strict read-only mode**: MUST NOT edit user RTL, constraints, or scripts during synthesis-readiness review; verify pre/post SHA-256 via `engine/fingerprint.py`. Why: keeps structural pre-check auditable and non-destructive. Check: `fingerprint.py verify` exits 0.
- **FE-SYN-002 Always capture Yosys `proc` latch logs**: MUST run Yosys WITHOUT `-q` silence and parse the full log through `engine/diag_parser.py` to detect `Latch inferred for signal` (while ignoring `No latch inferred for signal`). Why: `yosys check -assert` alone does NOT fail on inferred latches! Check: `diag_parser.py parse --tool yosys` reports zero `PROC_LATCH` diagnostics.
- **FE-SYN-003 Run `hierarchy -check` and `check -assert`**: MUST elaborate with `hierarchy -check -top <top>`, run `proc; opt; check -assert; stat`, and inspect undriven wires, multi-driven nets, and combinational loops. Why: catches structural defects before expensive commercial synthesis runs. Check: Yosys exit code 0 and zero `CHECK_ASSERT` errors.
- **FE-SYN-004 Never claim PDK timing or commercial signoff**: MUST explicitly tag Yosys output as evidence level `L3 PRE_SYNTH_OK`, NOT target-node timing, power, or formal equivalence signoff. Why: enforces evidence non-escalation. Check: report includes explicit evidence-level badge.
- **FE-SYN-005 Honest missing-tool behavior**: MUST probe `yosys` with `engine/env_probe.py`; if missing, emit `MISSING_TOOL / NOT_RUN` with install instructions. Why: zero fabricated passes. Check: matches `env_probe.py`.
- **FE-SYN-006 Report FF, latch, and memory inference summary**: MUST extract cell, wire, FF (`$dff`/`$adff`/`$adffe`), latch (`$dlatch`), and memory counts using `diag_parser.parse_yosys_stat`. Why: unexpected latches or register explosions reveal RTL modeling bugs immediately. Check: counts match `stat` output verbatim.
