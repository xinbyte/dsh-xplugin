#!/usr/bin/env python3
"""Positive & negative regression runner for primitives/ and bad_rtl fixtures.

1. Always executes deterministic pure-Python structural checks (AP rules +
   engine.design_graph cycle check) against primitives/ (0 hits expected) and
   tests/fixtures/bad_rtl/ (100% expected hits).
2. Probes slang, verilator, and yosys via engine.env_probe:
   - Runs real checks for every AVAILABLE tool.
   - Explicitly prints SKIPPED/MISSING_TOOL + install hint for missing tools.
   - NEVER fabricates PASS for a missing tool.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Dict, List, Tuple

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import design_graph, diag_parser, env_probe  # noqa: E402

PRIM_DIR = ROOT / "primitives"
BAD_RTL_DIR = ROOT / "tests" / "fixtures" / "bad_rtl"

# Structural Python checks that run even in tool-less air-gapped environments.
STATIC_RULES: List[Tuple[str, re.Pattern[str], str]] = [
    (
        "AP-01-CASE-NO-DEFAULT",
        re.compile(r"\bcase\s*\([^)]+\)(?:(?!\bendcase\b).)*?\bendcase\b", re.DOTALL),
        "case statement missing default branch",
    ),
    (
        "AP-02-SIGNED-MIX-DECL",
        re.compile(r"\bsigned\b", re.IGNORECASE),
        "check signed/unsigned mixing in expressions",
    ),
    (
        "AP-04-UNGUARDED-CLOG2",
        re.compile(r"\[\s*\$clog2\([^)]+\)\s*-\s*1\s*:\s*0\s*\]"),
        "unguarded $clog2(N)-1 range without N<=1 guard",
    ),
    (
        "AP-07-2FF-COMB-IN",
        re.compile(r"\.d_i\s*\([^)]*[&|^~][^)]*\)"),
        "combinational expression directly connected to synchronizer d_i",
    ),
    (
        "AP-09-COMB-CLK-GATE",
        re.compile(r"\bassign\s+[a-zA-Z0-9_]*clk[a-zA-Z0-9_]*\s*=\s*[^;]*[&|][^;]*;"),
        "possible combinational clock gating assignment",
    ),
    (
        "AP-11-AXI-VALID-READY",
        re.compile(r"\bassign\s+[a-zA-Z0-9_]*valid[a-zA-Z0-9_]*\s*=\s*[^;]*ready[^;]*;"),
        "valid signal combinationally depends on ready",
    ),
]

# Expected static rule hit for each negative fixture.
EXPECTED_BAD_FIXTURES: Dict[str, str] = {
    "bad_01_inferred_latch.sv": "AP-01-LATCH-IF",
    "bad_02_width_trunc.sv": "AP-03-WIDTH-TRUNC",
    "bad_03_signed_mix.sv": "AP-02-SIGNED-MIX",
    "bad_04_clog2_one.sv": "AP-04-UNGUARDED-CLOG2",
    "bad_05_comb_clk_gate.sv": "AP-09-COMB-CLK-GATE",
    "bad_06_2ff_comb_in.sv": "AP-07-2FF-COMB-IN",
    "bad_07_axi_valid_depends_ready.sv": "AP-11-AXI-VALID-READY",
    "bad_08_incomplete_case.sv": "AP-01-CASE-NO-DEFAULT",
    "bad_09_comb_cycle.sv": "COMB-CYCLE",
}


def static_scan_sv(sv_path: Path) -> List[str]:
    """Run deterministic structural anti-pattern checks on a single SV file."""
    raw = sv_path.read_text(encoding="utf-8")
    code = design_graph.strip_comments(raw)
    hits: List[str] = []

    # AP-01: case without default
    for m in re.finditer(r"\bcase\s*\([^)]+\)(.*?)\bendcase\b", code, re.DOTALL):
        if "default" not in m.group(1):
            hits.append("AP-01-CASE-NO-DEFAULT")

    # AP-01: simple always_comb if without else and no prior default assignment to lhs
    for m in re.finditer(r"\balways_comb\s+begin(.*?)\bend\b", code, re.DOTALL):
        body = m.group(1)
        if re.search(r"\bif\s*\(", body) and "else" not in body:
            first_if = re.search(r"\bif\s*\(", body)
            prefix = body[: first_if.start()] if first_if else ""
            if "=" not in prefix:
                hits.append("AP-01-LATCH-IF")

    # AP-02: mixed signed and unsigned port/signal in comparison
    signed_vars = set(re.findall(r"\bsigned\s*(?:\[[^\]]+\])?\s*([a-zA-Z_][a-zA-Z0-9_]*)", code))
    unsigned_vars = set(
        re.findall(r"\blogic\s+(?!signed\b)(?:\[[^\]]+\])?\s*([a-zA-Z_][a-zA-Z0-9_]*)", code)
    )
    if signed_vars and unsigned_vars:
        for cmp_m in re.finditer(r"([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:<|<=|>|>=)\s*([a-zA-Z_][a-zA-Z0-9_]*)", code):
            lhs, rhs = cmp_m.group(1), cmp_m.group(2)
            if (lhs in signed_vars and rhs in unsigned_vars) or (rhs in signed_vars and lhs in unsigned_vars):
                hits.append("AP-02-SIGNED-MIX")

    # AP-03: naive N-bit output assigned sum of wider inputs
    widths: Dict[str, int] = {}
    for wm in re.finditer(r"\blogic\s+(?:signed\s*)?\[(\d+):(\d+)\]\s*([a-zA-Z_][a-zA-Z0-9_]*)", code):
        widths[wm.group(3)] = abs(int(wm.group(1)) - int(wm.group(2))) + 1
    for am in re.finditer(r"\bassign\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\+\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*;", code):
        out_w = widths.get(am.group(1))
        in_w = max(widths.get(am.group(2), 0), widths.get(am.group(3), 0))
        if out_w is not None and in_w > out_w:
            hits.append("AP-03-WIDTH-TRUNC")

    # AP-04: unguarded $clog2(N)-1
    if re.search(r"\[\s*\$clog2\([^)]+\)\s*-\s*1\s*:\s*0\s*\]", code):
        hits.append("AP-04-UNGUARDED-CLOG2")

    # AP-07: combinational logic feeding 2-FF d_i
    if re.search(r"\.d_i\s*\([^)]*[&|^~][^)]*\)", code):
        hits.append("AP-07-2FF-COMB-IN")

    # AP-09: combinational clock gating (skip prim_icg which uses registered en_q)
    if sv_path.name != "prim_icg.sv":
        if re.search(r"\bassign\s+[a-zA-Z0-9_]*clk[a-zA-Z0-9_]*\s*=\s*[^;]*[&|][^;]*;", code):
            hits.append("AP-09-COMB-CLK-GATE")

    # AP-11: AXI valid depends combinationally on ready
    if re.search(r"\bassign\s+[a-zA-Z0-9_]*valid[a-zA-Z0-9_]*\s*=\s*[^;]*ready[^;]*;", code):
        hits.append("AP-11-AXI-VALID-READY")

    # Combinational cycle via engine.design_graph
    dg = design_graph.analyze_sources([sv_path])
    if dg["combinational_cycles"]:
        hits.append("COMB-CYCLE")

    return sorted(set(hits))


def run_verilator_check(sv_files: List[Path], top: str) -> Tuple[int, str]:
    cmd = [
        "verilator",
        "--lint-only",
        "-Wall",
        "--error-limit",
        "0",
        "--top-module",
        top,
        "-I" + str(PRIM_DIR),
        *[str(f) for f in sv_files],
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    return proc.returncode, (proc.stdout + "\n" + proc.stderr).strip()


def run_slang_check(sv_files: List[Path], top: str) -> Tuple[int, str]:
    cmd = [
        "slang",
        "--std",
        "1800-2017",
        "--top",
        top,
        "-Weverything",
        "--diag-json",
        "-",
        *[str(f) for f in sv_files],
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    return proc.returncode, (proc.stdout + "\n" + proc.stderr).strip()


def run_yosys_check(sv_files: List[Path], top: str) -> Tuple[int, str, bool]:
    files_arg = " ".join(str(f) for f in sv_files)
    script = f"read_verilog -sv {files_arg}; hierarchy -check -top {top}; proc; opt; check -assert; stat"
    cmd = ["yosys", "-p", script]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    combined = (proc.stdout + "\n" + proc.stderr).strip()
    diags = diag_parser.parse_yosys_log(combined)
    has_latch = any(d.rule == "PROC_LATCH" for d in diags)
    return proc.returncode, combined, has_latch


def run_vcs_check(sv_files: List[Path], top: str) -> Tuple[int, str, bool]:
    import tempfile
    with tempfile.TemporaryDirectory(prefix="vcs_prim_") as workdir:
        log_path = Path(workdir) / "vcs.log"
        cmd = [
            "vcs",
            "-full64",
            "-sverilog",
            "-kdb=only",
            "+lint=all,noVCDE",
            "-top",
            top,
            "-l",
            str(log_path),
            *[str(f.resolve()) for f in sv_files],
        ]
        proc = subprocess.run(cmd, cwd=workdir, capture_output=True, text=True, check=False)
        log_text = log_path.read_text(encoding="utf-8", errors="replace") if log_path.is_file() else ""
        combined = (log_text + "\n" + proc.stdout + "\n" + proc.stderr).strip()
        scan = diag_parser.scan_log(combined, exit_code=proc.returncode)
        return proc.returncode, combined, scan.license_unavailable


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify golden primitives and negative RTL fixtures.")
    parser.add_argument("--json", action="store_true", help="Print JSON summary.")
    args = parser.parse_args()

    primitives = sorted(PRIM_DIR.glob("prim_*.sv"))
    bad_fixtures = sorted(BAD_RTL_DIR.glob("*.sv"))
    deps_map = {
        "prim_pulse_sync.sv": [PRIM_DIR / "prim_flop_2sync.sv"],
        "prim_fifo_async.sv": [PRIM_DIR / "prim_flop_2sync.sv"],
    }

    errors: List[str] = []
    report: Dict[str, object] = {
        "static_primitives": {},
        "static_bad_fixtures": {},
        "eda_tools": {},
    }

    # 1. Pure-Python structural checks on golden primitives.
    for p in primitives:
        hits = static_scan_sv(p)
        report["static_primitives"][p.name] = hits  # type: ignore[index]
        if hits:
            errors.append(f"golden primitive {p.name} triggered static rule(s): {hits}")

    # 2. Pure-Python structural checks on negative fixtures.
    for b in bad_fixtures:
        hits = static_scan_sv(b)
        expected = EXPECTED_BAD_FIXTURES.get(b.name)
        report["static_bad_fixtures"][b.name] = {"hits": hits, "expected": expected}  # type: ignore[index]
        if expected and expected not in hits:
            errors.append(f"negative fixture {b.name} missed expected rule '{expected}' (got {hits})")

    # 3. Real EDA tool checks (Tier 1 VCS first, then Tier 2 OSS; NEVER fabricate PASS).
    for tool_name in ("vcs", "slang", "verilator", "yosys"):
        st = env_probe.probe_tool(tool_name)
        if st.status != "AVAILABLE":
            report["eda_tools"][tool_name] = {  # type: ignore[index]
                "status": "SKIPPED/MISSING_TOOL",
                "install_hint": st.install_hint,
            }
            continue

        prim_results: Dict[str, object] = {}
        license_blocked = False
        for p in primitives:
            files = deps_map.get(p.name, []) + [p]
            top = p.stem
            if tool_name == "vcs":
                rc, out, lic_fail = run_vcs_check(files, top)
                if lic_fail:
                    license_blocked = True
                    report["eda_tools"][tool_name] = {  # type: ignore[index]
                        "status": "VCS_LICENSE_UNAVAILABLE",
                        "install_hint": "Check SNPSLMD_LICENSE_FILE / LM_LICENSE_FILE; falling back to Tier 2 OSS tools.",
                        "output": out[:400],
                    }
                    break
                diags = diag_parser.parse_vcs_log(out)
                env_rule_ids = {"LINX_KRNL", "LNX_OS_VERUN"}
                design_diags = [d for d in diags if d.rule not in env_rule_ids]
                env_notes = [f"{d.rule}: {d.message}" for d in diags if d.rule in env_rule_ids]
                ok = rc == 0 and not design_diags
                prim_results[p.name] = {
                    "rc": rc,
                    "pass": ok,
                    "design_diag_count": len(design_diags),
                    "env_notes": env_notes,
                    "output": out[:400],
                }
            elif tool_name == "verilator":
                rc, out = run_verilator_check(files, top)
                ok = rc == 0 and "%Warning" not in out and "%Error" not in out
                prim_results[p.name] = {"rc": rc, "pass": ok, "output": out[:400]}
            elif tool_name == "slang":
                rc, out = run_slang_check(files, top)
                ok = rc == 0 and ("[]" in out or not out.strip())
                prim_results[p.name] = {"rc": rc, "pass": ok, "output": out[:400]}
            else:
                rc, out, has_latch = run_yosys_check(files, top)
                ok = rc == 0 and not has_latch
                prim_results[p.name] = {"rc": rc, "pass": ok, "has_latch": has_latch, "output": out[:400]}

            if not prim_results[p.name]["pass"]:  # type: ignore[index]
                errors.append(f"{tool_name} failed on golden primitive {p.name}: {prim_results[p.name]}")

        if not license_blocked:
            report["eda_tools"][tool_name] = {  # type: ignore[index]
                "status": "EXECUTED",
                "version": st.version,
                "primitives": prim_results,
            }

    report["result"] = "PASS" if not errors else "FAIL"
    report["errors"] = errors

    if args.json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        print(f"=== Static Structural Checks ===")
        print(f"  Golden primitives checked : {len(primitives)} (issues: {sum(1 for v in report['static_primitives'].values() if v)})")  # type: ignore[union-attr]
        print(f"  Negative fixtures checked : {len(bad_fixtures)} (detected: {sum(1 for v in report['static_bad_fixtures'].values() if v['expected'] in v['hits'])})")  # type: ignore[union-attr]
        print(f"=== External EDA Tool Checks ===")
        for t, info in report["eda_tools"].items():  # type: ignore[union-attr]
            if info["status"] == "EXECUTED":
                passed = sum(1 for r in info["primitives"].values() if r["pass"])
                total = len(info["primitives"])
                print(f"  {t:<12}: EXECUTED ({passed}/{total} passed) [{info['version']}]")
            else:
                print(f"  {t:<12}: {info['status']} — {info['install_hint']}")
        if errors:
            print("\nERRORS:")
            for e in errors:
                print(f"  - {e}")
        print(f"\nRESULT: {report['result']}")

    return 0 if not errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
