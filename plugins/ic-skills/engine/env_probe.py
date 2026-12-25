#!/usr/bin/env python3
"""Deterministic local EDA / diagram / integration tool probe.

Implements dual-track toolchain priority (shared/toolchain_priority.md):
  - Tier 1 (preferred): Commercial Synopsys VCS + Verdi (+ VC Static / SpyGlass)
  - Tier 2 (fallback) : Open-source slang / verilator / verible / yosys / naja-scope

Never fabricates tool availability: missing tools are reported as MISSING_TOOL
with installation hints. Zero third-party dependencies.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
from dataclasses import asdict, dataclass
from typing import Dict, List, Optional, Sequence

ENV_VARS_TO_CHECK = [
    "VCS_HOME",
    "VERDI_HOME",
    "LM_LICENSE_FILE",
    "SNPSLMD_LICENSE_FILE",
]

TOOL_CATALOG: Dict[str, Dict[str, str]] = {
    "python3": {
        "version_flag": "--version",
        "category": "runtime",
        "tier": "core",
        "install_hint": "Install Python 3.10+ via OS package manager.",
    },
    # Tier 1: Commercial front-end tools (preferred when available & licensed)
    "vcs": {
        "version_flag": "-ID",
        "category": "commercial_fe",
        "tier": "tier1",
        "install_hint": "Configure Synopsys VCS module/PATH and VCS_HOME + SNPSLMD_LICENSE_FILE.",
    },
    "vlogan": {
        "version_flag": "-ID",
        "category": "commercial_fe",
        "tier": "tier1",
        "install_hint": "Bundled with Synopsys VCS; ensure $VCS_HOME/bin is on PATH.",
    },
    "verdi": {
        "version_flag": "-version",
        "category": "commercial_fe",
        "tier": "tier1",
        "install_hint": "Configure Synopsys Verdi module/PATH and VERDI_HOME.",
    },
    "vericom": {
        "version_flag": "-version",
        "category": "commercial_fe",
        "tier": "tier1",
        "install_hint": "Bundled with Synopsys Verdi; ensure $VERDI_HOME/bin is on PATH.",
    },
    "vc_static_shell": {
        "version_flag": "-version",
        "category": "commercial_signoff",
        "tier": "tier1",
        "install_hint": "Configure Synopsys VC Static / VC SpyGlass module/PATH.",
    },
    "spyglass": {
        "version_flag": "-version",
        "category": "commercial_signoff",
        "tier": "tier1",
        "install_hint": "Configure Synopsys SpyGlass module/PATH.",
    },
    "dc_shell": {
        "version_flag": "-version",
        "category": "commercial_synth",
        "tier": "tier1",
        "install_hint": "Configure Synopsys Design Compiler module/PATH.",
    },
    # Tier 2: Open-source deterministic fallback tools
    "slang": {
        "version_flag": "--version",
        "category": "lint",
        "tier": "tier2",
        "install_hint": "Build from https://github.com/MikePopoloski/slang or OSS CAD Suite.",
    },
    "verilator": {
        "version_flag": "--version",
        "category": "lint",
        "tier": "tier2",
        "install_hint": "Ubuntu: sudo apt-get install verilator (5.x recommended) or OSS CAD Suite.",
    },
    "verible-verilog-lint": {
        "version_flag": "--version",
        "category": "style",
        "tier": "tier2",
        "install_hint": "Download release tarball from https://github.com/chipsalliance/verible.",
    },
    "verible-verilog-format": {
        "version_flag": "--version",
        "category": "style",
        "tier": "tier2",
        "install_hint": "Download release tarball from https://github.com/chipsalliance/verible.",
    },
    "yosys": {
        "version_flag": "-V",
        "category": "synth_precheck",
        "tier": "tier2",
        "install_hint": "Ubuntu: sudo apt-get install yosys or OSS CAD Suite (with yosys-slang).",
    },
    "peakrdl": {
        "version_flag": "--version",
        "category": "csr",
        "tier": "tier2",
        "install_hint": "pip install peakrdl-regblock[cli] peakrdl-cheader peakrdl-html peakrdl-markdown peakrdl-ipxact",
    },
    "wavejson-render": {
        "version_flag": "--version",
        "category": "diagram",
        "tier": "tier2",
        "install_hint": "Install internal wavejson-render v3.0.0 CLI (strict WaveJSON -> SVG/PNG).",
    },
    "wavedrom-cli": {
        "version_flag": "--version",
        "category": "diagram",
        "tier": "tier2",
        "install_hint": "npm install -g wavedrom-cli",
    },
    "bytefield-svg": {
        "version_flag": "--version",
        "category": "diagram",
        "tier": "tier2",
        "install_hint": "npm install -g bytefield-svg",
    },
    "netlistsvg": {
        "version_flag": "--version",
        "category": "diagram",
        "tier": "tier2",
        "install_hint": "npm install -g netlistsvg",
    },
    "rtlview": {
        "version_flag": "--version",
        "category": "diagram",
        "tier": "tier2",
        "install_hint": "Install internal RTLView v1.2 Go CLI for YAML hardware architecture views.",
    },
    "bender": {
        "version_flag": "--version",
        "category": "soc_integration",
        "tier": "tier2",
        "install_hint": "Install from https://github.com/pulp-platform/bender releases.",
    },
    "fusesoc": {
        "version_flag": "--version",
        "category": "soc_integration",
        "tier": "tier2",
        "install_hint": "pip install fusesoc",
    },
    "emacs": {
        "version_flag": "--version",
        "category": "soc_integration",
        "tier": "tier2",
        "install_hint": "Ubuntu: sudo apt-get install emacs-nox (with verilog-mode).",
    },
    "svlint": {
        "version_flag": "--version",
        "category": "lint",
        "tier": "tier2",
        "install_hint": "Install from https://github.com/dalance/svlint releases.",
    },
}


@dataclass(frozen=True)
class ToolStatus:
    name: str
    status: str  # AVAILABLE | MISSING_TOOL
    category: str
    tier: str
    path: Optional[str]
    version: Optional[str]
    install_hint: str


def probe_env_vars(env: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    """Return SET/UNSET state for commercial EDA environment variables."""
    source = env if env is not None else os.environ
    return {var: ("SET" if source.get(var) else "UNSET") for var in ENV_VARS_TO_CHECK}


def probe_tool(name: str, catalog: Optional[Dict[str, Dict[str, str]]] = None) -> ToolStatus:
    """Probe a single executable on PATH without modifying the environment."""
    meta = (catalog or TOOL_CATALOG).get(
        name,
        {
            "version_flag": "--version",
            "category": "custom",
            "tier": "custom",
            "install_hint": f"Install '{name}' and ensure it is available on PATH.",
        },
    )
    exe_path = shutil.which(name)
    if not exe_path:
        return ToolStatus(
            name=name,
            status="MISSING_TOOL",
            category=meta["category"],
            tier=meta.get("tier", "custom"),
            path=None,
            version=None,
            install_hint=meta["install_hint"],
        )

    version_str: Optional[str] = None
    try:
        proc = subprocess.run(
            [exe_path, meta["version_flag"]],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
        lines = [ln.strip() for ln in combined.splitlines() if ln.strip()]
        preferred = [
            ln
            for ln in lines
            if any(
                tok in ln
                for tok in ("Compiler version", "vcs script version", "vlogan script version", "Version ", "Python ", "Verilator ", "Yosys ")
            )
            and not ln.startswith("Warning-")
            and "logDir" not in ln
        ]
        if preferred:
            version_str = preferred[0][:120]
        else:
            clean = [ln for ln in lines if not ln.startswith("Warning-") and "logDir" not in ln]
            if clean:
                version_str = clean[0][:120]
    except (OSError, subprocess.SubprocessError):
        version_str = None

    return ToolStatus(
        name=name,
        status="AVAILABLE",
        category=meta["category"],
        tier=meta.get("tier", "custom"),
        path=exe_path,
        version=version_str,
        install_hint=meta["install_hint"],
    )


def probe_all(names: Optional[Sequence[str]] = None) -> List[ToolStatus]:
    target_names = list(names) if names else list(TOOL_CATALOG.keys())
    return [probe_tool(n) for n in target_names]


def select_profile_and_decisions(
    results: Sequence[ToolStatus],
    env_status: Dict[str, str],
) -> Dict[str, object]:
    """Choose commercial_vcs_verdi (Tier 1) or oss_fallback (Tier 2) deterministically."""
    avail = {r.name for r in results if r.status == "AVAILABLE"}
    has_license_env = (
        env_status.get("LM_LICENSE_FILE") == "SET"
        or env_status.get("SNPSLMD_LICENSE_FILE") == "SET"
    )
    has_vcs_verdi = "vcs" in avail and "verdi" in avail

    if has_vcs_verdi and has_license_env:
        profile = "commercial_vcs_verdi"
    else:
        profile = "oss_fallback"

    def pick_first(candidates: Sequence[str], fallback: str = "MISSING_TOOL") -> str:
        for c in candidates:
            if c in avail:
                return c
        return fallback

    if profile == "commercial_vcs_verdi":
        compile_cmd = "vcs -full64 -sverilog -kdb=only +lint=all,noVCDE -top <top> -f <filelist.f>"
        compile_tool = "vlogan+vcs" if "vlogan" in avail else "vcs"
        kdb_tool = "verdi"
        kdb_cmd = "DISPLAY=<X11_DISPLAY> XAUTHORITY=<USER_HOME>/.Xauthority verdi -dbdir simv.daidir -batch -nologo -play <cmd.tcl>  # or xvfb-run -a"
    else:
        oss_lint = pick_first(["slang", "verilator", "verible-verilog-lint"])
        compile_tool = oss_lint
        if oss_lint == "slang":
            compile_cmd = "slang --std 1800-2017 --top <top> -F <filelist.f> -Weverything --diag-json -"
        elif oss_lint == "verilator":
            compile_cmd = "verilator --lint-only -Wall --error-limit 0 --top-module <top> -f <filelist.f>"
        elif oss_lint == "verible-verilog-lint":
            compile_cmd = "verible-verilog-lint --lint_fatal --parse_fatal <files>"
        else:
            compile_cmd = "MISSING_TOOL"
        kdb_tool = pick_first(["rtlview", "netlistsvg", "yosys"])
        kdb_cmd = "naja-scope MCP / RTLView v1.2 / yosys write_json -> netlistsvg"

    static_signoff_tool = pick_first(["vc_static_shell", "spyglass", "yosys"])
    if static_signoff_tool == "yosys":
        synth_precheck_cmd = 'yosys -p "read_verilog -sv <files>; hierarchy -check -top <top>; proc; opt; check -assert; stat"'
    elif static_signoff_tool != "MISSING_TOOL":
        synth_precheck_cmd = f"{static_signoff_tool} (commercial static signoff)"
    else:
        synth_precheck_cmd = "MISSING_TOOL"

    fallback_reason: Optional[str] = None
    if profile == "oss_fallback":
        if "vcs" in avail and not has_license_env:
            fallback_reason = "VCS_LICENSE_UNAVAILABLE (license env vars unset)"
        elif not has_vcs_verdi:
            fallback_reason = "VCS/Verdi not found on PATH"

    return {
        "recommended_profile": profile,
        "fallback_reason": fallback_reason,
        "stage_decisions": {
            "compile_elab_lint": {"tool": compile_tool, "command_template": compile_cmd},
            "schematic_kdb_review": {"tool": kdb_tool, "command_template": kdb_cmd},
            "static_signoff_or_precheck": {"tool": static_signoff_tool, "command_template": synth_precheck_cmd},
        },
    }


def format_table(results: Sequence[ToolStatus], profile_info: Dict[str, object], env_status: Dict[str, str]) -> str:
    lines = [
        f"Recommended Profile: {profile_info['recommended_profile']}"
        + (f" ({profile_info['fallback_reason']})" if profile_info.get("fallback_reason") else ""),
        "Env Vars: " + ", ".join(f"{k}={v}" for k, v in env_status.items()),
        "",
        f"{'Tool':<24} {'Tier':<7} {'Status':<14} {'Category':<18} {'Version / Hint'}",
        "-" * 100,
    ]
    for r in results:
        detail = r.version or ("found (version unavailable)" if r.status == "AVAILABLE" else r.install_hint)
        lines.append(f"{r.name:<24} {r.tier:<7} {r.status:<14} {r.category:<18} {detail}")
    return "\n".join(lines)


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Probe local IC front-end EDA tools.")
    parser.add_argument("--tools", nargs="*", help="Specific tool names to probe.")
    parser.add_argument("--require", nargs="*", default=[], help="Exit 3 if any listed tool is missing.")
    parser.add_argument("--json", action="store_true", help="Emit structured JSON output.")
    args = parser.parse_args(argv)

    names = args.tools if args.tools else None
    if args.require and names is None:
        names = list(dict.fromkeys(list(TOOL_CATALOG.keys()) + list(args.require)))

    results = probe_all(names)
    env_status = probe_env_vars()
    profile_info = select_profile_and_decisions(results, env_status)
    by_name = {r.name: r for r in results}
    missing_required = [r.name for n in args.require if (r := by_name.get(n)) and r.status != "AVAILABLE"]

    if args.json:
        payload = {
            **profile_info,
            "env_vars": env_status,
            "tools": [asdict(r) for r in results],
            "missing_required": missing_required,
            "all_required_available": len(missing_required) == 0,
        }
        print(json.dumps(payload, indent=2, ensure_ascii=False))
    else:
        print(format_table(results, profile_info, env_status))
        if missing_required:
            print(f"\nMISSING REQUIRED TOOL(S): {', '.join(missing_required)}")

    return 3 if missing_required else 0


if __name__ == "__main__":
    raise SystemExit(main())
