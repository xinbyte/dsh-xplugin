#!/usr/bin/env python3
"""Human-first digital IC front-end developer co-pilot CLI (pure stdlib).

Subcommands:
  inst        Parse SV module parameters/ports and emit aligned declarations & instantiation.
  diff-review Run incremental static_audit.py on current git diff (.sv/.v/.svh lines only).
  verdi-cmd   Generate ready-to-copy VCS Elab/KDB, Smoke Sim+FSDB, and Verdi commands.
  calc        Deterministic FE calculator (async FIFO depth, addr/4KB check, fixed-point width).
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from engine import env_probe, static_audit  # noqa: E402

COMMENT_RE = re.compile(r"//.*?$|/\*.*?\*/", re.DOTALL | re.MULTILINE)


def _extract_balanced(text: str, start_idx: int, open_ch: str = "(", close_ch: str = ")") -> Tuple[str, int]:
    """Return content inside balanced delimiters starting at open_ch index."""
    if start_idx >= len(text) or text[start_idx] != open_ch:
        return "", start_idx
    depth = 1
    i = start_idx + 1
    while i < len(text) and depth > 0:
        if text[i] == open_ch:
            depth += 1
        elif text[i] == close_ch:
            depth -= 1
            if depth == 0:
                return text[start_idx + 1 : i], i + 1
        i += 1
    return text[start_idx + 1 :], len(text)


def _split_top_level_commas(text: str) -> List[str]:
    parts: List[str] = []
    buf: List[str] = []
    depth = 0
    for ch in text:
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth = max(0, depth - 1)
        if ch == "," and depth == 0:
            item = "".join(buf).strip()
            if item:
                parts.append(item)
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


def parse_sv_module_header(sv_text: str, top: Optional[str] = None) -> Dict[str, object]:
    """Parse ANSI SystemVerilog module name, parameters, and ports."""
    code = COMMENT_RE.sub("", sv_text)
    pattern = re.compile(r"\bmodule\s+([a-zA-Z_][a-zA-Z0-9_$]*)\b")
    target_match = None
    for m in pattern.finditer(code):
        if top is None or m.group(1) == top:
            target_match = m
            break
    if target_match is None:
        raise ValueError(f"Module '{top or '<any>'}' not found in SV input.")

    mod_name = target_match.group(1)
    pos = target_match.end()
    params: List[Tuple[str, str]] = []
    ports: List[Dict[str, str]] = []

    while pos < len(code) and code[pos].isspace():
        pos += 1

    if pos < len(code) and code[pos] == "#":
        pos += 1
        while pos < len(code) and code[pos].isspace():
            pos += 1
        if pos < len(code) and code[pos] == "(":
            param_block, pos = _extract_balanced(code, pos, "(", ")")
            for item in _split_top_level_commas(param_block):
                if re.match(r"^\s*localparam\b", item):
                    continue
                m_p = re.search(r"\b([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$", item.strip())
                if m_p:
                    params.append((m_p.group(1), " ".join(m_p.group(2).split())))

    while pos < len(code) and code[pos].isspace():
        pos += 1

    if pos < len(code) and code[pos] == "(":
        port_block, _ = _extract_balanced(code, pos, "(", ")")
        for item in _split_top_level_commas(port_block):
            cleaned = " ".join(item.split())
            m_pt = re.match(
                r"^(input|output|inout)\s+(?:logic|wire|reg)?\s*(?:signed\s*)?(.*?)([a-zA-Z_][a-zA-Z0-9_]*)$",
                cleaned,
            )
            if m_pt:
                direction, rest, pname = m_pt.group(1), m_pt.group(2).strip(), m_pt.group(3)
                ports.append({"direction": direction, "width": rest, "name": pname})

    return {"module": mod_name, "parameters": params, "ports": ports}


def format_instantiation(meta: Dict[str, object], inst_name: Optional[str] = None) -> str:
    mod_name = str(meta["module"])
    params: List[Tuple[str, str]] = list(meta["parameters"])  # type: ignore[arg-type]
    ports: List[Dict[str, str]] = list(meta["ports"])  # type: ignore[arg-type]
    iname = inst_name or f"u_{mod_name}"

    out: List[str] = ["// --- Signal declarations ---"]
    max_w = max((len(p["width"]) for p in ports), default=0)
    for p in ports:
        w = p["width"]
        pad = f"{w:<{max_w}} " if max_w else ""
        out.append(f"logic {pad}{p['name']};")

    out.append("")
    out.append("// --- Module instantiation ---")
    if params:
        max_pn = max(len(n) for n, _ in params)
        out.append(f"{mod_name} #(")
        for idx, (pn, pval) in enumerate(params):
            comma = "," if idx < len(params) - 1 else ""
            out.append(f"  .{pn:<{max_pn}} ({pval}){comma}")
        out.append(f") {iname} (")
    else:
        out.append(f"{mod_name} {iname} (")

    if ports:
        max_pt = max(len(p["name"]) for p in ports)
        for idx, p in enumerate(ports):
            comma = "," if idx < len(ports) - 1 else ""
            out.append(f"  .{p['name']:<{max_pt}} ({p['name']}){comma}  // {p['direction']}")
    out.append(");")
    return "\n".join(out) + "\n"


def calc_fifo_depth(min_depth: int) -> Dict[str, object]:
    if min_depth < 1:
        raise ValueError("min_depth must be >= 1")
    depth = 2 if min_depth <= 2 else 1 << math.ceil(math.log2(min_depth))
    addr_w = int(math.log2(depth))
    ptr_w = addr_w + 1
    full_expr = (
        "(wgray_next == ~wq2_rgray)"
        if addr_w == 1
        else f"(wgray_next == {{~wq2_rgray[{addr_w}:{addr_w-1}], wq2_rgray[{addr_w-2}:0]}})"
    )
    return {
        "requested_min_depth": min_depth,
        "async_fifo_depth": depth,
        "addr_w": addr_w,
        "ptr_w": ptr_w,
        "full_condition": full_expr,
    }


def calc_addr_map(base_str: str, size_bytes: int) -> Dict[str, object]:
    base = int(base_str, 0)
    if size_bytes <= 0:
        raise ValueError("size_bytes must be > 0")
    end_addr = base + size_bytes - 1
    crosses_4kb = (base >> 12) != (end_addr >> 12)
    crosses_1kb = (base >> 10) != (end_addr >> 10)
    aligned_4b = (base % 4) == 0
    return {
        "base_hex": f"0x{base:08X}",
        "end_hex": f"0x{end_addr:08X}",
        "size_bytes": size_bytes,
        "aligned_4byte": aligned_4b,
        "crosses_4kb_axi4_boundary": crosses_4kb,
        "crosses_1kb_ahb_boundary": crosses_1kb,
    }


def calc_bitwidth(op: str, w1: int, w2: int, stages: int = 1) -> Dict[str, object]:
    if w1 <= 0 or w2 <= 0 or stages <= 0:
        raise ValueError("widths and stages must be positive integers")
    if op == "add":
        res_w = max(w1, w2) + 1
    elif op == "mul":
        res_w = w1 + w2
    elif op == "mac":
        acc_grow = 0 if stages <= 1 else math.ceil(math.log2(stages))
        res_w = w1 + w2 + acc_grow
    else:
        raise ValueError(f"Unsupported op '{op}' (use add|mul|mac)")
    return {"op": op, "w1": w1, "w2": w2, "stages": stages, "safe_result_width": res_w}


def build_verdi_commands(filelist: str, top: str, fsdb: Optional[str] = None) -> Dict[str, object]:
    results = env_probe.probe_all(["vcs", "vlogan", "verdi", "vericom", "slang", "verilator", "yosys"])
    env_status = env_probe.probe_env_vars()
    info = env_probe.select_profile_and_decisions(results, env_status)
    fsdb_name = fsdb or "wave.fsdb"
    cmds = {
        "profile": info["recommended_profile"],
        "fallback_reason": info.get("fallback_reason"),
        "vcs_elab_kdb_only": f"vcs -full64 -sverilog -kdb=only +lint=all,noVCDE -top {top} -f {filelist}",
        "vcs_smoke_fsdb": f"vcs -full64 -sverilog -kdb -debug_access+all +define+DUMP_FSDB -top tb_{top}_smoke -f {filelist} tb/tb_{top}_smoke.sv && ./simv",
        "verdi_open_kdb": f"verdi -dbdir simv.daidir",
        "verdi_open_wave": f"verdi -dbdir simv.daidir -ssf {fsdb_name}",
        "verdi_headless_note": "DISPLAY=<X11_DISPLAY> XAUTHORITY=<USER_HOME>/.Xauthority verdi -dbdir simv.daidir -batch -nologo -play <cmd.tcl>  # or xvfb-run -a",
        "oss_lint_fallback": f"verilator --lint-only -Wall --error-limit 0 --top-module {top} -f {filelist}",
    }
    return cmds


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Human-first digital IC front-end co-pilot CLI.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_inst = sub.add_parser("inst", help="Generate aligned SV declarations and instantiation.")
    p_inst.add_argument("sv_file", help="Path to SystemVerilog module file.")
    p_inst.add_argument("--top", default=None, help="Optional module name if file has multiple modules.")
    p_inst.add_argument("--name", default=None, help="Optional instance name override.")

    p_diff = sub.add_parser("diff-review", help="Run incremental static_audit.py on git diff.")
    p_diff.add_argument("--base", default="HEAD", help="Git base ref (default: HEAD).")
    p_diff.add_argument("--format", choices=["md", "json"], default="md")

    p_verdi = sub.add_parser("verdi-cmd", help="Print ready-to-copy VCS/Verdi/FSDB commands.")
    p_verdi.add_argument("--filelist", required=True, help="Path to .f filelist.")
    p_verdi.add_argument("--top", required=True, help="Top module name.")
    p_verdi.add_argument("--fsdb", default=None, help="Optional FSDB waveform filename.")
    p_verdi.add_argument("--json", action="store_true")

    p_calc = sub.add_parser("calc", help="Deterministic FE calculator.")
    p_calc.add_argument("--fifo-depth", type=int, default=None, help="Compute async FIFO power-of-2 depth & ptr width.")
    p_calc.add_argument("--addr-map", nargs=2, metavar=("BASE_HEX", "SIZE_BYTES"), default=None, help="Check alignment & 4KB/1KB boundaries.")
    p_calc.add_argument("--bitwidth", nargs=3, metavar=("OP", "W1", "W2"), default=None, help="Compute safe result width (op: add|mul|mac).")
    p_calc.add_argument("--stages", type=int, default=1, help="Accumulation stages for mac (default: 1).")

    args = parser.parse_args(argv)

    if args.cmd == "inst":
        text = Path(args.sv_file).read_text(encoding="utf-8", errors="replace")
        meta = parse_sv_module_header(text, top=args.top)
        print(format_instantiation(meta, inst_name=args.name), end="")
        return 0

    if args.cmd == "diff-review":
        return static_audit.main(["--git-diff", "--base", args.base, "--format", args.format])

    if args.cmd == "verdi-cmd":
        cmds = build_verdi_commands(args.filelist, args.top, fsdb=args.fsdb)
        if args.json:
            print(json.dumps(cmds, indent=2, ensure_ascii=False))
        else:
            print(f"# Active profile: {cmds['profile']}" + (f" ({cmds['fallback_reason']})" if cmds.get("fallback_reason") else ""))
            for k in ("vcs_elab_kdb_only", "vcs_smoke_fsdb", "verdi_open_kdb", "verdi_open_wave", "verdi_headless_note", "oss_lint_fallback"):
                print(f"{k}:\n  {cmds[k]}")
        return 0

    out: Dict[str, object] = {}
    if args.fifo_depth is not None:
        out["fifo"] = calc_fifo_depth(args.fifo_depth)
    if args.addr_map is not None:
        out["addr_map"] = calc_addr_map(args.addr_map[0], int(args.addr_map[1]))
    if args.bitwidth is not None:
        out["bitwidth"] = calc_bitwidth(args.bitwidth[0], int(args.bitwidth[1]), int(args.bitwidth[2]), stages=args.stages)
    if not out:
        parser.error("calc requires at least one of --fifo-depth, --addr-map, or --bitwidth")
    print(json.dumps(out, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
