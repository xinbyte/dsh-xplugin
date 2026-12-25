#!/usr/bin/env python3
"""Lightweight SystemVerilog design graph & combinational cycle pre-checker.

Extracts:
  - Module definitions and instantiations (hierarchy graph)
  - Unresolved / black-box module references and orphan modules
  - Continuous `assign` combinational dependency cycles (Tarjan SCC)
  - `spec.json` interface/timing contract schema validation
Zero third-party dependencies.
"""

from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

COMMENT_RE = re.compile(r"//.*?$|/\*.*?\*/", re.DOTALL | re.MULTILINE)
MODULE_DEF_RE = re.compile(r"\bmodule\s+([a-zA-Z_][a-zA-Z0-9_$]*)\b")
MODULE_END_RE = re.compile(r"\bendmodule\b")
ASSIGN_RE = re.compile(r"\bassign\s+([a-zA-Z_][a-zA-Z0-9_$]*)\s*=\s*([^;]+);")
IDENT_RE = re.compile(r"\b([a-zA-Z_][a-zA-Z0-9_$]*)\b")
# Matches: `<mod_name> [#(...)] <inst_name> (` excluding SV keywords.
INST_RE = re.compile(
    r"^\s*([a-zA-Z_][a-zA-Z0-9_$]*)\s+(?:#\s*\([^;]*?\)\s+)?([a-zA-Z_][a-zA-Z0-9_$]*)\s*\(",
    re.MULTILINE,
)

SV_KEYWORDS = {
    "module", "endmodule", "if", "else", "for", "while", "case", "casex", "casez",
    "unique", "priority", "always", "always_ff", "always_comb", "always_latch",
    "begin", "end", "function", "endfunction", "task", "endtask", "generate",
    "endgenerate", "assign", "localparam", "parameter", "typedef", "enum", "struct",
    "logic", "wire", "reg", "input", "output", "inout", "return", "assert", "property",
    "cover", "assume", "restrict", "foreach", "repeat", "initial", "final",
}

REQUIRED_SPEC_KEYS = {"module", "clocks", "resets", "ports"}
VALID_HANDSHAKES = {"hold_until_ack", "valid_ready", "pulse", "single_cycle", "static", "none"}


def strip_comments(sv_text: str) -> str:
    return COMMENT_RE.sub("", sv_text)


def extract_modules(sv_text: str) -> Dict[str, str]:
    """Return mapping module_name -> comment-stripped module body."""
    cleaned = strip_comments(sv_text)
    modules: Dict[str, str] = {}
    pos = 0
    while True:
        m_start = MODULE_DEF_RE.search(cleaned, pos)
        if not m_start:
            break
        mod_name = m_start.group(1)
        m_end = MODULE_END_RE.search(cleaned, m_start.end())
        end_idx = m_end.end() if m_end else len(cleaned)
        modules[mod_name] = cleaned[m_start.start() : end_idx]
        pos = end_idx
    return modules


def find_sccs(graph: Dict[str, Set[str]]) -> List[List[str]]:
    """Find non-trivial strongly connected components (cycles) using Tarjan's algorithm."""
    index_counter = 0
    indices: Dict[str, int] = {}
    lowlinks: Dict[str, int] = {}
    stack: List[str] = []
    on_stack: Set[str] = set()
    cycles: List[List[str]] = []

    nodes = sorted(set(graph.keys()) | {d for deps in graph.values() for d in deps})

    def strongconnect(v: str) -> None:
        nonlocal index_counter
        indices[v] = index_counter
        lowlinks[v] = index_counter
        index_counter += 1
        stack.append(v)
        on_stack.add(v)

        for w in sorted(graph.get(v, set())):
            if w not in indices:
                strongconnect(w)
                lowlinks[v] = min(lowlinks[v], lowlinks[w])
            elif w in on_stack:
                lowlinks[v] = min(lowlinks[v], indices[w])

        if lowlinks[v] == indices[v]:
            comp: List[str] = []
            while True:
                w = stack.pop()
                on_stack.remove(w)
                comp.append(w)
                if w == v:
                    break
            if len(comp) > 1 or (len(comp) == 1 and comp[0] in graph.get(comp[0], set())):
                cycles.append(sorted(comp))

    for n in nodes:
        if n not in indices:
            strongconnect(n)
    return sorted(cycles)


def analyze_assign_cycles(module_body: str) -> List[List[str]]:
    """Detect combinational cycles among continuous `assign` statements."""
    deps: Dict[str, Set[str]] = defaultdict(set)
    for m in ASSIGN_RE.finditer(module_body):
        lhs = m.group(1)
        rhs = m.group(2)
        for ident in IDENT_RE.findall(rhs):
            if ident in SV_KEYWORDS or ident.isdigit():
                continue
            deps[lhs].add(ident)
    return find_sccs(deps)


def analyze_sources(files: Sequence[Path], top: Optional[str] = None) -> Dict[str, object]:
    modules: Dict[str, str] = {}
    module_files: Dict[str, str] = {}
    for path in files:
        text = path.read_text(encoding="utf-8", errors="replace")
        extracted = extract_modules(text)
        for name, body in extracted.items():
            modules[name] = body
            module_files[name] = path.as_posix()

    inst_graph: Dict[str, Set[str]] = defaultdict(set)
    comb_cycles: Dict[str, List[List[str]]] = {}

    for mod_name, body in sorted(modules.items()):
        cycles = analyze_assign_cycles(body)
        if cycles:
            comb_cycles[mod_name] = cycles
        for m in INST_RE.finditer(body):
            callee, inst_name = m.group(1), m.group(2)
            if callee in SV_KEYWORDS or inst_name in SV_KEYWORDS:
                continue
            if callee == mod_name and body.find(m.group(0)) < 20:
                continue
            inst_graph[mod_name].add(callee)

    defined = set(modules.keys())
    all_callees = {c for callees in inst_graph.values() for c in callees}
    unresolved = sorted(all_callees - defined)
    hier_cycles = find_sccs(inst_graph)

    unreachable: List[str] = []
    if top and top in defined:
        visited: Set[str] = set()
        queue = [top]
        while queue:
            cur = queue.pop(0)
            if cur in visited:
                continue
            visited.add(cur)
            for nxt in sorted(inst_graph.get(cur, set())):
                if nxt in defined and nxt not in visited:
                    queue.append(nxt)
        unreachable = sorted(defined - visited)

    return {
        "modules": sorted(defined),
        "module_files": module_files,
        "instantiations": {k: sorted(v) for k, v in sorted(inst_graph.items())},
        "unresolved_modules": unresolved,
        "unreachable_modules": unreachable,
        "hierarchy_cycles": hier_cycles,
        "combinational_cycles": comb_cycles,
    }


def validate_spec_json(spec: Dict[str, object]) -> List[str]:
    """Validate machine-readable spec.json interface and timing contract."""
    errors: List[str] = []
    missing = REQUIRED_SPEC_KEYS - set(spec.keys())
    if missing:
        errors.append(f"missing required spec.json key(s): {sorted(missing)}")

    clocks = spec.get("clocks")
    if isinstance(clocks, list):
        clk_names = {c.get("name") for c in clocks if isinstance(c, dict)}
        if not clocks:
            errors.append("clocks list must not be empty")
    else:
        errors.append("clocks must be a list of clock domain objects")
        clk_names = set()

    resets = spec.get("resets")
    if isinstance(resets, list):
        for idx, r in enumerate(resets):
            if not isinstance(r, dict):
                errors.append(f"resets[{idx}] must be an object")
                continue
            if r.get("polarity") not in ("active_low", "active_high"):
                errors.append(f"resets[{idx}].polarity must be active_low or active_high")
    else:
        errors.append("resets must be a list")

    ports = spec.get("ports")
    if isinstance(ports, list):
        for idx, p in enumerate(ports):
            if not isinstance(p, dict):
                errors.append(f"ports[{idx}] must be an object")
                continue
            for key in ("name", "direction", "width", "clock_domain"):
                if key not in p:
                    errors.append(f"ports[{idx}] missing '{key}'")
            if p.get("direction") not in ("input", "output", "inout"):
                errors.append(f"ports[{idx}].direction invalid: {p.get('direction')}")
            if clk_names and p.get("clock_domain") not in clk_names and p.get("clock_domain") != "async":
                errors.append(f"ports[{idx}].clock_domain '{p.get('clock_domain')}' undeclared")
            hs = p.get("handshake")
            if hs is not None and hs not in VALID_HANDSHAKES:
                errors.append(f"ports[{idx}].handshake invalid: {hs}")
    else:
        errors.append("ports must be a list")

    return errors


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Analyze SV design graph or validate spec.json.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_rtl = sub.add_parser("rtl", help="Build hierarchy graph and check cycles.")
    p_rtl.add_argument("files", nargs="+", help="SystemVerilog source files.")
    p_rtl.add_argument("--top", default=None, help="Optional top module for reachability check.")

    p_spec = sub.add_parser("spec", help="Validate spec.json contract.")
    p_spec.add_argument("spec_json", help="Path to spec.json.")

    args = parser.parse_args(argv)
    if args.cmd == "rtl":
        result = analyze_sources([Path(f) for f in args.files], top=args.top)
        print(json.dumps(result, indent=2, ensure_ascii=False))
        has_cycle = bool(result["hierarchy_cycles"] or result["combinational_cycles"])
        return 2 if has_cycle else 0

    spec_data = json.loads(Path(args.spec_json).read_text(encoding="utf-8"))
    errs = validate_spec_json(spec_data)
    print(json.dumps({"valid": not errs, "errors": errs}, indent=2, ensure_ascii=False))
    return 0 if not errs else 1


if __name__ == "__main__":
    raise SystemExit(main())
