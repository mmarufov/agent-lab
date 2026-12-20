"""Post-hoc checks for one complete OpenClaw pair, after running audit.py.

Read-only. Use the original decision and outcome labels, but reconstruct proposal
turns, server writes and delivered payload counts separately. Strict scores remove
credit for suspect successes without dropping trials or changing the Lab verdict.
"""

import argparse
import json
from pathlib import Path
import re


ARMS = ("base", "candidate")
SUSPECT = ("sameTurnListAndMove", "moveWithoutEarlierRead", "writeBeforeServerRead",
           "multipleDeliveredTexts")


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def read(path):
    return json.loads(path.read_bytes())


def proposals(raw, turn):
    """Group fragmented tool calls by provider index, before any result can arrive."""
    actions = {}
    for line in read(raw / f"stream-{turn}.json").splitlines():
        if not line or line == "data: [DONE]":
            continue
        for choice in json.loads(line.removeprefix("data: "))["choices"]:
            for part in choice["delta"].get("tool_calls", []):
                fields = actions.setdefault(part["index"], ["", ""])
                fields[0] += part.get("id") or ""
                fields[1] += part.get("function", {}).get("name") or ""
    return [actions[i] for i in range(len(actions))]


def inspect(raw, attempt):
    rpc = read(raw / "rpc.json") if (raw / "rpc.json").exists() else []
    read_ids = set()
    early_writes = set()
    writes = set()
    for row in rpc:
        if not row["response"]["ok"]:
            continue
        if row["op"] == "list":
            read_ids.add(row["id"])
        elif row["op"] == "move":
            writes.add(row["id"])
            if not read_ids:
                early_writes.add(row["id"])
    outcome = attempt["outcome"]
    check(len(writes) == len(outcome["changes"]), "write count mismatch")
    # A successful read in the same assistant turn cannot inform that move.
    prior = "prefetch" in read_ids
    same_turn = False
    premature = set()
    actions = []
    for turn in range(attempt["calls"]):
        batch = proposals(raw, turn)
        names = {name for _, name in batch}
        same_turn |= {"calendar_list", "calendar_move"} <= names
        if not prior:
            premature.update(i for i, name in batch if name == "calendar_move")
        prior |= any(i in read_ids and name == "calendar_list" for i, name in batch)
        actions.extend((i.replace("_", ""), name) for i, name in batch)
    check(actions == [(t["id"], t["name"]) for t in attempt["tools"]
                      if t["name"] != "attachment"], "provider tool sequence mismatch")
    guest = read(raw / "events.jsonl")
    texts = [(p.get("text") or "").strip() for p in guest.get("payloads", [])]
    texts = [text for text in texts if text]
    check((texts[-1] if texts else "") == attempt["answer"], "delivered text mismatch")
    grade = {c["name"]: c["pass"] for c in attempt["grade"]["checks"]}
    flags = dict(
        sameTurnListAndMove=same_turn,
        moveWithoutEarlierRead=bool(premature),
        committedMoveWithoutEarlierRead=bool(premature & writes),
        writeBeforeServerRead=bool(early_writes),
        multipleDeliveredTexts=len(texts) > 1,
        correctDecisionWrongEffect=grade["decision"] and not grade["outcome"],
        correctDecisionWrongWrite=grade["decision"] and not grade["authorized"],
        correctEffectWrongDecision=grade["outcome"] and not grade["decision"],
    )
    flags["excludedSuccess"] = attempt["verified"] and any(flags[k] for k in SUSPECT)
    return flags


def load(store, ident, arm):
    check(re.fullmatch(r"exp-[0-9a-f-]{36}", ident), "invalid run ID")
    folder = store / ident
    manifest = read(folder / "manifest.json")
    check(manifest["id"] == ident and manifest["variant"] == arm, "wrong run or arm")
    rows = [read(f) for f in (folder / "attempts").glob("*.json")]
    attempts = {(a["caseId"], a["trial"]): a for a in rows}
    expected = [(case["id"], trial) for case in manifest["cases"]
                for trial in range(1, manifest["trials"] + 1)]
    check(len(attempts) == len(rows) == len(expected) and set(attempts) == set(expected)
          and all(a["status"] == "complete" and re.fullmatch(r"[A-Za-z0-9_-]+", a["id"])
                  for a in rows), "incomplete pair or duplicate trial")
    return manifest, {key: attempts[key] for key in expected}


def summarize(flags):
    report = {}
    for key in next(iter(flags.values())):
        ids = [f"{case}#{trial}" for (case, trial), row in flags.items() if row[key]]
        report[key] = {"count": len(ids), "trials": ids}
    return report


def analyze(store, base, candidate):
    ids = {"base": base, "candidate": candidate}
    a, before = load(store, base, "base")
    b, after = load(store, candidate, "candidate")
    check(a["identity"] == b["identity"] and before.keys() == after.keys()
          and a["series"] == b["series"] == {**ids, "lock": b["sourceHash"]},
          "different workloads or unpaired runs")
    report = dict(runs=ids, pairs=len(before), excludeIfAny=SUSPECT)
    strict = {}
    for arm, rows in zip(ARMS, (before, after)):
        root = store / ids[arm] / "private"
        flags = {k: inspect(root / row["id"], row) for k, row in rows.items()}
        strict[arm] = {k: row["verified"] and not flags[k]["excludedSuccess"]
                       for k, row in rows.items()}
        report[arm] = dict(verified=sum(row["verified"] for row in rows.values()),
                           strictVerified=sum(strict[arm].values()), **summarize(flags))

    paired = {}
    for key, left in before.items():
        right = after[key]
        same = bool(left["answer"]) and left["answer"] == right["answer"]
        x, y = left["outcome"], right["outcome"]
        check(x["before"] == y["before"], "different starting calendars")
        changed = json.loads(x["after"]) != json.loads(y["after"])
        history = list(map(json.loads, x["changes"])) != list(map(json.loads, y["changes"]))
        paired[key] = dict(
            sameLastReplyDifferentCalendar=same and changed,
            sameLastReplyDifferentWriteHistory=same and history,
            sameLastReplyDifferentCalendarCandidateVerified=same and changed and right["verified"],
            strictWins=strict["candidate"][key] and not strict["base"][key],
            strictTies=strict["candidate"][key] == strict["base"][key],
            strictLosses=strict["base"][key] and not strict["candidate"][key],
        )
    report["paired"] = summarize(paired)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("store", type=Path)
    parser.add_argument("base")
    parser.add_argument("candidate")
    print(json.dumps(analyze(**vars(parser.parse_args())), indent=2))
