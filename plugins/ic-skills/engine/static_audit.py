#!/usr/bin/env python3
"""Unified digital IC front-end static code audit engine (pure stdlib).

Aggregates:
  - axi_static_check (valid->ready, unreset valid, 4KB boundary, wlast)
  - Inferred latch (always_comb if without else/default) & incomplete case
  - Signed/unsigned mixed comparison & naive width truncation
  - Unguarded $clog2(N)-1 range
  - Combinational clock gating & 2-FF synchronizer combinational input
  - Mixed async reset polarity within a module (AP-10)
  - Unsynthesizable constructs in RTL (`initial`, `#delay`, `===`/`!==`)
  - Forbidden synthesis pragmas (`full_case` / `parallel_case`)
  - Combinational cycles via engine.design_graph
  - Optional pre-parsed diagnostics JSON from VCS / Verilator / Yosys

Supports `--git-diff [--base <ref>]` incremental mode to report ONLY findings
touching lines modified in the current diff (no legacy noise).
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from engine import design_graph  # noqa: E402

SEVERITY_RANK = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2, "INFO": 3}
SV_EXTS = {".sv", ".v", ".svh"}

_AXI_SPEC = importlib.util.spec_from_file_location(
    "axi_static_check",
    ROOT / "skills" / "fe-bus-protocol" / "scripts" / "axi_static_check.py",
)
assert _AXI_SPEC and _AXI_SPEC.loader
_axi_mod = importlib.util.module_from_spec(_AXI_SPEC)
_AXI_SPEC.loader.exec_module(_axi_mod)


def _line_of(text: str, pos: int) -> int:
    return text[:pos].count("\n") + 1


def _strip_comments_preserve_lines(text: str) -> str:
    """Replace comments with spaces/newlines so line numbers stay exact."""
    def repl(m: re.Match[str]) -> str:
        s = m.group(0)
        return "\n" * s.count("\n") if s.startswith("/*") else ""

    return re.sub(r"//.*?$|/\*.*?\*/", repl, text, flags=re.DOTALL | re.MULTILINE)


def _add(
    out: List[Dict[str, object]],
    severity: str,
    rule: str,
    file_path: str,
    line: int,
    message: str,
    source: str = "static_audit",
) -> None:
    out.append(
        {
            "severity": severity,
            "rule": rule,
            "file": file_path,
            "line": max(1, int(line)),
            "message": message.strip(),
            "source": source,
        }
    )


def audit_sv_file(path: Path, display_path: Optional[str] = None) -> List[Dict[str, object]]:
    rel = display_path or path.as_posix()
    raw = path.read_text(encoding="utf-8", errors="replace")
    code = _strip_comments_preserve_lines(raw)
    findings: List[Dict[str, object]] = []
    is_tb = "/tb/" in rel or path.name.startswith("tb_")

    # 1. Reuse axi_static_check rules
    for f in _axi_mod.scan_axi_text(raw, filename=rel):
        rule = str(f["rule"])
        if rule == "AXI-VALID-DEPENDS-READY":
            sev = "CRITICAL"
        elif rule == "AXI-VALID-UNRESET":
            sev = "HIGH"
        else:
            sev = "MEDIUM"
        _add(findings, sev, rule, rel, int(f["line"]), str(f["message"]), source="axi_static_check")

    # 2. AP-01: case without default
    for m in re.finditer(r"\bcase\s*\([^)]+\)(.*?)\bendcase\b", code, re.DOTALL):
        if "default" not in m.group(1):
            _add(
                findings,
                "CRITICAL",
                "AP-01-CASE-NO-DEFAULT",
                rel,
                _line_of(code, m.start()),
                "case statement missing explicit default branch (risk of inferred latch or X state).",
            )

    # 3. AP-01: always_comb if without else and no prior default assignment
    for m in re.finditer(r"\balways_comb\s+begin\b", code):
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
        body = code[pos:end_pos]
        first_if = re.search(r"\bif\s*\(", body)
        if first_if and "else" not in body:
            prefix = body[: first_if.start()]
            if "=" not in prefix:
                _add(
                    findings,
                    "CRITICAL",
                    "AP-01-LATCH-IF",
                    rel,
                    _line_of(code, m.start()),
                    "always_comb contains 'if' without 'else' or top-level default assignment (inferred latch risk).",
                )

    # 4. AP-02: mixed signed and unsigned comparison
    signed_vars = set(re.findall(r"\bsigned\s*(?:\[[^\]]+\])?\s*([a-zA-Z_][a-zA-Z0-9_]*)", code))
    unsigned_vars = set(
        re.findall(r"\blogic\s+(?!signed\b)(?:\[[^\]]+\])?\s*([a-zA-Z_][a-zA-Z0-9_]*)", code)
    )
    if signed_vars and unsigned_vars:
        for cm in re.finditer(r"\b([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:<|<=|>|>=)\s*([a-zA-Z_][a-zA-Z0-9_]*)\b", code):
            lhs, rhs = cm.group(1), cm.group(2)
            if (lhs in signed_vars and rhs in unsigned_vars) or (rhs in signed_vars and lhs in unsigned_vars):
                _add(
                    findings,
                    "MEDIUM",
                    "AP-02-SIGNED-MIX",
                    rel,
                    _line_of(code, cm.start()),
                    f"Signed/unsigned mixed comparison between '{lhs}' and '{rhs}'.",
                )

    # 5. AP-03: naive N-bit output assigned sum of wider inputs
    widths: Dict[str, int] = {}
    for wm in re.finditer(r"\blogic\s+(?:signed\s*)?\[(\d+):(\d+)\]\s*([a-zA-Z_][a-zA-Z0-9_]*)", code):
        widths[wm.group(3)] = abs(int(wm.group(1)) - int(wm.group(2))) + 1
    for am in re.finditer(
        r"\bassign\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\+\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*;",
        code,
    ):
        out_w = widths.get(am.group(1))
        in_w = max(widths.get(am.group(2), 0), widths.get(am.group(3), 0))
        if out_w is not None and in_w > out_w:
            _add(
                findings,
                "MEDIUM",
                "AP-03-WIDTH-TRUNC",
                rel,
                _line_of(code, am.start()),
                f"Assignment to '{am.group(1)}' ({out_w}b) may truncate sum of {in_w}b operands.",
            )

    # 6. AP-04: unguarded $clog2(N)-1
    for m in re.finditer(r"\[\s*\$clog2\([^)]+\)\s*-\s*1\s*:\s*0\s*\]", code):
        _add(
            findings,
            "HIGH",
            "AP-04-UNGUARDED-CLOG2",
            rel,
            _line_of(code, m.start()),
            "Unguarded [$clog2(N)-1:0] range; protect with (N <= 1) ? 1 : $clog2(N).",
        )

    # 7. AP-07: combinational logic feeding 2-FF synchronizer d_i
    for m in re.finditer(r"\.d_i\s*\([^)]*[&|^~][^)]*\)", code):
        _add(
            findings,
            "HIGH",
            "AP-07-2FF-COMB-IN",
            rel,
            _line_of(code, m.start()),
            "Combinational expression directly feeds synchronizer d_i (glitch/metastability risk).",
        )

    # 8. AP-09: combinational clock gating (skip prim_icg behavioral model)
    if path.name != "prim_icg.sv":
        for m in re.finditer(r"\bassign\s+[a-zA-Z0-9_]*clk[a-zA-Z0-9_]*\s*=\s*[^;]*[&|][^;]*;", code):
            _add(
                findings,
                "CRITICAL",
                "AP-09-COMB-CLK-GATE",
                rel,
                _line_of(code, m.start()),
                "Combinational clock gating detected; instantiate primitives/prim_icg.sv instead.",
            )

    # 9. AP-10: mixed async reset polarities inside one module
    has_pos_rst = bool(re.search(r"posedge\s+[a-zA-Z0-9_]*rst", code, re.IGNORECASE))
    has_neg_rst = bool(re.search(r"negedge\s+[a-zA-Z0-9_]*rst", code, re.IGNORECASE))
    if has_pos_rst and has_neg_rst:
        _add(
            findings,
            "HIGH",
            "AP-10-ASYNC-RST-MIX",
            rel,
            1,
            "Mixed posedge and negedge reset sensitivities found in the same file.",
        )

    # 10. AP-05: unsynthesizable constructs (skip testbenches!)
    if not is_tb:
        for m in re.finditer(r"\binitial\b", code):
            _add(
                findings,
                "HIGH",
                "AP-05-UNSYNTH-INITIAL",
                rel,
                _line_of(code, m.start()),
                "Unsynthesizable 'initial' block inside RTL module.",
            )
        for m in re.finditer(r"(?<![a-zA-Z0-9_])#\d+", code):
            _add(
                findings,
                "HIGH",
                "AP-05-UNSYNTH-DELAY",
                rel,
                _line_of(code, m.start()),
                "Unsynthesizable '#delay' found in RTL module.",
            )
        for m in re.finditer(r"(===|!==)", code):
            _add(
                findings,
                "HIGH",
                "AP-05-CASE-EQ",
                rel,
                _line_of(code, m.start()),
                "Unsynthesizable 4-state equality ('===' / '!==') found in RTL module.",
            )

    # 11. AP-13: forbidden synopsys full_case / parallel_case pragmas (scan RAW text)
    for m in re.finditer(r"synopsys\s+(?:full_case|parallel_case)", raw, re.IGNORECASE):
        _add(
            findings,
            "MEDIUM",
            "AP-13-SYNOPSYS-PRAGMA",
            rel,
            _line_of(raw, m.start()),
            "Forbidden synthesis pragma (full_case/parallel_case) risks pre/post-synth mismatch.",
        )

    # 12. Combinational cycles via design_graph
    dg = design_graph.analyze_sources([path])
    for mod, cycles in dg["combinational_cycles"].items():  # type: ignore[union-attr]
        _add(
            findings,
            "CRITICAL",
            "COMB-CYCLE",
            rel,
            1,
            f"Combinational cycle in module '{mod}': {cycles}",
        )

    return findings


def parse_git_diff_lines(diff_text: str) -> Dict[str, Set[int]]:
    """Parse unified git diff (-U0) into {posix_path: {added/changed line numbers}}."""
    changed: Dict[str, Set[int]] = {}
    current_file: Optional[str] = None
    hunk_re = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@")
    for line in diff_text.splitlines():
        if line.startswith("+++ b/"):
            current_file = line[6:].strip()
            changed.setdefault(current_file, set())
        elif line.startswith("+++ /dev/null"):
            current_file = None
        elif current_file:
            m = hunk_re.match(line)
            if m:
                start = int(m.group(1))
                count = int(m.group(2)) if m.group(2) is not None else 1
                if count > 0:
                    changed[current_file].update(range(start, start + count))
    return changed


def collect_git_diff_map(repo_root: Path, base: str = "HEAD") -> Dict[str, Set[int]]:
    proc = subprocess.run(
        ["git", "diff", "-U0", base, "--", "*.sv", "*.v", "*.svh"],
        cwd=repo_root,
        capture_output=True,
        text=True,
        check=False,
    )
    return parse_git_diff_lines(proc.stdout)


def ingest_external_diags(diags_json_path: Path) -> List[Dict[str, object]]:
    payload = json.loads(diags_json_path.read_text(encoding="utf-8"))
    items = payload.get("diagnostics", payload)
    sev_map = {"fatal": "CRITICAL", "error": "HIGH", "warning": "MEDIUM", "info": "INFO"}
    out: List[Dict[str, object]] = []
    for d in items:
        out.append(
            {
                "severity": sev_map.get(str(d.get("severity", "warning")).lower(), "MEDIUM"),
                "rule": str(d.get("rule", "EXT")),
                "file": str(d.get("file", "")),
                "line": int(d.get("line", 0)),
                "message": str(d.get("message", "")),
                "source": str(d.get("tool", "external")),
            }
        )
    return out


def summarize(findings: Sequence[Dict[str, object]], is_incremental: bool) -> Dict[str, object]:
    ordered = sorted(
        findings,
        key=lambda f: (SEVERITY_RANK.get(str(f["severity"]), 9), str(f["file"]), int(f["line"]), str(f["rule"])),
    )
    counts = Counter(str(f["severity"]) for f in ordered)
    has_blocking = counts["CRITICAL"] > 0 or counts["HIGH"] > 0
    return {
        "result": "FAIL" if has_blocking else "PASS",
        "mode": "incremental_git_diff" if is_incremental else "full",
        "counts": {k: counts.get(k, 0) for k in ("CRITICAL", "HIGH", "MEDIUM", "INFO")},
        "total": len(ordered),
        "findings": ordered,
    }


def render_markdown(summary: Dict[str, object]) -> str:
    c = summary["counts"]
    lines = [
        "# Front-End Static Code Audit Report",
        "",
        f"- **Mode**: `{summary['mode']}` | **Result**: **`{summary['result']}`**",
        f"- **Summary**: CRITICAL={c['CRITICAL']} | HIGH={c['HIGH']} | MEDIUM={c['MEDIUM']} | INFO={c['INFO']} (Total={summary['total']})",  # type: ignore[index]
        "",
    ]
    findings = summary["findings"]
    if not findings:
        lines.append("Zero static audit findings detected.")
        return "\n".join(lines) + "\n"

    lines.append("| Severity | Rule | Source | Location | Message |")
    lines.append("| :--- | :--- | :--- | :--- | :--- |")
    for f in findings:  # type: ignore[union-attr]
        lines.append(
            f"| **{f['severity']}** | `{f['rule']}` | `{f['source']}` | `{f['file']}:{f['line']}` | {f['message']} |"
        )
    return "\n".join(lines) + "\n"


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Unified digital FE static code audit (pure stdlib).")
    parser.add_argument("paths", nargs="*", help="SV/V files or directories to scan.")
    parser.add_argument("--git-diff", action="store_true", help="Scan only lines modified in git diff.")
    parser.add_argument("--base", default="HEAD", help="Git ref for --git-diff (default: HEAD).")
    parser.add_argument("--diags", default=None, help="Optional normalized diagnostics JSON from diag_parser.py.")
    parser.add_argument("--format", choices=["json", "md"], default="md", help="Output format (default: md).")
    args = parser.parse_args(argv)

    all_findings: List[Dict[str, object]] = []
    if args.git_diff:
        diff_map = collect_git_diff_map(ROOT, base=args.base)
        for rel, changed_lines in sorted(diff_map.items()):
            p = ROOT / rel
            if not p.is_file():
                continue
            for f in audit_sv_file(p, display_path=rel):
                if int(f["line"]) in changed_lines or int(f["line"]) == 1:
                    all_findings.append(f)
    else:
        targets: List[Path] = []
        for raw in args.paths:
            p = Path(raw)
            if p.is_dir():
                targets.extend(sorted(x for x in p.rglob("*") if x.is_file() and x.suffix in SV_EXTS))
            elif p.is_file():
                targets.append(p)
        for p in targets:
            rel = p.resolve().relative_to(ROOT).as_posix() if p.resolve().is_relative_to(ROOT) else p.as_posix()
            all_findings.extend(audit_sv_file(p, display_path=rel))

    if args.diags:
        all_findings.extend(ingest_external_diags(Path(args.diags)))

    res = summarize(all_findings, is_incremental=args.git_diff)
    if args.format == "json":
        print(json.dumps(res, indent=2, ensure_ascii=False))
    else:
        print(render_markdown(res), end="")
    return 0 if res["result"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
