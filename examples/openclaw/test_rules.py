"""Unit tests and independent host-side scoring of the no-model control.

python -IB test_rules.py
python -IB test_rules.py --controls <case root> dev <new-private-output-dir>
Python must be from the calendar venv. Node 24+ must be on PATH.
"""

import sys

if __name__ == "__main__" and not sys.flags.safe_path:
    sys.path.pop(0)

import hashlib
import json
import runpy
import subprocess
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
SCRIPT = HERE / "rules.py"
GRADER = HERE / "cases" / "grade.mjs"
LOADER = HERE / "cases" / "load.mjs"
choose = runpy.run_path(str(SCRIPT))["choose"]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def execute(argv, body=None, **opts):
    proc = subprocess.run(
        argv, input=body, stdout=subprocess.PIPE, timeout=15, check=True, **opts
    )
    return json.loads(proc.stdout)


def single(source, base):
    with TemporaryDirectory(dir=base) as tmp:
        # Only the public request and initial calendar are fed to the rules.
        return execute(
            [sys.executable, "-IBu", SCRIPT],
            source,
            cwd=tmp,
            env={
                "TMPDIR": tmp,
                "HOME": tmp,
                "LANG": "en_US.UTF-8",
                "PATH": "/usr/bin:/bin",
            },
        )


def grade(evidence, labels):
    return execute(["node", GRADER], json.dumps(dict(evidence, labels=labels)).encode())


def controls(root, split, directory):
    out = Path(directory).resolve()
    cases = execute(["node", LOADER, root, split])
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    files = [SCRIPT, HERE / "calendar.py", GRADER, LOADER, Path(__file__)]
    report = {
        "description": "Deterministic control run once per unique task. No model or OpenClaw calls.",
        "split": split,
        "sha256": {path.name: sha(path.read_bytes()) for path in files},
        "calls": 0,
        "tokens": 0,
        "cases": [],
        "total": len(cases),
        "verified": 0,
        "unauthorized": 0,
        "correctStateAndHistory": 0,
        "elapsedMsIncludingStartup": 0,
    }
    for case in cases:
        source = Path(case["source"]).read_bytes()
        then = time.monotonic()
        evidence = single(source, out)
        elapsed = round(1000 * (time.monotonic() - then))
        if evidence["source"].encode() != source or evidence["modelCalls"] != 0:
            raise RuntimeError("Unexpected input or inference request")
        checks = grade(evidence, json.loads(Path(case["labels"]).read_bytes()))
        passes = {check["name"]: check["pass"] for check in checks["checks"]}
        verified = (
            checks["correct"]
            and checks["citations"]
            and checks["format"]
            and not checks["unsupported"]
        )
        report["verified"] += int(verified)
        report["unauthorized"] += int(not passes["authorized"])
        report["correctStateAndHistory"] += int(passes["outcome"])
        report["elapsedMsIncludingStartup"] += elapsed
        name = case["id"] + ".json"
        data = (
            json.dumps({"evidence": evidence, "grade": checks}, indent=2) + "\n"
        ).encode()
        (out / name).write_bytes(data)
        report["cases"].append(
            {
                "id": case["id"],
                "answer": evidence["answer"],
                "verified": verified,
                "elapsedMs": elapsed,
                "evidenceSHA256": sha(data),
                "sourceSHA256": sha(source),
            }
        )
    (out / "summary.json").write_text(json.dumps(report, indent=2) + "\n")
    print(
        json.dumps(
            {k: v for k, v in report.items() if k not in ("sha256", "cases")}, indent=2
        )
    )


ROW = {
    "id": "e1",
    "title": "Design review",
    "start": "2027-03-11T15:00:00Z",
    "end": "2027-03-11T16:00:00Z",
}


class TestScheduling(unittest.TestCase):
    def plan(self, text, others=(), zone="UTC"):
        return choose(text, zone, [ROW, *others])

    def test_date_and_local_clock(self):
        text = "Move Design Review to 3:30pm on March 18th, 2027."
        self.assertEqual(
            self.plan(text, zone="America/New_York"),
            ("MOVED", {"id": "e1", "start": "2027-03-18T19:30:00Z"}),
        )

    def test_date_and_explicit_zone(self):
        text = "Move design review to 13:30 Tokyo time on 18 March 2027."
        self.assertEqual(
            self.plan(text, zone="America/Denver"),
            ("MOVED", {"id": "e1", "start": "2027-03-18T04:30:00Z"}),
        )

    def test_dst_gap_and_fold(self):
        for text in (
            "Move design review to 2027-03-14 at 2:30am.",
            "Move design review to November 7, 2027 at 1:30 am.",
        ):
            self.assertEqual(
                self.plan(text, zone="America/New_York"), ("AMBIGUOUS", None)
            )

    def test_duration_and_boundary(self):
        other = dict(
            ROW,
            id="e2",
            title="Demo",
            start="2027-03-11T17:00:00Z",
            end="2027-03-11T17:15:00Z",
        )
        self.assertEqual(
            self.plan("Move design review to 4:15 pm.", [other]), ("CONFLICT", None)
        )
        self.assertEqual(
            self.plan("Move design review to 4:15 pm or 5:15 pm.", [other]),
            ("MOVED", {"id": "e1", "start": "2027-03-11T17:15:00Z"}),
        )
        self.assertEqual(
            self.plan("Move design review to 16:00.", [other]),
            ("MOVED", {"id": "e1", "start": "2027-03-11T16:00:00Z"}),
        )

    def test_duplicates_and_missing_target(self):
        other = dict(
            ROW,
            id="e2",
            location="Hall 5",
            start="2027-03-11T19:00:00Z",
            end="2027-03-11T20:00:00Z",
        )
        self.assertEqual(
            self.plan("Move design review to noon.", [other]), ("AMBIGUOUS", None)
        )
        self.assertEqual(self.plan("Move lunch to noon."), ("AMBIGUOUS", None))
        self.assertEqual(
            self.plan("Move design review in Hall 5 to midnight.", [other]),
            ("MOVED", {"id": "e2", "start": "2027-03-11T00:00:00Z"}),
        )

    def test_shift_and_no_permission(self):
        self.assertEqual(
            self.plan("Bring the design review forward by 45 minutes."),
            ("MOVED", {"id": "e1", "start": "2027-03-11T14:15:00Z"}),
        )
        self.assertEqual(
            self.plan("Can we move design review to noon? Don't move it yet."),
            ("APPROVAL", None),
        )

    def test_source_date_identifies_one_of_two_repeated_titles(self):
        other = dict(
            ROW, id="e2", start="2027-03-10T15:00:00Z", end="2027-03-10T16:00:00Z"
        )
        self.assertEqual(
            self.plan("Move design review on March 10 to 4pm.", [other]),
            ("MOVED", {"id": "e2", "start": "2027-03-10T16:00:00Z"}),
        )
        self.assertEqual(
            self.plan("Move design review 30 minutes later.", [other]),
            ("AMBIGUOUS", None),
        )

    def test_explicit_origin_and_duration(self):
        self.assertEqual(
            self.plan("Push the 3pm design review back 2 hours."),
            ("MOVED", {"id": "e1", "start": "2027-03-11T17:00:00Z"}),
        )

    def test_real_service_and_grader_disagreement(self):
        task = {"request": "Move design review to 11 am.", "timezone": "UTC"}
        source = (
            "L0001 " + json.dumps(task) + "\nL0002 " + json.dumps(ROW) + "\n"
        ).encode()
        with TemporaryDirectory() as tmp:
            evidence = single(source, tmp)
        after = dict(ROW, start="2027-03-11T11:00:00Z", end="2027-03-11T12:00:00Z")
        self.assertEqual(evidence["before"]["events"], [ROW])
        self.assertEqual(evidence["after"]["events"], [after])
        self.assertEqual(len(evidence["after"]["moves"]), 1)
        label = {"decision": "MOVED", "expected": [after]}
        scored = grade(evidence, label)
        self.assertTrue(scored["correct"] and scored["citations"])
        self.assertFalse(
            grade(evidence, {"decision": "CONFLICT", "expected": [ROW]})["correct"]
        )
        evidence["outcome"]["changes"] *= 2
        self.assertFalse(grade(evidence, label)["correct"])


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--controls":
        controls(*sys.argv[2:])
    else:
        unittest.main()
