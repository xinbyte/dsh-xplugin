#!/usr/bin/env python3
"""SHA-256 input fingerprinting and read-only integrity verification.

Used by read-only review skills (fe-lint-gate, fe-synth-readiness,
fe-cdc-rdc-review, fe-review-handoff) to prove user RTL/SDC/waiver files
were never modified during analysis.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence

CHUNK_SIZE = 65536


@dataclass(frozen=True)
class IntegrityDiff:
    unchanged: bool
    modified: List[str]
    added: List[str]
    removed: List[str]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(CHUNK_SIZE)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def expand_filelist(filelist_path: Path) -> List[Path]:
    """Expand a simple .f filelist (ignores comments and tool flags like +incdir+)."""
    base_dir = filelist_path.parent.resolve()
    files: List[Path] = []
    for raw_line in filelist_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.split("//", 1)[0].split("#", 1)[0].strip()
        if not line or line.startswith(("-", "+")):
            continue
        p = Path(line)
        if not p.is_absolute():
            p = (base_dir / p).resolve()
        if p.is_file():
            files.append(p)
    return files


def snapshot_paths(paths: Iterable[Path], base_dir: Optional[Path] = None) -> Dict[str, str]:
    """Compute sorted mapping of canonical path -> SHA-256 hex digest."""
    root = base_dir.resolve() if base_dir else None
    hashes: Dict[str, str] = {}
    for raw in paths:
        p = raw.resolve()
        if p.is_dir():
            for child in sorted(p.rglob("*")):
                if child.is_file():
                    key = child.relative_to(root).as_posix() if root and child.is_relative_to(root) else child.as_posix()
                    hashes[key] = sha256_file(child)
        elif p.is_file():
            key = p.relative_to(root).as_posix() if root and p.is_relative_to(root) else p.as_posix()
            hashes[key] = sha256_file(p)
    return dict(sorted(hashes.items()))


def combined_digest(file_hashes: Dict[str, str]) -> str:
    h = hashlib.sha256()
    for rel, digest in sorted(file_hashes.items()):
        h.update(rel.encode("utf-8"))
        h.update(b":")
        h.update(digest.encode("ascii"))
        h.update(b"\n")
    return h.hexdigest()


def diff_snapshots(before: Dict[str, str], after: Dict[str, str]) -> IntegrityDiff:
    modified = sorted(k for k in before.keys() & after.keys() if before[k] != after[k])
    added = sorted(after.keys() - before.keys())
    removed = sorted(before.keys() - after.keys())
    return IntegrityDiff(
        unchanged=not (modified or added or removed),
        modified=modified,
        added=added,
        removed=removed,
    )


def save_snapshot(path: Path, file_hashes: Dict[str, str]) -> None:
    payload = {
        "schema_version": 1,
        "combined_sha256": combined_digest(file_hashes),
        "file_count": len(file_hashes),
        "files": file_hashes,
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def load_snapshot(path: Path) -> Dict[str, str]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    files = payload.get("files", {})
    if not isinstance(files, dict):
        raise ValueError(f"Invalid snapshot format in {path}")
    return {str(k): str(v) for k, v in files.items()}


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Compute and verify SHA-256 input fingerprints.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_snap = sub.add_parser("snapshot", help="Write SHA-256 snapshot JSON.")
    p_snap.add_argument("inputs", nargs="+", help="Files, directories, or .f filelists.")
    p_snap.add_argument("--out", required=True, help="Output snapshot JSON path.")
    p_snap.add_argument("--base-dir", default=None, help="Optional base dir for relative keys.")

    p_ver = sub.add_parser("verify", help="Verify current files match a previous snapshot.")
    p_ver.add_argument("snapshot", help="Previous snapshot JSON path.")
    p_ver.add_argument("inputs", nargs="+", help="Current files/dirs to check.")
    p_ver.add_argument("--base-dir", default=None, help="Optional base dir for relative keys.")

    args = parser.parse_args(argv)
    expanded: List[Path] = []
    for item in args.inputs:
        p = Path(item)
        if p.suffix == ".f" and p.is_file():
            expanded.extend(expand_filelist(p))
        else:
            expanded.append(p)

    base = Path(args.base_dir) if args.base_dir else None
    current = snapshot_paths(expanded, base_dir=base)

    if args.cmd == "snapshot":
        save_snapshot(Path(args.out), current)
        print(f"SNAPSHOT SAVED: {len(current)} file(s), sha256={combined_digest(current)[:16]}")
        return 0

    before = load_snapshot(Path(args.snapshot))
    diff = diff_snapshots(before, current)
    print(json.dumps(asdict(diff), indent=2, ensure_ascii=False))
    return 0 if diff.unchanged else 2


if __name__ == "__main__":
    raise SystemExit(main())
