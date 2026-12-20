"""Run with python3.12 -IB cases/test_audit.py. Requires no provider or credentials."""

from collections import Counter
from copy import deepcopy
import json
from pathlib import Path
from runpy import run_path
import unittest


audit = run_path(str(Path(__file__).resolve().parents[1] / "audit.py"))


class EvidenceTests(unittest.TestCase):
    def test_raw_data(self):
        row = dict(id="sample", title="A, B", start="2027-01-01T10:00:00Z",
                   end="2027-01-01T10:30:00Z", location="Room 5")
        ics = "\r\n".join([
            "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Agent Lab//Calendar Trial//EN",
            "BEGIN:VEVENT", "UID:sample", "DTSTAMP:20200101T000000Z",
            "DTSTART:20270101T100000Z", "DTEND:20270101T103000Z", r"SUMMARY:A\, B",
            "LOCATION:Room 5", "SEQUENCE:1", "END:VEVENT", "END:VCALENDAR", "",
        ])
        record = dict(ics=ics, etag='"' + audit["digest"](ics.encode()) + '"')
        snapshot = dict(ok=True, events=[row], resources=dict(sample=record))
        evidence = audit["evidence"]
        self.assertEqual(evidence(snapshot, Counter(sample=1)), {"sample": row})
        with self.assertRaisesRegex(ValueError, "iCalendar"):
            evidence(snapshot, Counter(sample=2))
        row["location"] = "Room 6"
        with self.assertRaisesRegex(ValueError, "iCalendar"):
            evidence(snapshot, Counter(sample=1))
        record["ics"] = ics.replace("Room 5", "Room 6")
        with self.assertRaisesRegex(ValueError, "ETag"):
            evidence(snapshot, Counter(sample=1))

    def test_eager_calendar_only_allows_expected_tool_change(self):
        def request(system, tools):
            return dict(messages=[dict(role="system", content=system),
                                  dict(role="user", content="Request")],
                        tools=tools, temperature=0.2, seed=42)

        base = request("Calendar tools\n- calendar_list\n- calendar_move", ["list", "move"])
        candidate = request("Calendar tools\n- calendar_move", ["move"])
        pair = (base, {}, False), (candidate, {}, True)
        self.assertTrue(audit["matched"](*pair))
        for path, value in [("seed", 27), ("temperature", 0.9)]:
            changed = deepcopy(pair)
            changed[1][0][path] = value
            self.assertFalse(audit["matched"](*changed))
        for i in (0, 1):
            changed = deepcopy(pair)
            changed[1][0]["messages"][i]["content"] += " extra"
            self.assertFalse(audit["matched"](*changed))
        changed = deepcopy(pair)
        changed[1][1]["calendar"] = "other"
        self.assertFalse(audit["matched"](*changed))

    def test_usage_from_stream(self):
        usage = dict(input=7, cacheRead=3, output=1, cacheWrite=0, totalTokens=11)
        bill = dict(prompt_tokens=10, completion_tokens=1, total_tokens=11,
                    prompt_tokens_details=dict(cached_tokens=3))
        frame = dict(model="qwen3:latest", usage=bill,
                     choices=[dict(delta=dict(content="MOVED"), finish_reason="stop")])
        stream = "data: " + json.dumps(frame) + "\n\ndata: [DONE]"
        self.assertEqual(audit["provider"](stream, usage), ("stop", "MOVED", []))
        with self.assertRaisesRegex(ValueError, "incomplete"):
            audit["provider"](stream[:-1], usage)
        with self.assertRaisesRegex(ValueError, "usage"):
            audit["provider"](stream, {**usage, "cacheRead": 0})

    def test_repeat_trials_are_one_bootstrap_cluster(self):
        summary = audit["paired"]([1, 0, -1, 0, 0, 0], 3)
        self.assertEqual(summary["pairedCaseBootstrap95"], [0.0, 0.0])
        self.assertEqual((summary["wins"], summary["losses"], summary["ties"]), (1, 1, 4))


if __name__ == "__main__":
    unittest.main()
