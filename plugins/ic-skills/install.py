#!/usr/bin/env python3
"""Optional legacy Python fallback installer for https://github.com/xinbyte/dsh-xplugin/tree/main/plugins/ic-skills.

Prefer the zero-Python POSIX installer `sh install.sh` or the Agent-guided prompt
in `INSTALL.md`. This script keeps parity with `install.sh` for environments that
already invoke `python3 install.py`.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from pathlib import Path
from typing import Dict, List, Sequence, Tuple

ROOT = Path(__file__).resolve().parent
MANIFEST_PATH = ROOT / "skills-manifest.json"


def _user_base_for(target: str) -> Path:
    home = Path.home()
    if target == "claude":
        return home / ".claude" / "skills"
    if target == "agents":
        agents_home = Path(os.environ.get("DSH_AGENTS_HOME", str(home / ".agents")))
        return agents_home / "skills"
    if target == "dsh":
        dsh_home = Path(os.environ.get("DSH_HOME", str(home / ".dsh")))
        return dsh_home / "skills"
    if target == "opencode":
        xdg_cfg = Path(os.environ.get("XDG_CONFIG_HOME", str(home / ".config")))
        return xdg_cfg / "opencode" / "skills"
    if target == "cursor":
        return home / ".cursor" / "rules"
    if target == "cursor-skills":
        return home / ".cursor" / "skills"
    raise ValueError(f"Unsupported target '{target}'")


TARGET_MAP: Dict[str, Tuple[Path, str]] = {
    # key: (repo_source_dir, kind: 'dir' | 'mdc')
    "claude": (ROOT / ".claude" / "skills", "dir"),
    "agents": (ROOT / ".agents" / "skills", "dir"),
    "dsh": (ROOT / ".dsh" / "skills", "dir"),
    "opencode": (ROOT / ".opencode" / "skills", "dir"),
    "cursor": (ROOT / ".cursor" / "rules", "mdc"),
    "cursor-skills": (ROOT / "skills", "dir"),
}


def resolve_targets(target_arg: str) -> List[str]:
    if target_arg == "all":
        return ["claude", "cursor", "agents", "dsh", "opencode"]
    parts = [p.strip() for p in target_arg.split(",") if p.strip()]
    if not parts:
        raise ValueError("No valid target specified.")
    resolved: List[str] = []
    for p in parts:
        if p == "all":
            for t in ("claude", "cursor", "agents", "dsh", "opencode"):
                if t not in resolved:
                    resolved.append(t)
        elif p in TARGET_MAP:
            if p not in resolved:
                resolved.append(p)
        else:
            raise ValueError(
                f"Unsupported target '{p}'. Choose: claude|cursor|cursor-skills|agents|dsh|opencode|all"
            )
    return resolved


def list_available_skills() -> List[Dict[str, object]]:
    """Load skill metadata from skills-manifest.json, falling back to mirror dirs."""
    if MANIFEST_PATH.is_file():
        data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        skills = data.get("skills", [])
        if isinstance(skills, list):
            return skills
    claude_dir = TARGET_MAP["claude"][0]
    if not claude_dir.is_dir():
        return []
    return [
        {
            "name": p.name,
            "mode": "unknown",
            "file_count": sum(1 for f in p.rglob("*") if f.is_file()),
        }
        for p in sorted(claude_dir.iterdir())
        if p.is_dir()
    ]


def validate_requested_skills(requested: Sequence[str] | None) -> set[str] | None:
    if not requested:
        return None
    available = {str(s["name"]) for s in list_available_skills() if "name" in s}
    if not available:
        src_base = TARGET_MAP["claude"][0]
        if src_base.is_dir():
            available = {p.name for p in src_base.iterdir() if p.is_dir()}
    unknown = sorted(set(requested) - available)
    if unknown:
        known = ", ".join(sorted(available)) if available else "(none)"
        raise ValueError(f"Unknown skill(s): {', '.join(unknown)}. Available: {known}")
    return set(requested)


def print_skills_list() -> None:
    skills = list_available_skills()
    if not skills:
        print("No skills found. Run `python3 tools/sync_targets.py` first.")
        return
    print(f"Available skills ({len(skills)}):")
    for s in skills:
        name = str(s.get("name", ""))
        mode = str(s.get("mode", "unknown"))
        file_count = s.get("file_count", "?")
        print(f"  - {name:<22} {mode:<11} {file_count} file(s)")


def plan_operations(
    targets: Sequence[str],
    dest_root: Path | None,
    uninstall: bool,
    skills_filter: set[str] | None = None,
) -> List[Tuple[str, Path, Path | None]]:
    """Return list of (action, target_path, source_path_or_none)."""
    ops: List[Tuple[str, Path, Path | None]] = []
    for t in targets:
        src_base, kind = TARGET_MAP[t]
        user_base = _user_base_for(t)
        if dest_root is not None:
            if t == "cursor":
                dst_base = dest_root / ".cursor" / "rules"
            elif t == "cursor-skills":
                dst_base = dest_root / ".cursor" / "skills"
            else:
                dst_base = dest_root / f".{t}" / "skills"
        else:
            dst_base = user_base

        if not src_base.is_dir():
            raise FileNotFoundError(
                f"Generated mirror missing: {src_base}. Run `python3 tools/sync_targets.py` first."
            )

        if kind == "dir":
            for item in sorted(src_base.iterdir()):
                if item.is_dir():
                    if skills_filter is not None and item.name not in skills_filter:
                        continue
                    action = "REMOVE_DIR" if uninstall else "COPY_DIR"
                    ops.append((action, dst_base / item.name, None if uninstall else item))
        else:
            for item in sorted(src_base.glob("*.mdc")):
                if skills_filter is not None and item.stem not in skills_filter:
                    continue
                action = "REMOVE_FILE" if uninstall else "COPY_FILE"
                ops.append((action, dst_base / item.name, None if uninstall else item))
    return ops


def execute_operations(ops: Sequence[Tuple[str, Path, Path | None]], dry_run: bool) -> None:
    prefix = "[DRY-RUN] " if dry_run else ""
    for action, dst, src in ops:
        if action == "COPY_DIR" and src is not None:
            print(f"{prefix}INSTALL  {src.relative_to(ROOT)} -> {dst}")
            if not dry_run:
                dst.parent.mkdir(parents=True, exist_ok=True)
                if dst.is_symlink():
                    dst.unlink()
                elif dst.exists():
                    shutil.rmtree(dst)
                shutil.copytree(src, dst)
        elif action == "COPY_FILE" and src is not None:
            print(f"{prefix}INSTALL  {src.relative_to(ROOT)} -> {dst}")
            if not dry_run:
                dst.parent.mkdir(parents=True, exist_ok=True)
                if dst.is_symlink():
                    dst.unlink()
                shutil.copy2(src, dst)
        elif action == "REMOVE_DIR":
            present = dst.exists() or dst.is_symlink()
            state = "PRESENT" if present else "ABSENT"
            print(f"{prefix}REMOVE   {dst} ({state})")
            if not dry_run and present:
                if dst.is_symlink():
                    dst.unlink()
                else:
                    shutil.rmtree(dst)
        elif action == "REMOVE_FILE":
            present = dst.exists() or dst.is_symlink()
            state = "PRESENT" if present else "ABSENT"
            print(f"{prefix}REMOVE   {dst} ({state})")
            if not dry_run and present:
                dst.unlink()


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Optional legacy Python fallback installer for ic-skills (prefer sh install.sh)."
    )
    parser.add_argument(
        "--target",
        default="all",
        help="Target agent(s): claude|cursor|cursor-skills|agents|dsh|opencode|all, or comma-separated list (default: all).",
    )
    parser.add_argument(
        "--skill",
        action="append",
        default=None,
        help="Install/uninstall only the specified skill name (repeatable).",
    )
    parser.add_argument(
        "--list",
        action="store_true",
        help="List all available skills with mode and file count, then exit.",
    )
    parser.add_argument(
        "--dest-root",
        default=None,
        help="Optional project root directory instead of user home (~).",
    )
    parser.add_argument("--dry-run", action="store_true", help="Preview actions without touching disk.")
    parser.add_argument("--uninstall", action="store_true", help="Remove installed skills.")
    args = parser.parse_args(argv)

    if args.list:
        print_skills_list()
        return 0

    try:
        targets = resolve_targets(args.target)
        skills_filter = validate_requested_skills(args.skill)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    dest_root = Path(args.dest_root).resolve() if args.dest_root else None
    ops = plan_operations(
        targets,
        dest_root=dest_root,
        uninstall=args.uninstall,
        skills_filter=skills_filter,
    )
    execute_operations(ops, dry_run=args.dry_run)

    verb = "uninstalled" if args.uninstall else "installed"
    mode = "planned (dry-run)" if args.dry_run else verb
    print(f"DONE: {len(ops)} item(s) {mode} for target(s): {', '.join(targets)}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
