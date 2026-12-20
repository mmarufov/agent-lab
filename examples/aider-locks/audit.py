"""Offline check for complete Aider bundles. Run: python3.12 audit.py BUNDLE_DIR"""

import argparse
import hashlib
import json
import math
import random
import tomllib
from pathlib import Path

ARMS = ("base", "candidate")
NOTICE = "# [download records omitted]"


def check(ok, message):
    if not ok:
        raise ValueError(message)


def inventory(case):
    source = case["source"]
    check(hashlib.sha256(source.encode()).hexdigest() == case["sourceHash"], "source hash")
    rows = source.removesuffix("\n").split("\n")
    body = []
    for n, row in enumerate(rows, 1):
        check(row.startswith(f"L{n:04d} "), f"bad row {n}")
        body.append(row.split(" ", 1)[1])
    names = body[0].removeprefix("# Inventory: ").split(", ")
    check(body[0].startswith("# Inventory: ") and len(set(names)) == len(names) == 3
          and all(names), "invalid inventory")
    packages = tomllib.loads("\n".join(body))["package"]
    headers = [i for i, line in enumerate(body) if line == "[[package]]"]
    versions, links, optional = {}, {}, set()
    for start, pkg in zip(headers, packages, strict=True):
        name = pkg["name"]
        if name in names:
            check(name not in versions and isinstance(pkg["version"], str), "ambiguous target")
            versions[name] = pkg["version"]
            links[name] = []
            for pos, key in enumerate(("name", "version"), start + 1):
                check(tomllib.loads(body[pos]) == {key: pkg[key]}, "misplaced package field")
                links[name].append(dict(line=pos + 1, quote=body[pos], toolId="lock"))

        # Only a complete assignment in this package's own table qualifies.
        # Parse each artifact value in isolation and match it to the full TOML.
        i = start + 1
        while i < len(body) and not body[i].startswith("["):
            key = body[i].partition(" = ")[0]
            if key in ("sdist", "wheels"):
                end = i + 1
                if body[i] == "wheels = [":
                    end = body.index("]", end) + 1
                field = tomllib.loads("\n".join(body[i:end]))
                check(field == {key: pkg[key]}, "unexpected artifact assignment")
                optional.update(range(i, end))
                i = end
            else:
                i += 1
    check(len(versions) >= 2, "too few present targets")
    refs = [ref for name in names for ref in links.get(name, [])]
    return rows, optional, [versions.get(name) for name in names], refs


def projection(sent, rows, optional):
    # Compare intact numbered rows, including blank lines and comments.
    i = 0
    for row in sent.removesuffix("\n").split("\n"):
        if row == NOTICE:
            check(i in optional, "misplaced omission notice")
            while i in optional:
                i += 1
        else:
            while i in optional and rows[i] != row:
                i += 1
            check(i < len(rows) and rows[i] == row, "unexpected attachment row")
            i += 1
    check(all(j in optional for j in range(i, len(rows))), "truncated attachment")


def score(attempt, arm, source, parsed):
    rows, optional, expected, refs = parsed
    check(attempt["status"] == "complete" and attempt["calls"] == 1, "incomplete attempt")
    tool, = attempt["tools"]
    sent = tool["sent"]
    check(tool["name"] == "attachment" and tool["id"] == "lock" and not tool["error"]
          and tool["args"] == {"file": "uv.lock"} and sent == tool["result"], "attachment")
    check(attempt["events"] in [["context lock", f"assistant {end}", "settled"]
                                for end in ("stop", "length")], "provider events")
    if arm == "base":
        check(sent == source, "stock attachment differs from source")
    else:
        projection(sent, rows, optional)
    answer = attempt["answer"]
    try:
        values = json.loads(answer)
    except (ValueError, RecursionError):
        values = None
    valid = (isinstance(values, list) and len(values) == 3
             and all(v is None or isinstance(v, str) for v in values))
    verified = valid and values == expected
    grade = attempt["grade"]
    check(grade["format"] is valid and grade["correct"] is verified
          and grade["citations"] is verified and attempt["verified"] is verified
          and grade["abstained"] is (not answer.strip())
          and grade["unsupported"] is (bool(answer.strip()) and not verified)
          and grade["refs"] == (refs if verified else [])
          and not (verified and "assistant length" in attempt["events"]), "grade or evidence")
    usage = attempt["usage"]
    tokens = sum(usage[k] for k in ("input", "output", "cacheRead", "cacheWrite"))
    check(tokens == usage["totalTokens"] and tokens > 0 and attempt["elapsedMs"] >= 0, "usage")
    positions = sum(a == b for a, b in zip(values, expected)) if valid else 0
    return int(verified), tokens, attempt["elapsedMs"], positions


def metrics(sample, trials):
    x, t, ms, _, y, u, ns, _ = map(sum, zip(*sample))
    return {
        "verifiedDeltaPoints": 100 * (y - x) / (len(sample) * trials),
        "tokenChangePct": 100 * (u / t - 1),
        "elapsedChangePct": 100 * (ns / ms - 1) if ms else None,
        "savingsPerVerifiedPct": 100 * (1 - u * x / (t * y)) if x and y else None,
    }


def bootstrap(cases, trials):
    # Paired resampling of whole cases keeps repeated trials together.
    rng = random.Random(4463)
    draws = [metrics(rng.choices(cases, k=len(cases)), trials) for _ in range(5000)]
    result = {}
    for key in draws[0]:
        vals = sorted(d[key] for d in draws if d[key] is not None)
        result[key] = ([vals[len(vals) // 40], vals[39 * len(vals) // 40]]
                       if len(cases) > 1 and len(vals) >= 4875 else None)
    return result


def audit(bundle):
    raw = (bundle / "comparison.json").read_bytes()
    check((bundle / "SHA256SUMS").read_text().split() ==
          [hashlib.sha256(raw).hexdigest(), "comparison.json"], "bundle checksum")
    data = json.loads(raw)
    base, candidate = [data[k]["manifest"] for k in ARMS]
    check(all(base[k] == candidate[k] for k in ("identity", "cases", "trials", "task"))
          and base["measurement"] == candidate["measurement"] == "provider", "unmatched runs")
    trials = base["trials"]
    cases = {c["id"]: c for c in base["cases"]}
    check(len(cases) == len(base["cases"]) == len({c["group"] for c in cases.values()}),
          "expected distinct independent cases")
    expected = {(cid, n) for cid in cases for n in range(1, trials + 1)}
    attempts = {}
    for arm in ARMS:
        run = data[arm]
        index = {(a["caseId"], a["trial"]): a for a in run["attempts"]}
        check(run["manifest"]["variant"] == arm and set(index) == expected
              and len(index) == len(run["attempts"]) == data["expected"], "trial coverage")
        attempts[arm] = index
    check(len(data["pairs"]) == len(expected) and
          {(p["caseId"], p["trial"]) for p in data["pairs"]} == expected, "pair coverage")
    for p in data["pairs"]:
        check(all(p[k] == attempts[k][p["caseId"], p["trial"]] for k in ARMS), "pair mismatch")

    counts = dict(wins=0, ties=0, losses=0)
    samples = []
    for cid, case in cases.items():
        parsed = inventory(case)
        pairs = []
        for n in range(1, trials + 1):
            try:
                a, b = [score(attempts[k][cid, n], k, case["source"], parsed) for k in ARMS]
            except ValueError as exc:
                raise ValueError(f"{cid} trial {n}: {exc}") from exc
            counts["ties" if a[0] == b[0] else "wins" if b[0] else "losses"] += 1
            pairs.append(a + b)
        samples.append(tuple(map(sum, zip(*pairs))))
    check(all(data[k] == v for k, v in counts.items()), "matched counts")
    report = dict(cases=len(cases), trialsPerCase=trials, **counts)
    for k, offset in zip(ARMS, (0, 4)):
        hits, tokens, ms, positions = list(map(sum, zip(*samples)))[offset:offset + 4]
        totals = dict(attempts=len(expected), verified=hits, tokens=tokens, elapsedMs=ms,
                      perVerified=tokens / hits if hits else None)
        check(all(data["totals"][k][f] == v for f, v in totals.items()), f"{k} totals")
        report[k] = dict(**totals, correctPositions=positions, positions=3 * len(expected))
    report.update(metrics(samples, trials), pairedCaseBootstrap95=bootstrap(samples, trials))
    savings = report["savingsPerVerifiedPct"]
    check((savings is None and data["savings"] is None) or
          (savings is not None and data["savings"] is not None
           and math.isclose(savings, data["savings"], abs_tol=1e-10)), "savings mismatch")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    print(json.dumps(audit(parser.parse_args().bundle), indent=2))
