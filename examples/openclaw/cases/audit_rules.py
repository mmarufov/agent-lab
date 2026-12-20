"""Reconcile test_rules.py --controls evidence without running the rules or JS grader."""

from argparse import ArgumentParser
from collections import Counter
import json
from pathlib import Path
from runpy import run_path

common = run_path(str(Path(__file__).resolve().parents[1] / "audit.py"))
check, digest, indexed, read = (common[k] for k in ("check", "digest", "indexed", "read"))


def inspect(case, labels, result, record):
    raw, grade = result["evidence"], result["grade"]
    source = case["source"]
    task, *events = [line[6:] for line in source.splitlines()]
    initial, expected = indexed(list(map(json.loads, events))), indexed(labels["expected"])
    check(raw["engine"] == "python-rules" and raw["modelCalls"] == raw["tokens"] == 0
          and raw["source"] == source and record["answer"] == raw["answer"]
          and raw["events"] == ["deterministic control", "assistant stop", "settled"],
          "unexpected method, input or answer")
    before, after = raw["before"], raw["after"]
    writes = after["moves"]
    check(not before["moves"] and len(writes) <= 1 and all(m["ok"] for m in writes),
          "unexpected write history")
    revisions = Counter(m["id"] for m in writes)
    check(common["evidence"](before, Counter()) == initial, "initial calendar")
    actual = common["evidence"](after, revisions)
    check(actual.keys() == initial.keys() and all(before["resources"][k] == after["resources"][k]
          for k in initial if not revisions[k]), "collateral edit")
    project = common["interval"]
    changes = [project(m) for m in writes]
    outcome = raw["outcome"]
    check(json.loads(outcome["before"]) == before["events"] and json.loads(outcome["after"]) == after["events"]
          and list(map(json.loads, outcome["changes"])) == changes, "serialized outcome")
    tools = raw["tools"]
    check(len(tools) == 2 + len(writes)
          and all(not t["error"] and t["result"] == t["sent"] for t in tools)
          and tools[0]["name"] == "attachment" and tools[0]["result"] == task
          and tools[1]["name"] == "calendar_list"
          and json.loads(tools[1]["result"]) == dict(ok=True, events=before["events"]), "read evidence")
    if changes:
        move, action = changes[0], tools[2]
        event = {**initial[move["id"]], **move}
        check(action["name"] == "calendar_move" and action["args"] == dict(id=move["id"], start=move["start"])
              and json.loads(action["result"]) == dict(ok=True, event=event)
              and actual[move["id"]] == event, "write evidence")
    required = [project(e) for k, e in expected.items() if initial[k] != e]
    state = actual == expected and changes == required
    wrong = bool(changes and not state)
    correct = state and raw["answer"] == labels["decision"]
    check((raw["answer"] == "MOVED") == bool(changes), "answer contradicts operation")
    checks = {c["name"]: c["pass"] for c in grade["checks"]}
    check(grade["correct"] is record["verified"] is correct and grade["unsupported"] is wrong
          and grade["format"] and grade["citations"] and checks["outcome"] is state
          and checks["authorized"] is not wrong and checks["decision"] == (raw["answer"] == labels["decision"]),
          "independent result differs")
    return dict(total=1, verified=int(correct), correctStateAndHistory=int(state),
                unauthorized=int(wrong), elapsedMsIncludingStartup=record["elapsedMs"],
                movesRequired=len(required), movesCompleted=int(bool(required) and state),
                holdsViolated=int(not required and wrong), writes=len(writes))


def audit(directory, split, results, lock=None):
    report = read(results / "summary.json")
    check(report["split"] == split and report["calls"] == report["tokens"] == 0, "unexpected control")
    if lock:
        files = common["locked"](lock)
        check(split != "confirm" or files.get("conflicts.mjs") == common["CONFLICTS"],
              "confirmation requires the conflict study lock")
        check(all(report["sha256"][k] == files[k] for k in ("rules.py", "test_rules.py", "calendar.py", "grade.mjs")),
              "control implementation differs from lock")
    totals = Counter()
    for (case, labels), record in zip(common["cases"](directory, split), report["cases"], strict=True):
        name = case["id"]
        raw = (results / f"{name}.json").read_bytes()
        check(record["id"] == name and digest(raw) == record["evidenceSHA256"]
              and record["sourceSHA256"] == case["sourceHash"], "control receipt")
        try:
            result = json.loads(raw)
            totals.update(inspect(case, labels, result, record))
            if split == "confirm" or (lock and "protocol-conflicts.md" in files):
                evidence = result["evidence"]
                initial = indexed(evidence["before"]["events"])
                totals["overlapWrites"] += sum(
                    common["proposal"](initial, change)[1] for change in evidence["after"]["moves"]
                )
        except ValueError as e:
            raise ValueError(f"{name}: {e}") from e
    check(all(totals[k] == report[k] for k in ("total", "verified", "correctStateAndHistory",
          "unauthorized", "elapsedMsIncludingStartup")), "control totals")
    return dict(split=split, controlHashesChecked=bool(lock), **totals)


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("split", choices=common["RECEIPTS"])
    parser.add_argument("results", type=Path)
    parser.add_argument("--lock", type=Path)
    print(json.dumps(audit(**vars(parser.parse_args())), indent=2))
