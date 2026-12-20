"""Build cases and emit a local Agent Lab config for the Aider edit study."""
import argparse
import json
from pathlib import Path
import re

from corpus import build, download, write_json

HERE = Path(__file__).resolve().parent
TASK = ("Edit constraints.txt to pin its three existing dependencies to the exact locked "
        "versions in uv.lock. Match [[package]] entries by name. If a name has no entry, "
        "leave its current pin alone. Keep the comment, line order and formatting. "
        "Change only constraints.txt.")


def prepare(out, manifest):
    out.mkdir(mode=0o700, parents=True)
    rows = []
    for item in manifest:
        key = item["id"]
        if not re.fullmatch(r"final-\d\d", key):
            raise ValueError("Unexpected editing case ID")
        source, labels = build(key, download(item))
        (out / f"{key}.txt").write_bytes(source)
        write_json(out / f"{key}.json", labels)
        rows.append(dict(id=key, group=item["repo"], split="final",
                         source=f"{key}.txt", labels=f"{key}.json"))
    write_json(out / "index.json", rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cases", type=Path)
    parser.add_argument("venv", type=Path)
    parser.add_argument("--port", type=int, default=31439)
    parser.add_argument("--lock", help="Reviewed edit-policy.py SHA-256, required for final")
    parser.add_argument("--retry", action="store_true", help="Use the live no-op fallback and its separate split")
    args = parser.parse_args()
    root = args.cases.resolve()
    split, count = ("final", 16) if args.lock else ("dev", 8)
    if args.lock and not re.fullmatch("[a-f0-9]{64}", args.lock):
        parser.error("Expected a reviewed SHA-256")
    sources = "sources.json" if not args.lock else "edit-sources.json"
    if args.retry and args.lock:
        sources, count = "retry-sources.json", 12
    manifest = json.loads((HERE / sources).read_text())[:count]
    if args.lock and not root.exists():
        prepare(root, manifest)
    if not root.is_dir() or root.stat().st_mode & 0o077:
        parser.error("Use a private case directory from corpus.py, or a new directory for final")
    cases = [r for r in json.loads((root / "index.json").read_text()) if r["split"] == split]
    if len(cases) != count or len({r["group"].lower() for r in cases}) != count:
        parser.error("Expected distinct projects in this split")
    for case, pinned in zip(cases, manifest, strict=True):
        if case["id"] != pinned["id"] or case["group"] != pinned["repo"]:
            parser.error("Cases do not match pinned project order")
        case["group"] = case["id"]
    config = dict(version=1, measurement="provider", task=TASK, seed=4463,
                  base=str(HERE / "baseline.py"), candidate=str(HERE / "edit-policy.py"),
                  adapter=str(HERE / "edit-adapter.mjs"), verifier=str(HERE / "edit-grade.mjs"),
                  trials=3 if args.lock else 1, timeoutMs=180000, cases=cases,
                  settings=dict(venv=str(args.venv.resolve()), port=args.port),
                  hypothesis="Leave short references intact. Omit package downloads from uv.lock "
                             "at 5,000 bytes or more. Check the exact constraints.txt Aider saved.")
    if args.retry:
        config.update(adapter=str(HERE / "retry-adapter.mjs"), trials=2 if args.lock else 1)
        config["hypothesis"] += " Retry once using the full input only after a compressed no-op."
    if args.lock:
        config["lock"] = args.lock
    path = root / ("retry.json" if args.retry else "edit.json")
    with path.open("x") as handle:
        json.dump(config, handle, indent=2)
        handle.write("\n")
    print(path)


if __name__ == "__main__":
    main()
