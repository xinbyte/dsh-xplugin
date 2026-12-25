#!/usr/bin/env python3
"""Unified deterministic diagnostic parser for digital FE static tools.

Supported formats:
  - vcs compile/elaboration/lint log (Error-[...], Warning-[...], Lint-[...], FLEXnet license failures)
  - slang JSON (--diag-json -)
  - verilator SARIF (--diagnostics-sarif) and text lint output
  - verible-verilog-lint text output
  - yosys log (CRITICAL: captures `proc` latch inference + `check -assert` + ERROR + stat)
  - spyglass common violation report lines
  - auto (detects from content; raises UnrecognizedFormatError instead of guessing)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

SEVERITY_ORDER = {"fatal": 0, "error": 1, "warning": 2, "info": 3}

SEVERITY_MAP = {
    "fatal": "fatal",
    "error": "error",
    "err": "error",
    "critical": "error",
    "warning": "warning",
    "warn": "warning",
    "lint": "warning",
    "note": "info",
    "info": "info",
}

VCS_DIAG_HEADER_RE = re.compile(
    r"^\s*(Error|Warning|Lint)-\[([A-Za-z0-9_\-]+)\]\s*(.*)$"
)
VCS_LOC_RE = re.compile(
    r"^\s*([A-Za-z0-9_./\-\\<>]+\.(?:svh?|vh?|pkg)),\s*(\d+)\s*$"
)
VCS_INLINE_LOC_RE = re.compile(
    r"([A-Za-z0-9_./\-\\<>]+\.(?:svh?|vh?|pkg))(?:,|\s+line\s+|:)(\d+)"
)
VCS_LICENSE_RE = re.compile(
    r"(FLEXnet|SNPSLMD|License checkout failed|Cannot find license file|VCS_LICENSE_UNAVAILABLE|No such feature exists)",
    re.IGNORECASE,
)

VERILATOR_TEXT_RE = re.compile(
    r"^%(Error|Warning)(?:-([A-Z0-9_]+))?:\s+(?:([^:\n]+):(\d+)(?::(\d+))?:\s+)?(.*)$"
)
VERIBLE_TEXT_RE = re.compile(
    r"^([^:\n]+):(\d+):(\d+):\s+(.*?)\s+\[Style:\s*[^\]]+\]\s+\[([a-zA-Z0-9_\-]+)\]\s*$"
)
VERIBLE_SIMPLE_RE = re.compile(
    r"^([^:\n]+):(\d+):(\d+):\s+(.*?)\s+\[([a-z0-9][a-z0-9_\-]+)\]\s*$"
)
YOSYS_LATCH_RE = re.compile(
    r"(?<!\bno\s)(?:Warning:\s*|ERROR:\s*)?Latch inferred for signal\s+`?([^'\s`]+)`?(?:\s+from\s+(?:always_comb\s+)?process\s+`?([^'\s`]+)`?)?",
    re.IGNORECASE,
)
YOSYS_ERROR_RE = re.compile(r"^\s*ERROR:\s*(.+)$")
YOSYS_WARN_RE = re.compile(r"^\s*Warning:\s*(.+)$")
YOSYS_CHECK_RE = re.compile(
    r"^\s*Warning:\s*(Wire\s+.+\s+is used but has no driver.*|found\s+\d+\s+problems?.*)",
    re.IGNORECASE,
)
SPYGLASS_PIPE_RE = re.compile(
    r"^\s*\[\s*([^\]]+)\s*\]\s*\|\s*([A-Za-z0-9_]+)\s*\|\s*([A-Za-z]+)\s*\|\s*([^|:\s]+)\s*\|\s*(\d+)\s*\|\s*(.+?)\s*$"
)
SPYGLASS_COL_RE = re.compile(
    r"^\s*([A-Za-z][A-Za-z0-9_\-]{2,})\s+(Fatal|Error|Warning|Info)\s+([^:\s]+):(\d+)\s+(.+?)\s*$",
    re.IGNORECASE,
)
QUOTED_OBJ_RE = re.compile(r"[`']([^`']+)[`']")
NUMBER_RE = re.compile(r"\b\d+\b")

BLOCKING_LOG_PATTERNS = [
    ("license_error", re.compile(r"(FLEXnet|SNPSLMD|license checkout failed|cannot find license file|no valid license|no such feature exists)", re.IGNORECASE)),
    ("syntax_error", re.compile(r"\bsyntax error\b", re.IGNORECASE)),
    ("cannot_open", re.compile(r"(cannot open|no such file or directory|file not found)", re.IGNORECASE)),
    ("missing_top", re.compile(r"(specified top module .* not found|top module .* does not exist)", re.IGNORECASE)),
    ("fatal_error", re.compile(r"(^%Error:|^\s*ERROR:|^\s*Error-\[|\bFATAL\b)", re.IGNORECASE)),
    ("yosys_latch", re.compile(r"(?<!\bno\s)\bLatch inferred for signal", re.IGNORECASE)),
]

DEGRADING_LOG_PATTERNS = [
    ("black_box", re.compile(r"(black[- ]?box|unresolved module|unknown module)", re.IGNORECASE)),
    ("msg_limit", re.compile(r"(error limit reached|message limit|truncated)", re.IGNORECASE)),
    ("missing_incdir", re.compile(r"(cannot find include file|include .* not found)", re.IGNORECASE)),
]


class UnrecognizedFormatError(ValueError):
    """Raised when `auto` cannot confidently detect the diagnostic tool format."""


@dataclass(frozen=True)
class Diagnostic:
    tool: str
    rule: str
    severity: str  # fatal | error | warning | info
    file: str
    line: int
    column: int
    obj: str
    message: str
    message_template: str
    fingerprint: str
    raw: str = ""


@dataclass
class LogScanResult:
    status: str  # OK | DEGRADING | BLOCKING
    blocking: List[Dict[str, object]] = field(default_factory=list)
    degrading: List[Dict[str, object]] = field(default_factory=list)
    exit_code: Optional[int] = None
    license_unavailable: bool = False


def normalize_severity(raw: str) -> str:
    return SEVERITY_MAP.get(raw.strip().lower(), "warning")


def normalize_message_template(message: str) -> str:
    """Replace line numbers/quoted names/numeric literals for stable fingerprinting."""
    tmpl = QUOTED_OBJ_RE.sub("<OBJ>", message)
    tmpl = NUMBER_RE.sub("<N>", tmpl)
    return " ".join(tmpl.split())


def extract_object(message: str) -> str:
    m = QUOTED_OBJ_RE.search(message)
    return m.group(1) if m else ""


def make_fingerprint(tool: str, rule: str, file_path: str, obj: str, message_template: str) -> str:
    """Line-number-independent fingerprint matching VLSIT / R-012 contract."""
    basename = Path(file_path).name if file_path else "<none>"
    payload = "|".join([tool.lower(), rule, basename, obj, message_template])
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def build_diagnostic(
    tool: str,
    rule: str,
    severity: str,
    file_path: str,
    line: int,
    column: int,
    message: str,
    raw: str = "",
    obj: Optional[str] = None,
) -> Diagnostic:
    norm_sev = normalize_severity(severity)
    norm_file = file_path or ""
    norm_obj = obj if obj is not None else extract_object(message)
    tmpl = normalize_message_template(message)
    fp = make_fingerprint(tool, rule, norm_file, norm_obj, tmpl)
    return Diagnostic(
        tool=tool,
        rule=rule,
        severity=norm_sev,
        file=norm_file,
        line=max(0, int(line)),
        column=max(0, int(column)),
        obj=norm_obj,
        message=message.strip(),
        message_template=tmpl,
        fingerprint=fp,
        raw=raw,
    )


def parse_vcs_log(text: str) -> List[Diagnostic]:
    """Parse Synopsys VCS / vlogan compile, elaboration, and lint logs.

    Handles multi-line blocks:
      Warning-[PCWM-W] Port connection width mismatch
      rtl/top.sv, 42
        ...
    and license failures (FLEXnet / SNPSLMD).
    """
    lines = text.splitlines()
    diags: List[Diagnostic] = []
    i = 0
    while i < len(lines):
        raw_line = lines[i]
        m = VCS_DIAG_HEADER_RE.match(raw_line)
        if m:
            sev_raw, rule, msg_head = m.groups()
            file_path = ""
            lineno = 0
            msg_parts = [msg_head.strip()] if msg_head.strip() else []
            block_raw = [raw_line]
            j = i + 1
            while j < len(lines) and j <= i + 6:
                nxt = lines[j]
                if not nxt.strip():
                    break
                if VCS_DIAG_HEADER_RE.match(nxt):
                    break
                m_loc = VCS_LOC_RE.match(nxt)
                if m_loc and not file_path:
                    file_path = m_loc.group(1)
                    lineno = int(m_loc.group(2))
                else:
                    msg_parts.append(nxt.strip())
                block_raw.append(nxt)
                j += 1

            joined_msg = " ".join(msg_parts).strip()
            if not file_path:
                m_in = VCS_INLINE_LOC_RE.search(joined_msg)
                if m_in:
                    file_path = m_in.group(1)
                    lineno = int(m_in.group(2))

            diags.append(
                build_diagnostic(
                    tool="vcs",
                    rule=rule,
                    severity=sev_raw,
                    file_path=file_path,
                    line=lineno,
                    column=0,
                    message=joined_msg or rule,
                    raw="\n".join(block_raw),
                )
            )
            i = j
            continue

        if VCS_LICENSE_RE.search(raw_line):
            diags.append(
                build_diagnostic(
                    tool="vcs",
                    rule="VCS_LICENSE_UNAVAILABLE",
                    severity="fatal",
                    file_path="",
                    line=i + 1,
                    column=0,
                    message=raw_line.strip(),
                    raw=raw_line,
                )
            )
        i += 1
    return diags


def _parse_location_str(loc: str) -> Tuple[str, int, int]:
    """Parse slang-style 'path/to/file.sv:12:5' strings."""
    m = re.match(r"^(.*?):(\d+)(?::(\d+))?$", loc.strip())
    if not m:
        return loc.strip(), 0, 0
    return m.group(1), int(m.group(2)), int(m.group(3) or 0)


def parse_slang_json(text: str) -> List[Diagnostic]:
    stripped = text.strip()
    if not stripped:
        return []

    records: List[dict] = []
    try:
        loaded = json.loads(stripped)
        if isinstance(loaded, list):
            records = [r for r in loaded if isinstance(r, dict)]
        elif isinstance(loaded, dict):
            if isinstance(loaded.get("diagnostics"), list):
                records = [r for r in loaded["diagnostics"] if isinstance(r, dict)]
            else:
                records = [loaded]
    except json.JSONDecodeError:
        for line in stripped.splitlines():
            line = line.strip()
            if not line:
                continue
            item = json.loads(line)
            if isinstance(item, dict):
                records.append(item)

    diags: List[Diagnostic] = []
    for rec in records:
        sev = str(rec.get("severity") or rec.get("level") or "warning")
        rule = str(rec.get("optionName") or rec.get("code") or rec.get("rule") or "slang")
        msg = str(rec.get("message") or "")
        loc = rec.get("location")
        file_path, line, col = "", 0, 0
        if isinstance(loc, str):
            file_path, line, col = _parse_location_str(loc)
        elif isinstance(loc, dict):
            file_path = str(loc.get("file") or loc.get("path") or "")
            line = int(loc.get("line") or 0)
            col = int(loc.get("column") or 0)
        else:
            file_path = str(rec.get("file") or "")
            line = int(rec.get("line") or 0)
            col = int(rec.get("column") or 0)

        diags.append(
            build_diagnostic(
                tool="slang",
                rule=rule,
                severity=sev,
                file_path=file_path,
                line=line,
                column=col,
                message=msg,
                raw=json.dumps(rec, ensure_ascii=False),
            )
        )
    return diags


def parse_verilator_sarif(text: str) -> List[Diagnostic]:
    data = json.loads(text)
    diags: List[Diagnostic] = []
    for run in data.get("runs", []):
        for res in run.get("results", []):
            rule = str(res.get("ruleId") or "verilator")
            sev = str(res.get("level") or "warning")
            msg = str((res.get("message") or {}).get("text") or "")
            file_path, line, col = "", 0, 0
            locs = res.get("locations") or []
            if locs:
                phys = locs[0].get("physicalLocation") or {}
                file_path = str((phys.get("artifactLocation") or {}).get("uri") or "")
                region = phys.get("region") or {}
                line = int(region.get("startLine") or 0)
                col = int(region.get("startColumn") or 0)
            diags.append(
                build_diagnostic(
                    tool="verilator",
                    rule=rule,
                    severity=sev,
                    file_path=file_path,
                    line=line,
                    column=col,
                    message=msg,
                    raw=json.dumps(res, ensure_ascii=False),
                )
            )
    return diags


def parse_verilator_text(text: str) -> List[Diagnostic]:
    diags: List[Diagnostic] = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        m = VERILATOR_TEXT_RE.match(line)
        if not m:
            continue
        sev, rule, fpath, lineno, col, msg = m.groups()
        diags.append(
            build_diagnostic(
                tool="verilator",
                rule=rule or "VERILATOR",
                severity=sev,
                file_path=fpath or "",
                line=int(lineno) if lineno else 0,
                column=int(col) if col else 0,
                message=msg,
                raw=raw_line,
            )
        )
    return diags


def parse_verible_text(text: str) -> List[Diagnostic]:
    diags: List[Diagnostic] = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        m = VERIBLE_TEXT_RE.match(line) or VERIBLE_SIMPLE_RE.match(line)
        if not m:
            continue
        fpath, lineno, col, msg, rule = m.groups()
        diags.append(
            build_diagnostic(
                tool="verible",
                rule=rule,
                severity="warning",
                file_path=fpath,
                line=int(lineno),
                column=int(col),
                message=msg,
                raw=raw_line,
            )
        )
    return diags


def parse_yosys_log(text: str) -> List[Diagnostic]:
    """Parse Yosys log catching `proc` latches, `check -assert` issues, and ERROR lines."""
    diags: List[Diagnostic] = []
    for idx, raw_line in enumerate(text.splitlines(), start=1):
        m_latch = YOSYS_LATCH_RE.search(raw_line)
        if m_latch:
            sig = m_latch.group(1)
            proc_name = m_latch.group(2) or ""
            msg = f"Latch inferred for signal '{sig}'" + (f" in process '{proc_name}'" if proc_name else "")
            diags.append(
                build_diagnostic(
                    tool="yosys",
                    rule="PROC_LATCH",
                    severity="error",
                    file_path="",
                    line=idx,
                    column=0,
                    message=msg,
                    raw=raw_line,
                    obj=sig,
                )
            )
            continue

        m_err = YOSYS_ERROR_RE.match(raw_line)
        if m_err:
            err_msg = m_err.group(1)
            rule = "CHECK_ASSERT" if "check" in err_msg.lower() or "problem" in err_msg.lower() else "YOSYS_ERROR"
            diags.append(
                build_diagnostic(
                    tool="yosys",
                    rule=rule,
                    severity="error",
                    file_path="",
                    line=idx,
                    column=0,
                    message=err_msg,
                    raw=raw_line,
                )
            )
            continue

        m_chk = YOSYS_CHECK_RE.match(raw_line)
        if m_chk:
            diags.append(
                build_diagnostic(
                    tool="yosys",
                    rule="CHECK_WARN",
                    severity="warning",
                    file_path="",
                    line=idx,
                    column=0,
                    message=m_chk.group(1),
                    raw=raw_line,
                )
            )
            continue

        m_warn = YOSYS_WARN_RE.match(raw_line)
        if m_warn:
            diags.append(
                build_diagnostic(
                    tool="yosys",
                    rule="YOSYS_WARN",
                    severity="warning",
                    file_path="",
                    line=idx,
                    column=0,
                    message=m_warn.group(1),
                    raw=raw_line,
                )
            )
    return diags


def parse_yosys_stat(text: str) -> Dict[str, int]:
    """Extract cell/FF/latch/wire statistics from `yosys stat` output."""
    stats: Dict[str, int] = {}
    patterns = {
        "wires": re.compile(r"Number of wires:\s+(\d+)"),
        "wire_bits": re.compile(r"Number of wire bits:\s+(\d+)"),
        "cells": re.compile(r"Number of cells:\s+(\d+)"),
        "memories": re.compile(r"Number of memories:\s+(\d+)"),
        "processes": re.compile(r"Number of processes:\s+(\d+)"),
    }
    for key, pat in patterns.items():
        matches = pat.findall(text)
        if matches:
            stats[key] = int(matches[-1])

    ff_count = 0
    latch_count = 0
    for line in text.splitlines():
        m = re.match(r"^\s+(\$\S+)\s+(\d+)\s*$", line)
        if not m:
            continue
        cell_type, count = m.group(1), int(m.group(2))
        if "dff" in cell_type.lower():
            ff_count += count
        if "dlatch" in cell_type.lower():
            latch_count += count
    stats["ff_cells"] = ff_count
    stats["latch_cells"] = latch_count
    return stats


def parse_spyglass_text(text: str) -> List[Diagnostic]:
    diags: List[Diagnostic] = []
    for raw_line in text.splitlines():
        m_pipe = SPYGLASS_PIPE_RE.match(raw_line)
        if m_pipe:
            _, rule, sev, fpath, lineno, msg = m_pipe.groups()
            diags.append(
                build_diagnostic(
                    tool="spyglass",
                    rule=rule,
                    severity=sev,
                    file_path=fpath,
                    line=int(lineno),
                    column=0,
                    message=msg,
                    raw=raw_line,
                )
            )
            continue

        m_col = SPYGLASS_COL_RE.match(raw_line)
        if m_col:
            rule, sev, fpath, lineno, msg = m_col.groups()
            diags.append(
                build_diagnostic(
                    tool="spyglass",
                    rule=rule,
                    severity=sev,
                    file_path=fpath,
                    line=int(lineno),
                    column=0,
                    message=msg,
                    raw=raw_line,
                )
            )
    return diags


def detect_tool(text: str) -> str:
    stripped = text.strip()
    if not stripped:
        raise UnrecognizedFormatError("Empty diagnostic input.")
    if stripped.startswith("{") or stripped.startswith("["):
        try:
            obj = json.loads(stripped)
            if isinstance(obj, dict) and "runs" in obj and ("$schema" in obj or "version" in obj):
                return "verilator-sarif"
            if isinstance(obj, list) and (not obj or "severity" in obj[0] or "optionName" in obj[0] or "location" in obj[0]):
                return "slang"
            if isinstance(obj, dict) and ("diagnostics" in obj or "optionName" in obj):
                return "slang"
        except json.JSONDecodeError:
            first_line = stripped.splitlines()[0]
            try:
                first_obj = json.loads(first_line)
                if isinstance(first_obj, dict) and ("severity" in first_obj or "optionName" in first_obj):
                    return "slang"
            except json.JSONDecodeError:
                pass
    if (
        "Chronologic VCS" in stripped
        or "Synopsys" in stripped and "vlogan" in stripped
        or any(VCS_DIAG_HEADER_RE.match(ln) for ln in stripped.splitlines())
        or VCS_LICENSE_RE.search(stripped)
    ):
        return "vcs"
    if any(VERILATOR_TEXT_RE.match(ln.strip()) for ln in stripped.splitlines()):
        return "verilator"
    if "Yosys" in stripped or "Latch inferred for signal" in stripped or "Number of cells:" in stripped:
        return "yosys"
    if any(VERIBLE_TEXT_RE.match(ln.strip()) or VERIBLE_SIMPLE_RE.match(ln.strip()) for ln in stripped.splitlines()):
        return "verible"
    if any(SPYGLASS_PIPE_RE.match(ln) or SPYGLASS_COL_RE.match(ln) for ln in stripped.splitlines()):
        return "spyglass"
    raise UnrecognizedFormatError("Unable to detect diagnostic format; specify --tool explicitly.")


def parse_diagnostics(text: str, tool: str = "auto") -> Tuple[str, List[Diagnostic]]:
    selected = detect_tool(text) if tool == "auto" else tool.lower()
    parsers = {
        "vcs": parse_vcs_log,
        "slang": parse_slang_json,
        "verilator-sarif": parse_verilator_sarif,
        "verilator": parse_verilator_text,
        "verible": parse_verible_text,
        "yosys": parse_yosys_log,
        "spyglass": parse_spyglass_text,
    }
    if selected not in parsers:
        raise ValueError(f"Unsupported tool format '{selected}'. Supported: {sorted(parsers)}")
    diags = parsers[selected](text)
    diags.sort(key=lambda d: (SEVERITY_ORDER.get(d.severity, 9), d.rule, d.file, d.line))
    return selected, diags


def scan_log(text: str, exit_code: Optional[int] = None) -> LogScanResult:
    blocking: List[Dict[str, object]] = []
    degrading: List[Dict[str, object]] = []
    license_unavailable = False
    for lineno, line in enumerate(text.splitlines(), start=1):
        for kind, pat in BLOCKING_LOG_PATTERNS:
            if pat.search(line):
                blocking.append({"line": lineno, "kind": kind, "text": line.strip()})
                if kind == "license_error":
                    license_unavailable = True
                break
        for kind, pat in DEGRADING_LOG_PATTERNS:
            if pat.search(line):
                degrading.append({"line": lineno, "kind": kind, "text": line.strip()})
                break

    if exit_code not in (None, 0) and not blocking:
        blocking.append({"line": 0, "kind": "nonzero_exit", "text": f"Tool exited with code {exit_code}"})

    status = "BLOCKING" if blocking else ("DEGRADING" if degrading else "OK")
    return LogScanResult(
        status=status,
        blocking=blocking,
        degrading=degrading,
        exit_code=exit_code,
        license_unavailable=license_unavailable,
    )


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Parse FE lint/synth diagnostics into normalized JSON.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_parse = sub.add_parser("parse", help="Parse a diagnostic report/log.")
    p_parse.add_argument("input", help="Path to diagnostic file or '-' for stdin.")
    p_parse.add_argument("--tool", default="auto", help="auto|vcs|slang|verilator|verilator-sarif|verible|yosys|spyglass")
    p_parse.add_argument("--out", default=None, help="Optional output JSON path.")

    p_scan = sub.add_parser("scan-log", help="Scan a run log for BLOCKING/DEGRADING lines.")
    p_scan.add_argument("input", help="Path to run log.")
    p_scan.add_argument("--exit-code", type=int, default=None, help="Observed tool exit code.")

    args = parser.parse_args(argv)
    if args.cmd == "parse":
        import sys
        raw = sys.stdin.read() if args.input == "-" else Path(args.input).read_text(encoding="utf-8", errors="replace")
        detected, diags = parse_diagnostics(raw, tool=args.tool)
        payload = {
            "tool_detected": detected,
            "count": len(diags),
            "diagnostics": [asdict(d) for d in diags],
        }
        out_text = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
        if args.out:
            Path(args.out).write_text(out_text, encoding="utf-8")
        else:
            print(out_text, end="")
        return 0

    log_text = Path(args.input).read_text(encoding="utf-8", errors="replace")
    res = scan_log(log_text, exit_code=args.exit_code)
    print(json.dumps(asdict(res), indent=2, ensure_ascii=False))
    return 4 if res.status == "BLOCKING" else 0


if __name__ == "__main__":
    raise SystemExit(main())
