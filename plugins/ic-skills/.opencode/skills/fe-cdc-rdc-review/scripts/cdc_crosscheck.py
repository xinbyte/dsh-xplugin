#!/usr/bin/env python3
"""Independent dual-channel RTL -> SDC clock/reset cross-checker (stdlib only).

Pass 1: Extracts clock/reset signals referenced in always_ff blocks from RTL alone
        (optional --top restricts extraction to the target module to avoid mixing
        leaf-primitive formal port names like clk_i/wclk_i with top-level clocks).
Pass 2: Extracts create_clock / create_generated_clock (both -name and target
        port/pin names), set_clock_groups, set_false_path, and set_max_delay
        from SDC alone (joins backslash-continued lines).
Pass 3: Reconciles both models and flags missing/unused clocks & coarse false paths.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Dict, List, Optional, Set

COMMENT_RE = re.compile(r"//.*?$|/\*.*?\*/", re.DOTALL | re.MULTILINE)
MODULE_BLOCK_RE = re.compile(r"\bmodule\s+([a-zA-Z_][a-zA-Z0-9_$]*)\b.*?\bendmodule\b", re.DOTALL)
ALWAYS_FF_RE = re.compile(r"\balways_ff\s*@\s*\(([^)]+)\)")
EDGE_RE = re.compile(r"\b(posedge|negedge)\s+([a-zA-Z_][a-zA-Z0-9_.]*)")
SDC_CLK_RE = re.compile(r"\bcreate_(?:generated_)?clock\b(.+)$")
SDC_NAME_RE = re.compile(r"-name\s+([a-zA-Z0-9_./\[\]]+)")
SDC_TARGET_RE = re.compile(r"\[get_(?:ports|pins)\s+\{?([^}\]]+)\}?\]")
SDC_GROUP_RE = re.compile(r"\bset_clock_groups\b")
SDC_FP_RE = re.compile(r"\bset_false_path\b")
SDC_MAXD_RE = re.compile(r"\bset_max_delay\b")


def join_sdc_lines(raw_text: str) -> List[str]:
    """Strip # comments and join backslash-continued SDC statements."""
    joined: List[str] = []
    buf = ""
    for raw in raw_text.splitlines():
        no_cmt = raw.split("#", 1)[0].rstrip()
        if not no_cmt and not buf:
            continue
        if no_cmt.endswith("\\"):
            buf += " " + no_cmt[:-1].strip()
        else:
            stmt = (buf + " " + no_cmt.strip()).strip()
            buf = ""
            if stmt:
                joined.append(" ".join(stmt.split()))
    if buf.strip():
        joined.append(" ".join(buf.strip().split()))
    return joined


def extract_rtl_clocks_and_resets(
    rtl_paths: List[Path],
    top: Optional[str] = None,
) -> Dict[str, List[str]]:
    clocks: Set[str] = set()
    resets: Set[str] = set()
    matched_top = False
    for p in rtl_paths:
        text = COMMENT_RE.sub("", p.read_text(encoding="utf-8", errors="replace"))
        if top:
            bodies = [m.group(0) for m in MODULE_BLOCK_RE.finditer(text) if m.group(1) == top]
            if not bodies:
                continue
            matched_top = True
            scan_text = "\n".join(bodies)
        else:
            scan_text = text

        for m in ALWAYS_FF_RE.finditer(scan_text):
            edges = EDGE_RE.findall(m.group(1))
            for idx, (edge_kind, sig) in enumerate(edges):
                sig_leaf = sig.split(".")[-1]
                if idx == 0 and ("clk" in sig_leaf.lower() or "clock" in sig_leaf.lower() or edge_kind == "posedge"):
                    if "rst" in sig_leaf.lower() or "reset" in sig_leaf.lower():
                        resets.add(sig_leaf)
                    else:
                        clocks.add(sig_leaf)
                else:
                    resets.add(sig_leaf)

        # Also capture top-level input ports matching *clk* if no always_ff directly uses them
        if top:
            for pm in re.finditer(r"\binput\s+(?:logic|wire)\s+(?:\[[^\]]+\]\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\b", scan_text):
                if "clk" in pm.group(1).lower() or "clock" in pm.group(1).lower():
                    clocks.add(pm.group(1))

    if top and not matched_top:
        raise ValueError(f"Top module '{top}' not found in provided RTL files.")
    return {"clocks": sorted(clocks), "resets": sorted(resets)}


def extract_sdc_model(sdc_paths: List[Path]) -> Dict[str, object]:
    clocks: Set[str] = set()
    clock_targets: Set[str] = set()
    clock_name_to_target: Dict[str, str] = {}
    clock_groups: List[str] = []
    false_paths: List[str] = []
    max_delays: List[str] = []

    for p in sdc_paths:
        for line in join_sdc_lines(p.read_text(encoding="utf-8", errors="replace")):
            m_clk = SDC_CLK_RE.search(line)
            if m_clk:
                body = m_clk.group(1)
                m_name = SDC_NAME_RE.search(body)
                # Exclude `-source [get_ports ...]` when extracting target port/pin.
                body_no_source = re.sub(r"-source\s+\[[^\]]+\]", "", body)
                m_tgt = SDC_TARGET_RE.search(body_no_source)
                tgt_leaf = m_tgt.group(1).strip().split()[0].split("/")[-1] if m_tgt else ""
                if tgt_leaf:
                    clock_targets.add(tgt_leaf)
                if m_name:
                    cname = m_name.group(1)
                    clocks.add(cname)
                    if tgt_leaf:
                        clock_name_to_target[cname] = tgt_leaf
                elif tgt_leaf:
                    clocks.add(tgt_leaf)
                    clock_name_to_target[tgt_leaf] = tgt_leaf
            if SDC_GROUP_RE.search(line):
                clock_groups.append(line)
            if SDC_FP_RE.search(line):
                false_paths.append(line)
            if SDC_MAXD_RE.search(line):
                max_delays.append(line)

    return {
        "clocks": sorted(clocks),
        "clock_targets": sorted(clock_targets),
        "clock_name_to_target": dict(sorted(clock_name_to_target.items())),
        "clock_groups": clock_groups,
        "false_paths": false_paths,
        "max_delays": max_delays,
    }


def reconcile(rtl_model: Dict[str, List[str]], sdc_model: Dict[str, object]) -> Dict[str, object]:
    rtl_clks = set(rtl_model["clocks"])
    sdc_clks = set(sdc_model["clocks"])  # type: ignore[arg-type]
    sdc_tgts = set(sdc_model.get("clock_targets", []))  # type: ignore[arg-type]
    name_to_tgt: Dict[str, str] = sdc_model.get("clock_name_to_target", {})  # type: ignore[assignment]

    covered_rtl = sdc_clks | sdc_tgts
    missing_in_sdc = sorted(rtl_clks - covered_rtl)
    unused_in_rtl = sorted(
        cname
        for cname in sdc_clks
        if cname not in rtl_clks and name_to_tgt.get(cname, cname) not in rtl_clks
    )
    coarse_false_paths = [
        fp
        for fp in sdc_model["false_paths"]  # type: ignore[union-attr]
        if "-from" in fp and "-to" in fp and "get_clocks" in fp
    ]
    return {
        "evidence_level": "L4 STRUCTURAL_CDC_PRECHECK",
        "rtl_pass": rtl_model,
        "sdc_pass": sdc_model,
        "reconciliation": {
            "missing_in_sdc": missing_in_sdc,
            "unused_in_rtl": unused_in_rtl,
            "needs_clock_group_declaration": len(rtl_clks) > 1 and not sdc_model["clock_groups"],
            "coarse_clock_false_paths": coarse_false_paths,
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Independent dual-channel RTL->SDC CDC crosscheck.")
    parser.add_argument("--rtl", nargs="+", required=True, help="RTL SystemVerilog files.")
    parser.add_argument("--sdc", nargs="+", required=True, help="SDC constraint files.")
    parser.add_argument("--top", default=None, help="Optional top module name for hierarchical RTL.")
    parser.add_argument("--out", default=None, help="Optional JSON output path.")
    args = parser.parse_args()

    rtl_model = extract_rtl_clocks_and_resets([Path(x) for x in args.rtl], top=args.top)
    sdc_model = extract_sdc_model([Path(x) for x in args.sdc])
    result = reconcile(rtl_model, sdc_model)
    out_text = json.dumps(result, indent=2, ensure_ascii=False) + "\n"
    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(out_text, encoding="utf-8")
    else:
        print(out_text, end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
