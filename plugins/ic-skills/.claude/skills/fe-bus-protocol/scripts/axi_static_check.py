#!/usr/bin/env python3
"""Static AXI4 / AXI4-Lite / AXI4-Stream protocol risk scanner (stdlib only).

Checks:
  1. AXI-VALID-DEPENDS-READY (ERROR): `*_valid` combinational assignment referencing `ready`.
  2. AXI-VALID-UNRESET (ERROR): registered `*_valid_q` without clear (`<= 1'b0` / `'0`) in reset branch.
  3. AXI-4KB-BOUNDARY-NOTE (WARN): AXI4 burst module (has `awlen`/`arlen`) lacking 4KB/12-bit boundary hint.
  4. AXI-WLAST-MISSING (WARN): AXI4 write channel (`awlen` + `wvalid`) lacking `wlast` reference.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Dict, List, Optional, Sequence

COMMENT_RE = re.compile(r"//.*?$|/\*.*?\*/", re.DOTALL | re.MULTILINE)
ASSIGN_VALID_READY_RE = re.compile(
    r"\bassign\s+([a-zA-Z0-9_]*valid[a-zA-Z0-9_]*)\s*=\s*([^;]*\b[a-zA-Z0-9_]*ready[a-zA-Z0-9_]*[^;]*);"
)
ALWAYS_FF_RE = re.compile(
    r"\balways_ff\s*@\s*\([^)]*\)\s*begin(.*?)\bend\b",
    re.DOTALL,
)
VALID_RST_ASSIGN_RE = re.compile(
    r"\b([a-zA-Z0-9_]*valid[a-zA-Z0-9_]*)\s*<=\s*(?:1'b0|'0|0)\s*;"
)
VALID_NONRST_ASSIGN_RE = re.compile(
    r"\b([a-zA-Z0-9_]*valid[a-zA-Z0-9_]*)\s*<="
)


def strip_comments(text: str) -> str:
    return COMMENT_RE.sub("", text)


def extract_always_ff_blocks(code: str) -> List[str]:
    """Extract balanced begin..end bodies for every always_ff block."""
    blocks: List[str] = []
    for m in re.finditer(r"\balways_ff\s*@\s*\([^)]*\)\s*begin\b", code):
        depth = 1
        pos = m.end()
        end_pos = len(code)
        for tok in re.finditer(r"\b(begin|end)\b", code[pos:]):
            if tok.group(1) == "begin":
                depth += 1
            else:
                depth -= 1
                if depth == 0:
                    end_pos = pos + tok.start()
                    break
        blocks.append(code[pos:end_pos])
    return blocks


def scan_axi_text(text: str, filename: str = "<input>") -> List[Dict[str, object]]:
    code = strip_comments(text)
    findings: List[Dict[str, object]] = []

    # 1. Valid depends combinationally on ready
    for m in ASSIGN_VALID_READY_RE.finditer(code):
        lineno = code[: m.start()].count("\n") + 1
        findings.append(
            {
                "rule": "AXI-VALID-DEPENDS-READY",
                "severity": "error",
                "file": filename,
                "line": lineno,
                "signal": m.group(1),
                "message": f"'{m.group(1)}' depends combinationally on ready expression: {m.group(2).strip()}",
            }
        )

    # 2. Registered *_valid signals lacking reset clear
    reset_cleared = set()
    updated_valid = set()
    for body in extract_always_ff_blocks(code):
        if re.search(r"\bif\s*\(\s*!?\s*[a-zA-Z0-9_]*rst", body, re.IGNORECASE):
            m_else = re.split(r"\belse\b", body, maxsplit=1)
            rst_part = m_else[0]
            active_part = m_else[1] if len(m_else) > 1 else ""
            reset_cleared.update(VALID_RST_ASSIGN_RE.findall(rst_part))
            updated_valid.update(VALID_NONRST_ASSIGN_RE.findall(active_part))
        else:
            updated_valid.update(VALID_NONRST_ASSIGN_RE.findall(body))

    for sig in sorted(updated_valid - reset_cleared):
        m_pos = re.search(rf"\b{re.escape(sig)}\s*<=", code)
        lineno = code[: m_pos.start()].count("\n") + 1 if m_pos else 0
        findings.append(
            {
                "rule": "AXI-VALID-UNRESET",
                "severity": "error",
                "file": filename,
                "line": lineno,
                "signal": sig,
                "message": f"Registered valid signal '{sig}' is not explicitly cleared to 0 in reset branch.",
            }
        )

    # 3. AXI4 burst checks (4KB boundary & wlast)
    lower = code.lower()
    has_burst_len = "awlen" in lower or "arlen" in lower
    if has_burst_len:
        if not re.search(r"(4096|12'h|\[11:0\]|4kb)", lower):
            findings.append(
                {
                    "rule": "AXI-4KB-BOUNDARY-NOTE",
                    "severity": "warning",
                    "file": filename,
                    "line": 1,
                    "signal": "awlen/arlen",
                    "message": "AXI4 burst length detected without obvious 4KB (12-bit) boundary check.",
                }
            )
    if "awlen" in lower and "wvalid" in lower and "wlast" not in lower:
        findings.append(
            {
                "rule": "AXI-WLAST-MISSING",
                "severity": "warning",
                "file": filename,
                "line": 1,
                "signal": "wlast",
                "message": "AXI4 write burst (awlen + wvalid) present without referencing wlast.",
            }
        )

    return findings


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Static AXI4/Lite/Stream risk checker.")
    parser.add_argument("files", nargs="+", help="SystemVerilog source files.")
    parser.add_argument("--json", action="store_true", help="Emit JSON output.")
    args = parser.parse_args(argv)

    all_findings: List[Dict[str, object]] = []
    for f in args.files:
        p = Path(f)
        all_findings.extend(scan_axi_text(p.read_text(encoding="utf-8", errors="replace"), filename=p.as_posix()))

    has_error = any(item["severity"] == "error" for item in all_findings)
    if args.json:
        print(json.dumps({"result": "FAIL" if has_error else "PASS", "findings": all_findings}, indent=2))
    else:
        for item in all_findings:
            print(f"[{item['severity'].upper()}] {item['rule']} {item['file']}:{item['line']} — {item['message']}")
        print(f"RESULT: {'FAIL' if has_error else 'PASS'} ({len(all_findings)} finding(s))")
    return 1 if has_error else 0


if __name__ == "__main__":
    raise SystemExit(main())
