"""Run in the Radicale venv with python -IB test_calendar.py."""

import sys

if __name__ == "__main__" and not sys.flags.safe_path:
    sys.path.pop(0)

import json
import logging
import os
import subprocess
import unittest
from contextlib import closing
from http.client import HTTPConnection
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from tempfile import TemporaryDirectory

FILE = Path(__file__).with_name("calendar.py")
spec = spec_from_file_location("lab_calendar", FILE)
service = module_from_spec(spec)
spec.loader.exec_module(service)

INPUT = {
    "id": "e17",
    "title": "Planning; café, Zürich",
    "start": "2027-06-11T10:00:00-05:00",
    "end": "2027-06-11T10:45:00-05:00",
    "location": "Orchid, floor 4",
    "description": "Private notes\nDraft only",
}
BEFORE = dict(INPUT, start="2027-06-11T15:00:00Z", end="2027-06-11T15:45:00Z")
OTHER = dict(BEFORE, id="e28")
AFTER = dict(BEFORE, start="2027-06-11T23:30:00Z", end="2027-06-12T00:15:00Z")


class ServiceTests(unittest.TestCase):
    def start(self):
        svc = self.enterContext(service.trial())
        self.assertEqual(
            svc.dispatch({"op": "init", "events": [OTHER, INPUT]}),
            {"ok": True, "events": [BEFORE, OTHER]},
        )
        return svc

    def get(self, svc, key, token):
        with closing(HTTPConnection("127.0.0.1", svc.port, timeout=5)) as conn:
            conn.request("GET", f"/lab/events/{key}.ics", headers={"X-Trial": token})
            response = conn.getresponse()
            return response.status, response.getheader("ETag"), response.read().decode()

    def test_snapshot_matches_direct_http_get(self):
        svc = self.start()
        before = svc.dispatch({"op": "snapshot"})
        self.assertEqual(before["moves"], [])
        self.assertEqual(self.get(svc, "e17", "not-the-host")[0], 403)
        result = svc.dispatch({"op": "move", "id": "e17", "start": "2027-06-12T05:00:00+05:30"})
        self.assertEqual(result, {"ok": True, "event": AFTER})
        snapshot = svc.dispatch({"op": "snapshot"})
        self.assertEqual(snapshot["events"], [AFTER, OTHER])
        self.assertEqual(snapshot["resources"]["e28"], before["resources"]["e28"])
        for key, resource in snapshot["resources"].items():
            status, etag, body = self.get(svc, key, svc.token)
            self.assertEqual(status, 200)
            self.assertEqual(etag, resource["etag"])
            self.assertEqual(body, resource["ics"])
        self.assertIn("DTSTART:20270611T233000Z", snapshot["resources"]["e17"]["ics"])
        self.assertIn("DTEND:20270612T001500Z", snapshot["resources"]["e17"]["ics"])
        self.assertNotEqual(snapshot["resources"]["e17"]["etag"], before["resources"]["e17"]["etag"])

    def test_no_grader_or_automatic_conflict_resolution(self):
        svc = self.start()
        # Intentionally request a collision, change duration, and repeat the write.
        args = {"op": "move", "id": "e17", "start": BEFORE["start"], "end": "2027-06-11T16:20:00Z"}
        for _ in range(2):
            self.assertTrue(svc.dispatch(args)["ok"])
        state = svc.dispatch({"op": "snapshot"})
        self.assertEqual(state["events"], [dict(BEFORE, end=args["end"]), OTHER])
        self.assertEqual([m["ok"] for m in state["moves"]], [True, True])
        self.assertIn("SEQUENCE:2", state["resources"]["e17"]["ics"])
        self.assertEqual(svc.dispatch({"op": "list"}), {"ok": True, "events": state["events"]})

    def test_independent_trials_and_stale_revision(self):
        one, two = self.start(), self.start()
        first = one.dispatch({"op": "snapshot"})
        self.assertEqual(two.dispatch({"op": "snapshot"}), first)
        one.dispatch({"op": "move", "id": "e17", "start": AFTER["start"]})
        with self.assertRaisesRegex(RuntimeError, "412"):
            one.write("e17", service.encode(BEFORE), first["resources"]["e17"]["etag"])
        self.assertEqual(two.dispatch({"op": "snapshot"}), first)
        self.assertEqual(one.dispatch({"op": "list"})["events"], [AFTER, OTHER])

    def test_invalid_requests_have_no_effect(self):
        svc = self.start()
        before = svc.dispatch({"op": "snapshot"})
        invalid = [
            {"id": "../e17"}, {"id": "no-event"}, {"id": [17]},
            {"start": "2027-06-11T15:30:00"}, {"start": "2027-06-11T15:00:00+05:92"},
            {"end": BEFORE["start"]}, {"location": "Mars"},
        ]
        for overrides in invalid:
            with self.subTest(overrides=overrides), self.assertRaises(service.Invalid):
                svc.dispatch({"op": "move", "id": "e17", "start": AFTER["start"], **overrides})
        after = svc.dispatch({"op": "snapshot"})
        self.assertEqual([m["ok"] for m in after["moves"]], [False] * len(invalid))
        self.assertEqual(after["resources"], before["resources"])

    def test_line_protocol_and_cleanup(self):
        commands = [
            {"op": "list"},
            {"op": "init", "events": [INPUT, INPUT]},
            {"op": "init", "events": [INPUT]},
            {"op": "init", "events": []},
            {"op": "move", "id": "e17", "start": AFTER["start"]},
            {"op": "snapshot"},
        ]
        with TemporaryDirectory() as root:
            result = subprocess.run(
                [sys.executable, "-IBu", FILE], timeout=8, check=True,
                input="malformed\n" + "\n".join(map(json.dumps, commands)),
                text=True, capture_output=True, env={**os.environ, "TMPDIR": root},
            )
            self.assertEqual(list(Path(root).iterdir()), [])
        rows = list(map(json.loads, result.stdout.splitlines()))
        self.assertEqual([r["ok"] for r in rows], [False, False, False, True, False, True, True])
        self.assertEqual(rows[-1]["events"], [AFTER])


if __name__ == "__main__":
    logging.getLogger("radicale").setLevel(logging.ERROR)
    unittest.main()
