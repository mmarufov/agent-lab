"""Rebuild the private Aider cases from public snapshots with Python 3.12.

Run with --out PATH outside any agent workspace. Expose only each source
file to the agent. Never copy the index or labels into its working directory.

Sampling used the first 100 GitHub code search results in relevance order
for filename:uv.lock size:5000..21000 then size:1200..4500. Filter metadata
to public non-forks, require exact basename and byte range, verify raw files
against the Git blob IDs, skip ineligible files and repeated repositories.
Take the first 18 and 6 eligible files respectively. Assign the first 6 and
2 to development and the rest to final, numbering longer cases first within
each split. Search rankings change, so replay uses the frozen manifest.
"""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import random
import re
import time
import tomllib
from urllib.parse import quote
from urllib.request import urlopen

MISSING = {"dev-02", "dev-07", "final-02", "final-06", "final-10", "final-13"}
POOL = "click flask httpx numpy pandas pytest requests rich sqlalchemy typer".split()
EXTRA = "django fastapi pillow transformers".split()


def normalize(name):
    return re.sub(r"[-_.]+", "-", name.lower())


def pins(data):
    text = data.decode("utf-8")
    lock = tomllib.loads(text)
    packages = lock.get("package")
    if not isinstance(packages, list) or not isinstance(lock.get("version"), int):
        raise ValueError("Expected uv lockfile")
    counts = Counter(normalize(p["name"]) for p in packages)
    lines = text.splitlines(keepends=True)
    starts = [i for i, line in enumerate(lines) if line.strip() == "[[package]]"]
    if len(starts) != len(packages):
        raise ValueError("Cannot map package tables to lines")
    eligible = {}
    for package, start, end in zip(packages, starts, starts[1:] + [len(lines)], strict=True):
        name = package["name"]
        version = package.get("version")
        if not (re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name)
                and counts[normalize(name)] == 1
                and package.get("source", {}).get("registry")
                and isinstance(version, str) and version):
            continue
        # Use only top-level fields of this package, before any subtable.
        fields = {}
        for i in range(start + 1, end):
            line = lines[i].strip()
            if line.startswith("["):
                break
            if line in (f'name = "{name}"', f'version = "{version}"'):
                fields[line.split()[0]] = i + 2  # 1-based plus inventory header
        if fields.keys() == {"name", "version"}:
            eligible[name] = dict(name=name, version=version,
                                  nameLine=fields["name"], versionLine=fields["version"])
    if len(eligible) < 3:
        raise ValueError("Fewer than three eligible pins")
    return lines, counts, eligible


def build(case_id, data):
    lines, counts, eligible = pins(data)
    rng = random.Random("lab-uv-01/" + case_id)
    names = rng.sample(sorted(eligible), 3)
    if case_id in MISSING:
        position = rng.randrange(3)
        absent = [n for n in POOL if n not in counts] or [n for n in EXTRA if n not in counts]
        names[position] = rng.choice(absent)
    labels = [eligible.get(n, dict(name=n, version=None, nameLine=None, versionLine=None))
              for n in names]
    header = f"L0001 # Inventory: {', '.join(names)}\n"
    source = header + "".join(f"L{i:04d} {line}" for i, line in enumerate(lines, 2))
    return source.encode("utf-8"), labels


def download(item):
    url = (f"https://raw.githubusercontent.com/{item['repo']}/{item['commit']}/"
           + quote(item["path"]))
    for attempt in range(3):
        try:
            with urlopen(url, timeout=30) as response:
                data = response.read(21001)
            break
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)
    if hashlib.sha256(data).hexdigest() != item["sha256"]:
        raise ValueError(f"Snapshot mismatch for {item['id']}")
    return data


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")


def main(out):
    manifest = json.loads(Path(__file__).with_name("sources.json").read_text("utf-8"))
    expected = [f"{split}-{n:02d}" for split, size in (("dev", 8), ("final", 16))
                for n in range(1, size + 1)]
    if ([item["id"] for item in manifest] != expected
            or len({item["repo"].lower() for item in manifest}) != len(expected)):
        raise ValueError("Expected 24 cases with distinct repositories")
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    if out.is_symlink() or out.stat().st_mode & 0o077:
        raise ValueError("Use a private output directory (mode 700)")
    index = []
    for item in manifest:
        case_id = item["id"]
        source, labels = build(case_id, download(item))
        source_path = f"{case_id}.txt"
        labels_path = f"{case_id}.json"
        (out / source_path).write_bytes(source)
        write_json(out / labels_path, labels)
        index.append(dict(id=case_id, group=item["repo"], split=case_id.split("-")[0],
                          source=source_path, labels=labels_path))
    write_json(out / "index.json", index)
    print(f"Built {len(index)} cases in {out}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    main(parser.parse_args().out)
