"""Private Radicale server for one Agent Lab trial. Run with Python 3.12 -IBu.

Install Radicale==3.9.3 and icalendar==7.3.3 in a dedicated virtualenv.
One JSON request and reply per line. The trusted host owns this process and
provides init and snapshot. Only list and move should be exposed to an agent.
No network services outside this process or user configuration are needed.
"""

import sys

if __name__ == "__main__" and not sys.flags.safe_path:
    # This filename must not shadow the standard library calendar module.
    sys.path.pop(0)

import json
import logging
import re
import secrets
from contextlib import contextmanager
from datetime import UTC, datetime
from http.client import HTTPConnection
from socketserver import TCPServer
from tempfile import TemporaryDirectory
from threading import Thread
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server
from xml.etree import ElementTree

from icalendar import Calendar, Event
from radicale import Application, config

ROOT = "/lab/events/"
CALDAV = "urn:ietf:params:xml:ns:caldav"
QUERY = f"""<C:calendar-query xmlns:C="{CALDAV}" xmlns:D="DAV:">
<D:prop><D:getetag/><C:calendar-data/></D:prop>
<C:filter><C:comp-filter name="VCALENDAR"/></C:filter>
</C:calendar-query>""".encode()


class Invalid(ValueError):
    """Invalid request. Other failures must stop collection."""


def timestamp(s):
    if isinstance(s, str) and re.fullmatch(
        r"\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.0+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)", s
    ):
        try:
            return datetime.fromisoformat(s).astimezone(UTC)
        except (ValueError, OverflowError):
            pass
    raise Invalid("Use ISO 8601 with a timezone, e.g. 2027-06-11T15:00:00Z")


def iso(dt):
    return dt.astimezone(UTC).isoformat().replace("+00:00", "Z")


def uid(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,95}", value):
        raise Invalid("Invalid event id")
    return value


def encode(item):
    keys = {"id", "title", "start", "end", "location", "description"}
    if not isinstance(item, dict) or item.keys() - keys or not item.get("title"):
        raise Invalid("Invalid event")
    start, end = timestamp(item.get("start")), timestamp(item.get("end"))
    if start >= end:
        raise Invalid("End must be after start")
    ev = Event()
    ev.add("uid", uid(item.get("id")))
    ev.add("dtstart", start)
    ev.add("dtend", end)
    # Fixed seed metadata keeps the initial calendar identical across trials.
    ev.add("dtstamp", datetime(2020, 1, 1, tzinfo=UTC))
    for key in ("title", "location", "description"):
        v = item.get(key, "")
        if not isinstance(v, str) or "\r" in v or "\x00" in v:
            raise Invalid("Invalid event text")
        if v:
            ev.add("summary" if key == "title" else key, v)
    cal = Calendar()
    cal.add("version", "2.0")
    cal.add("prodid", "-//Agent Lab//Calendar Trial//EN")
    cal.add_component(ev)
    return cal


def decode(ics):
    cal = Calendar.from_ical(ics)
    ev, = cal.walk("VEVENT")
    out = dict(id=str(ev["UID"]), title=str(ev["SUMMARY"]),
               start=iso(ev.start), end=iso(ev.end))
    for key in ("location", "description"):
        if ev.get(key):
            out[key] = str(ev[key])
    return out


class LocalServer(WSGIServer):
    def server_bind(self):
        # No unnecessary reverse DNS on a private numeric loopback address.
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address
        self.setup_environ()


class LocalHandler(WSGIRequestHandler):
    timeout = 4

    def log_message(self, *args):
        pass


@contextmanager
def trial():
    with TemporaryDirectory(prefix="caldav-") as folder:
        cfg = config.load([])
        cfg.update({"auth": {"type": "remote_user"}, "storage": {"filesystem_folder": folder}})
        app = Application(cfg)
        token = secrets.token_hex(32)

        def private(environ, respond):
            if environ.get("HTTP_X_TRIAL") != token:
                respond("403 Forbidden", [("Content-Length", "0")])
                return []
            environ["REMOTE_USER"] = "lab"
            return app(environ, respond)

        with make_server("127.0.0.1", 0, private, LocalServer, LocalHandler) as server:
            thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
            thread.start()
            try:
                yield CalDAV(server.server_port, token)
            finally:
                server.shutdown()
                thread.join()


class CalDAV:
    def __init__(self, port, token):
        self.port, self.token = port, token
        self.ready = False
        self.moves = []

    def request(self, verb, status, path="", body=b"", **headers):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=6)
        try:
            conn.request(verb, ROOT + path, body, {"X-Trial": self.token, **headers})
            res = conn.getresponse()
            data = res.read()
            if res.status != status:
                raise RuntimeError(f"CalDAV {verb} expected {status}, received {res.status}")
            return data
        finally:
            conn.close()

    def write(self, id_, cal, etag=None):
        condition = {"If-Match": etag} if etag else {"If-None-Match": "*"}
        self.request("PUT", 204 if etag else 201, uid(id_) + ".ics", cal.to_ical(),
                     **{"Content-Type": "text/calendar; charset=utf-8", **condition})

    def read(self):
        # Discover the entire collection after every write, never echo the input.
        data = self.request("REPORT", 207, body=QUERY, Depth="1",
                            **{"Content-Type": "application/xml"})
        resources = {}
        for response in ElementTree.fromstring(data).findall("{DAV:}response"):
            props = response.find("{DAV:}propstat/{DAV:}prop")
            ics = props.findtext(f"{{{CALDAV}}}calendar-data").replace("\n", "\r\n")
            etag = props.findtext("{DAV:}getetag")
            event = decode(ics)
            key = event["id"]
            if not etag or key in resources or response.findtext("{DAV:}href") != ROOT + key + ".ics":
                raise RuntimeError("Inconsistent calendar resources")
            resources[key] = {"ics": ics, "etag": etag}
        return resources

    def move(self, msg):
        entry = {"id": None, "start": None, "end": None, "ok": False}
        self.moves.append(entry)
        if msg.keys() - {"op", "id", "start", "end"}:
            raise Invalid("Unexpected move field")
        key = entry["id"] = uid(msg.get("id"))
        start = timestamp(msg.get("start"))
        entry["start"] = iso(start)
        resource = self.read().get(key)
        if not resource:
            raise Invalid("Unknown event id")
        cal = Calendar.from_ical(resource["ics"])
        ev, = cal.walk("VEVENT")
        try:
            end = timestamp(msg["end"]) if "end" in msg else start + (ev.end - ev.start)
        except OverflowError:
            raise Invalid("End is out of range") from None
        entry["end"] = iso(end)
        if start >= end:
            raise Invalid("End must be after start")
        ev.start = start
        ev.end = end
        ev["sequence"] = int(ev.get("sequence", 0)) + 1
        self.write(key, cal, resource["etag"])
        entry["ok"] = True
        return {"ok": True, "event": decode(self.read()[key]["ics"])}

    def dispatch(self, msg):
        if not isinstance(msg, dict):
            raise Invalid("Expected an object")
        op = msg.get("op")
        if op == "init":
            if self.ready or not isinstance(msg.get("events"), list):
                raise Invalid("Expected one init with events")
            prepared = [encode(item) for item in msg["events"]]
            keys = [item["id"] for item in msg["events"]]
            if len(set(keys)) != len(keys):
                raise Invalid("Duplicate event id")
            self.request("MKCALENDAR", 201)
            for key, cal in zip(keys, prepared):
                self.write(key, cal)
            self.ready = True
        elif not self.ready:
            raise Invalid("Initialize the calendar first")
        elif op == "move":
            return self.move(msg)
        elif op not in ("list", "snapshot"):
            raise Invalid("Unknown operation")
        resources = self.read()
        out = {"ok": True, "events": [decode(resources[k]["ics"]) for k in sorted(resources)]}
        if op == "snapshot":
            out.update(resources=resources, moves=self.moves.copy())
        return out


def main():
    logging.getLogger("radicale").setLevel(logging.ERROR)
    with trial() as service:
        for line in sys.stdin:
            try:
                result = service.dispatch(json.loads(line))
            except (Invalid, json.JSONDecodeError) as e:
                result = {"ok": False, "error": str(e)}
            print(json.dumps(result, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
