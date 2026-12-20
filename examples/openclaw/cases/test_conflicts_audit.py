"""Synthetic checks for the independent single-invariant verifier. No case pack required."""

from copy import deepcopy
import json
from pathlib import Path
from runpy import run_path
import unittest


audit = run_path(str(Path(__file__).resolve().parents[1] / "audit.py"))
collisions = audit["collisions"]
proposal = audit["proposal"]


def stamp(value):
    return f"2027-01-01T{value}:00Z"


def row(key, start, end):
    return dict(id=key, title=key, start=stamp(start), end=stamp(end))


def tool(name, args, result, sent=None):
    return dict(name=name, args=args, result=json.dumps(result),
                sent=json.dumps(result if sent is None else sent), error=not result["ok"])


class ReplayTests(unittest.TestCase):
    def setUp(self):
        self.target = row("a", "09:00", "09:40")
        self.other = row("b", "11:00", "11:25")
        self.events = dict(a=self.target, b=self.other)
        before = [self.target, self.other]
        response = dict(ok=True, events=before)
        display = dict(ok=True, timezone="UTC", events=[
            {**r, "start": r["start"].replace("Z", "+00:00"), "end": r["end"].replace("Z", "+00:00")}
            for r in before
        ])
        self.tools = [dict(name="attachment"), tool("calendar_list", {}, response, display)]
        self.changes = []
        self.final = deepcopy(self.events)

    def replay(self, arm="candidate"):
        values = dict(changes=self.changes, after=json.dumps(list(self.final.values())))
        return collisions(dict(outcome=values, tools=self.tools), self.events, "UTC", arm)

    def refuse(self, value):
        args = dict(id="a", start=value)
        self.tools.append(tool("calendar_move", args, dict(ok=False, status="CONFLICT")))

    def write(self, key, start, end):
        event = row(key, start, end)
        self.tools.append(tool("calendar_move", dict(id=key, start=stamp(start)),
                               dict(ok=True, event=event)))
        self.changes.append(json.dumps(audit["interval"](event)))
        self.final[key] = event

    def test_touching_endpoints_and_original_event_are_free(self):
        for start in ["09:15", "10:20", "11:25"]:
            _, busy = proposal(self.events, dict(id="a", start=stamp(start)))
            self.assertFalse(busy)
        for start in ["10:21", "10:50", "11:00", "11:24"]:
            _, busy = proposal(self.events, dict(id="a", start=stamp(start)))
            self.assertTrue(busy)

    def test_partial_overlaps_count_at_the_instant_of_writing(self):
        self.write("a", "10:50", "11:30")
        self.write("a", "09:00", "09:40")
        stats, committed, refused = self.replay("base")
        self.assertEqual(stats["overlapWrites"], 1)
        self.assertEqual(committed.total(), 1)
        self.assertFalse(refused)

    def test_retry_refusals_and_exact_matches(self):
        self.write("a", "10:50", "11:30")
        _, base, _ = self.replay("base")
        self.setUp()
        self.refuse("2027-01-01T05:50:00-05:00")
        self.refuse(stamp("10:50"))
        self.write("a", "11:25", "12:05")
        stats, committed, refused = self.replay()
        self.assertEqual(stats["trialsWithRefusal"], 1)
        self.assertEqual(stats["refusedOverlaps"], 2)
        self.assertEqual(stats["writesAfterRefusal"], 1)
        self.assertFalse(committed)
        self.assertEqual((base & refused).total(), 1)

    def test_recompute_after_prior_write(self):
        self.write("b", "12:00", "12:25")
        self.refuse(stamp("11:50"))
        self.write("a", "10:50", "11:30")
        stats, _, _ = self.replay()
        self.assertEqual(stats["overlapWrites"], 0)
        self.assertEqual(stats["refusedOverlaps"], 1)

    def test_false_or_unsupported_conflict_is_rejected(self):
        for value in [stamp("10:20"), stamp("11:25"), "2027-01-01T11:00:00", "invalid"]:
            self.refuse(value)
            with self.assertRaisesRegex(ValueError, "unsupported conflict"):
                self.replay()
            self.tools.pop()
        self.refuse(stamp("10:50"))
        with self.assertRaisesRegex(ValueError, "unsupported conflict"):
            self.replay("base")

    def test_read_and_write_must_match_host_state(self):
        self.write("a", "11:30", "12:10")
        self.tools[-1]["args"]["start"] = stamp("10:50")
        with self.assertRaisesRegex(ValueError, "committed interval"):
            self.replay()
        self.tools[1]["sent"] = self.tools[1]["sent"].replace("11:25", "11:30")
        with self.assertRaisesRegex(ValueError, "localized display"):
            self.replay()
        self.tools[1]["name"] = "attachment"
        with self.assertRaisesRegex(ValueError, "unexpected attachment"):
            self.replay()

    def test_reverted_or_unreported_server_writes_cannot_hide(self):
        self.refuse(stamp("10:50"))
        self.changes.append(json.dumps(audit["interval"](row("a", "10:50", "11:30"))))
        with self.assertRaisesRegex(ValueError, "unaccounted calendar"):
            self.replay()


if __name__ == "__main__":
    unittest.main()
