#!/usr/bin/env python3
"""Run a lightweight directed SV unit smoke TB (VCS+FSDB first, OSS fallback).

Strictly enforces 3-layer simulation log verification:
  1. Log is non-empty.
  2. Zero [FAIL], Error-, or Fatal lines (ignoring VCS host kernel/OS banners).
  3. Explicit `[FINISH] PASS` marker is present.

Always prints a copy-pasteable Verdi waveform command on both PASS and FAIL.
Zero third-party dependencies (Python 3.10+ stdlib only).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple


def _resolve_repo_root() -> Path:
    env_root = os.environ.get("IC_SKILLS_ROOT")
    if env_root:
        candidate = Path(env_root).expanduser().resolve()
        if (candidate / "engine").is_dir():
            return candidate
    candidate = Path(__file__).resolve().parents[3]
    if (candidate / "engine").is_dir():
        return candidate
    raise SystemExit(
        "ERROR: Cannot locate ic-skills 'engine/' package. "
        "Run from the ic-skills package/repo or set IC_SKILLS_ROOT=/path/to/ic-skills."
    )


ROOT = _resolve_repo_root()
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from engine import diag_parser, env_probe  # noqa: E402

FAIL_LINE_RE = re.compile(r"(\[FAIL\]|\[FINISH\]\s+FAIL|\bError-\[|\bFatal\b|\$fatal|\$error)", re.IGNORECASE)
ENV_BANNER_RE = re.compile(r"Warning-\[(LINX_KRNL|LNX_OS_VERUN)\]", re.IGNORECASE)
PASS_MARKER_RE = re.compile(r"\[FINISH\]\s+PASS")


def verify_sim_log(log_text: str) -> Dict[str, object]:
    """Perform strict 3-layer simulation log verification."""
    errors: List[str] = []
    if not log_text or not log_text.strip():
        return {"result": "FAIL", "errors": ["Layer 1 FAIL: simulation log is empty."], "fail_lines": [], "has_pass_marker": False}

    fail_lines: List[str] = []
    for lineno, line in enumerate(log_text.splitlines(), start=1):
        if ENV_BANNER_RE.search(line):
            continue
        if FAIL_LINE_RE.search(line):
            fail_lines.append(f"L{lineno}: {line.strip()}")

    if fail_lines:
        errors.append(f"Layer 2 FAIL: {len(fail_lines)} error/fail line(s) detected.")

    has_pass = bool(PASS_MARKER_RE.search(log_text))
    if not has_pass:
        errors.append("Layer 3 FAIL: missing explicit '[FINISH] PASS' marker.")

    return {
        "result": "PASS" if not errors else "FAIL",
        "errors": errors,
        "fail_lines": fail_lines[:20],
        "has_pass_marker": has_pass,
    }


def expand_filelist_paths(filelist: Path) -> List[Path]:
    """Expand .f entries relative to CWD or filelist parent."""
    paths: List[Path] = []
    for raw in filelist.read_text(encoding="utf-8").splitlines():
        line = raw.split("//", 1)[0].split("#", 1)[0].strip()
        if not line or line.startswith(("-", "+")):
            continue
        p = Path(line)
        if p.is_file():
            paths.append(p.resolve())
        elif (filelist.parent / line).is_file():
            paths.append((filelist.parent / line).resolve())
        elif (ROOT / line).is_file():
            paths.append((ROOT / line).resolve())
        else:
            paths.append(p)
    return paths


def verdi_debug_command(fsdb_name: str = "wave.fsdb", dbdir: str = "simv.daidir") -> str:
    return (
        f"verdi -dbdir {dbdir} -ssf {fsdb_name} "
        "# headless: DISPLAY=<X11_DISPLAY> XAUTHORITY=<USER_HOME>/.Xauthority verdi ... or xvfb-run -a"
    )


def run_vcs_smoke(
    rtl_files: List[Path],
    tb_file: Path,
    tb_top: str,
    workdir: Path,
    fsdb_name: str = "wave.fsdb",
) -> Tuple[int, str, str, bool, bool]:
    compile_log = workdir / "compile.log"
    sim_log = workdir / "sim.log"
    compile_cmd = [
        "vcs",
        "-full64",
        "-sverilog",
        "-kdb",
        "-debug_access+all",
        "-timescale=1ns/1ps",
        "+define+DUMP_FSDB",
        f"+define+FSDB_FILE=\"{fsdb_name}\"",
        "-top",
        tb_top,
        "-l",
        str(compile_log),
        *[str(f) for f in rtl_files],
        str(tb_file.resolve()),
    ]
    c_proc = subprocess.run(compile_cmd, cwd=workdir, capture_output=True, text=True, check=False)
    c_text = (compile_log.read_text(encoding="utf-8", errors="replace") if compile_log.is_file() else "") + "\n" + c_proc.stdout + "\n" + c_proc.stderr
    scan = diag_parser.scan_log(c_text, exit_code=c_proc.returncode)
    if scan.license_unavailable:
        return c_proc.returncode, c_text, "", False, True
    if c_proc.returncode != 0 or not (workdir / "simv").is_file():
        return c_proc.returncode or 1, c_text, "", False, False

    s_proc = subprocess.run(["./simv", "-l", str(sim_log)], cwd=workdir, capture_output=True, text=True, check=False)
    s_text = (sim_log.read_text(encoding="utf-8", errors="replace") if sim_log.is_file() else "") + "\n" + s_proc.stdout + "\n" + s_proc.stderr
    fsdb_exists = (workdir / fsdb_name).is_file() and (workdir / fsdb_name).stat().st_size > 0
    return s_proc.returncode, c_text, s_text, fsdb_exists, False


def run_iverilog_smoke(
    rtl_files: List[Path],
    tb_file: Path,
    tb_top: str,
    workdir: Path,
) -> Tuple[int, str, str]:
    out_vvp = workdir / "smoke.vvp"
    c_cmd = ["iverilog", "-g2012", "-s", tb_top, "-o", str(out_vvp), *[str(f) for f in rtl_files], str(tb_file.resolve())]
    c_proc = subprocess.run(c_cmd, cwd=workdir, capture_output=True, text=True, check=False)
    c_text = (c_proc.stdout + "\n" + c_proc.stderr).strip()
    if c_proc.returncode != 0:
        return c_proc.returncode, c_text, ""
    s_proc = subprocess.run(["vvp", str(out_vvp)], cwd=workdir, capture_output=True, text=True, check=False)
    s_text = (s_proc.stdout + "\n" + s_proc.stderr).strip()
    return s_proc.returncode, c_text, s_text


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Run directed SV unit smoke TB (VCS+FSDB first, OSS fallback).")
    parser.add_argument("--filelist", default=None, help="Optional RTL .f filelist.")
    parser.add_argument("--rtl", nargs="*", default=[], help="Additional RTL files.")
    parser.add_argument("--tb", required=True, help="Directed smoke testbench .sv file.")
    parser.add_argument("--top", required=True, help="Testbench top module name.")
    parser.add_argument("--workdir", default=None, help="Optional working dir (temp dir if omitted).")
    parser.add_argument("--fsdb", default="wave.fsdb", help="FSDB output filename (default: wave.fsdb).")
    parser.add_argument("--json", action="store_true", help="Emit JSON summary.")
    args = parser.parse_args(argv)

    rtl_files: List[Path] = []
    if args.filelist:
        rtl_files.extend(expand_filelist_paths(Path(args.filelist)))
    rtl_files.extend(Path(x).resolve() for x in args.rtl)
    tb_file = Path(args.tb).resolve()

    vcs_st = env_probe.probe_tool("vcs")
    verilator_st = env_probe.probe_tool("verilator")
    iverilog_st = env_probe.probe_tool("iverilog")
    verdi_cmd = verdi_debug_command(args.fsdb)

    temp_ctx = None
    if args.workdir:
        workdir = Path(args.workdir).resolve()
        workdir.mkdir(parents=True, exist_ok=True)
    else:
        temp_ctx = tempfile.TemporaryDirectory(prefix="smoke_tb_")
        workdir = Path(temp_ctx.name)

    try:
        active_tool = "NONE"
        fallback_note = ""
        fsdb_generated = False
        rc = 3
        sim_log = ""

        if vcs_st.status == "AVAILABLE":
            rc, c_log, sim_log, fsdb_generated, lic_blocked = run_vcs_smoke(rtl_files, tb_file, args.top, workdir, args.fsdb)
            if not lic_blocked:
                active_tool = "vcs"
                if rc != 0 and not sim_log:
                    sim_log = c_log
            else:
                fallback_note = "VCS_LICENSE_UNAVAILABLE"

        if active_tool == "NONE" and iverilog_st.status == "AVAILABLE":
            active_tool = "iverilog"
            rc, c_log, sim_log = run_iverilog_smoke(rtl_files, tb_file, args.top, workdir)
            if rc != 0 and not sim_log:
                sim_log = c_log
        elif active_tool == "NONE" and verilator_st.status == "AVAILABLE":
            active_tool = "verilator_missing_iverilog"
            fallback_note = (fallback_note + "; " if fallback_note else "") + "Use verilator --binary manually for SystemVerilog simulation"

        if active_tool in ("NONE", "verilator_missing_iverilog"):
            payload = {
                "result": "MISSING_TOOL",
                "tool": active_tool,
                "fallback_note": fallback_note or "No simulator (vcs / iverilog) available on PATH.",
                "verdi_cmd": verdi_cmd,
            }
            if args.json:
                print(json.dumps(payload, indent=2, ensure_ascii=False))
            else:
                print(f"STATUS: MISSING_TOOL ({payload['fallback_note']})")
                print(f"VERDI_CMD={verdi_cmd}")
            return 3

        check = verify_sim_log(sim_log)
        overall_pass = (rc == 0) and (check["result"] == "PASS")
        payload = {
            "result": "PASS" if overall_pass else "FAIL",
            "tool": active_tool,
            "fallback_note": fallback_note,
            "sim_exit_code": rc,
            "fsdb_generated": fsdb_generated,
            "log_verification": check,
            "verdi_cmd": verdi_cmd,
        }
        if args.json:
            print(json.dumps(payload, indent=2, ensure_ascii=False))
        else:
            print(f"TOOL={active_tool} EXIT={rc} FSDB_GENERATED={fsdb_generated}")
            print(f"LOG_CHECK={check['result']} has_pass_marker={check['has_pass_marker']}")
            for e in check["errors"]:  # type: ignore[union-attr]
                print(f"  - {e}")
            for fl in check["fail_lines"]:  # type: ignore[union-attr]
                print(f"  ! {fl}")
            print(f"VERDI_CMD={verdi_cmd}")
            print(f"RESULT: {payload['result']}")
        return 0 if overall_pass else 1
    finally:
        if temp_ctx is not None:
            temp_ctx.cleanup()


if __name__ == "__main__":
    raise SystemExit(main())
