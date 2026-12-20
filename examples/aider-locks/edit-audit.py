"""After verify-bundle, run python3.12 edit-audit.py BUNDLE_DIR on a complete edit run."""

import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import re
import tomllib

from audit import ARMS, NOTICE, bootstrap, check, inventory, metrics


def reference(case, candidate):
    rows, optional, versions, refs = inventory(case)
    body = [row.split(" ", 1)[1] for row in rows]
    names = body[0].removeprefix("# Inventory: ").split(", ")
    ending = "\n" if case["source"].endswith("\n") else ""
    raw = "\n".join(body[1:]) + ending
    mapping = list(range(2, len(body) + 1))
    original = tomllib.loads(raw)
    if candidate and len(raw.encode()) >= 5000 and original["version"] == 1:
        # The source map must account for every original row, including comments.
        reduced = []
        for n in mapping:
            if n - 1 not in optional:
                reduced.append(n)
            elif not reduced or reduced[-1] is not None:
                reduced.append(None)
        text = "\n".join(NOTICE if n is None else body[n - 1] for n in reduced) + ending
        for package in original["package"]:
            package.pop("wheels", None)
            package.pop("sdist", None)
        if len(text) < len(raw) and tomllib.loads(text) == original:
            raw, mapping = text, reduced

    def pins(values):
        return "# Runtime constraints\n" + "".join(
            f"{name}=={v if v is not None else '0.0.0'}\n" for name, v in zip(names, values)
        )

    return raw, mapping, pins([None] * 3), pins(versions), refs


def session(attempt, expected):
    raw, mapping, before, _, _ = expected
    check(isinstance(attempt["providerAnswer"], str)
          and attempt["events"] == ["context lock", "context before", "assistant stop", "settled"],
          "incomplete provider trace")
    lock, pins = attempt["tools"]
    for tool, ident, args, text in (
        (lock, "lock", dict(file="uv.lock", sourceLines=mapping), raw),
        (pins, "before", dict(file="constraints.txt"), before),
    ):
        check(tool["id"] == ident and tool["name"] == "attachment" and tool["error"] is False
              and tool["args"] == args and tool["sent"] == tool["result"] == text, ident)


def score(attempt, expected, full, totals, retry_mode):
    _, _, before, after, refs = expected
    retry = attempt.get("retry")
    first = retry["first"] if retry else attempt
    session(first, expected)
    required = retry_mode and expected[0] != full[0] and first["answer"] == before
    check(bool(retry) == required, "wrong retry decision")
    check(attempt["status"] == "complete" and attempt["calls"] == 1 + required, "calls")
    if retry:
        session(attempt, full)
        check(retry["reason"] == "unchanged" and retry["target"] == "constraints.txt"
              and first["calls"] == 1, "retry condition")
        for cost in (first["usage"], retry["lastUsage"]):
            parts = [cost[k] for k in ("input", "output", "cacheRead", "cacheWrite")]
            check(all(type(v) is int and v >= 0 for v in parts)
                  and sum(parts) == cost["totalTokens"] > 0, "retry usage")
        for k, value in attempt["usage"].items():
            check(value == first["usage"][k] + retry["lastUsage"][k], "total retry billing")
    # The raw model response may differ from what Aider actually wrote.
    answer = attempt["answer"]
    pattern = re.escape("# Runtime constraints\n") + "".join(
        re.escape(pin.removesuffix("0.0.0")) + "[A-Za-z0-9][A-Za-z0-9.!+_-]*\n"
        for pin in before.splitlines()[1:]
    )
    valid = re.fullmatch(pattern, answer) is not None
    hit = valid and answer == after
    unchanged = answer == before and not hit
    flags = dict(format=valid, correct=hit, citations=hit, abstained=unchanged,
                 unsupported=not hit and not unchanged)
    grade = attempt["grade"]
    check(all(grade[k] is v for k, v in flags.items()) and attempt["verified"] is hit
          and grade["refs"] == (refs if hit else [])
          and [(c["name"], c["pass"]) for c in grade["checks"]] ==
          [("format", valid), ("disk", hit), ("attachments", True)], "disk grade or links")
    usage = attempt["usage"]
    parts = [usage[k] for k in ("input", "output", "cacheRead", "cacheWrite")]
    tokens, ms = sum(parts), attempt["elapsedMs"]
    check(all(type(v) is int and v >= 0 for v in parts + [ms])
          and tokens == usage["totalTokens"] > 0, "usage or duration")
    totals.update(flags)
    totals.update(attempts=1, verified=int(hit), calls=attempt["calls"], tokens=tokens, elapsedMs=ms)
    positions = sum(x == y for x, y in zip(answer.splitlines()[1:], after.splitlines()[1:]))
    return int(hit), tokens, ms, positions if valid else 0


def audit(bundle):
    raw = (bundle / "comparison.json").read_bytes()
    check((bundle / "SHA256SUMS").read_text().split() ==
          [hashlib.sha256(raw).hexdigest(), "comparison.json"], "bundle checksum")
    data = json.loads(raw)
    base, candidate = [data[k]["manifest"] for k in ARMS]
    check(all(base[k] == candidate[k] for k in ("identity", "cases", "trials", "task"))
          and base["measurement"] == candidate["measurement"] == "provider", "unmatched runs")
    cases, trials = base["cases"], base["trials"]
    retry_mode = base["adapter"] == hashlib.sha256(
        Path(__file__).with_name("retry-adapter.mjs").read_bytes()).hexdigest()
    check(len({c["group"] for c in cases}) == len({c["id"] for c in cases}) == len(cases)
          and cases and trials > 0, "independent cases")
    pairs = {(p["caseId"], p["trial"]): p for p in data["pairs"]}
    check(len(pairs) == len(data["pairs"]) == data["expected"] == len(cases) * trials,
          "pair coverage")
    for arm in ARMS:
        run = data[arm]
        attempts = {(a["caseId"], a["trial"]): a for a in run["attempts"]}
        check(run["manifest"]["variant"] == arm and len(run["attempts"]) == len(pairs)
              and attempts == {key: p[arm] for key, p in pairs.items()}, "run/pair mismatch")

    totals = {k: Counter(tools=0, timeouts=0) for k in ARMS}
    counts = Counter(wins=0, ties=0, losses=0)
    samples = []
    for case in cases:
        expected = {k: reference(case, k == "candidate") for k in ARMS}
        group = []
        for n in range(1, trials + 1):
            pair = pairs[case["id"], n]
            try:
                a, b = [score(pair[k], expected[k], expected["base"], totals[k], retry_mode)
                        for k in ARMS]
            except ValueError as exc:
                raise ValueError(f"{case['id']} trial {n}: {exc}") from exc
            counts["ties" if a[0] == b[0] else "wins" if b[0] else "losses"] += 1
            group.append(a + b)
        samples.append(tuple(map(sum, zip(*group))))

    check(all(data[k] == v for k, v in counts.items()), "matched counts")
    report = dict(cases=len(cases), trialsPerCase=trials, **counts)
    if retry_mode:
        retried = [p["candidate"] for p in pairs.values() if "retry" in p["candidate"]]
        report.update(retries=len(retried), recovered=sum(a["verified"] for a in retried),
                      retryTokens=sum(a["retry"]["lastUsage"]["totalTokens"] for a in retried))
    for k, offset in zip(ARMS, (3, 7)):
        t = totals[k]
        t["perVerified"] = t["tokens"] / t["verified"] if t["verified"] else None
        check(dict(t) == data["totals"][k], f"{k} totals")
        report[k] = dict(t, correctPositions=sum(s[offset] for s in samples), positions=3 * len(pairs))
    report.update(metrics(samples, trials), pairedCaseBootstrap95=bootstrap(samples, trials))
    savings = report["savingsPerVerifiedPct"]
    check(data["savings"] is None if savings is None else
          math.isclose(savings, data["savings"], abs_tol=1e-10), "savings mismatch")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    print(json.dumps(audit(parser.parse_args().bundle), indent=2))
