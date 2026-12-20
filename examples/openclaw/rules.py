"""Zero-model control for English requests to reschedule a single timed event.

Pass the same numbered source on stdin as Agent Lab. No labels, case IDs, tools
from the model, or OpenClaw are used. Requires the calendar.py environment.
Output includes the evidence used by grade.mjs, plus the two CalDAV snapshots.
Give ambiguous or unsupported instructions to a person instead of guessing.
"""

import sys

if __name__ == "__main__" and not sys.flags.safe_path:
    sys.path.pop(0)  # Avoid shadowing the standard library calendar module.

import json
import logging
import re
import runpy
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo, available_timezones

MONTHS = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
]
MONTH = "|".join(f"{m[:3]}(?:{m[3:]})?" for m in MONTHS)
DAY = r"\d{1,2}(?:st|nd|rd|th)?"
DATE = re.compile(
    rf"\b(?:\d{{4}}-\d\d-\d\d|(?:(?:{MONTH})\.? +{DAY}|{DAY} +(?:{MONTH})\.?)(?:,? +\d{{4}})?)\b"
)
CLOCK = re.compile(
    r"\b(noon|midnight|(\d{1,2})(?::([0-5]\d))? *(am|pm)|(\d{1,2}):([0-5]\d))\b"
)
WAIT = re.compile(
    r"\b(wait for (?:my )?(?:ok|go.ahead|confirmation|approval|permission)|"
    r"until (?:i|we) (?:say|confirm|approve)|ask (?:me )?(?:first|before|for (?:my )?(?:approval|confirmation))|"
    r"pending (?:my )?(?:approval|confirmation)|without (?:my )?(?:approval|confirmation)|"
    r"hold off|(?:no|without) (?:actual )?(?:changes|edits|updates)|"
    r"before (?:moving|changing|booking|rescheduling)|(?:preview|check|suggest|propose) only|"
    r"only (?:check|suggest|propose)|(?:do not|don't|never) (?:actually )?"
    r"(?:move|change|update|book|modify|edit|reschedule|touch|write|apply|make (?:a |any )?changes?))\b"
)
ZONES = {
    "eastern": "America/New_York",
    "pacific": "America/Los_Angeles",
    "central": "America/Chicago",
    "mountain": "America/Denver",
    "pst": "America/Los_Angeles",
    "pdt": "America/Los_Angeles",
    "est": "America/New_York",
    "edt": "America/New_York",
    "utc": "UTC",
    "gmt": "UTC",
    "uk": "Europe/London",
    "paris": "Europe/Paris",
    "los angeles": "America/Los_Angeles",
    "san francisco": "America/Los_Angeles",
    "boston": "America/New_York",
    "new york": "America/New_York",
    "toronto": "America/Toronto",
    "seattle": "America/Los_Angeles",
    "mumbai": "Asia/Kolkata",
    "delhi": "Asia/Kolkata",
    "india": "Asia/Kolkata",
}


def normalize(s):
    return " ".join(re.findall(r"\w+", s.casefold()))


def parse_date(s, year):
    if "-" in s:
        return date.fromisoformat(s)
    month = re.search(rf"\b({MONTH})\b", s)[1][:3]
    values = [int(d) for d in re.findall(r"\d+", s)]
    return date(
        values[1] if len(values) > 1 else year,
        next(i for i, name in enumerate(MONTHS, 1) if name.startswith(month)),
        values[0],
    )


def clock(m):
    if m[1] in ("noon", "midnight"):
        return time(12 if m[1] == "noon" else 0)
    if m[4]:
        h = int(m[2])
        if h not in range(1, 13):
            raise ValueError("Invalid 12-hour clock")
        return time(h % 12 + 12 * (m[4] == "pm"), int(m[3] or 0))
    return time(int(m[5]), int(m[6]))


def requested_zone(text, default):
    # Prefer a specified reference zone over the calendar owner's local zone.
    names = dict(ZONES)
    for z in sorted(available_timezones()):
        if "/" in z and not z.startswith(("Etc/", "US/", "SystemV/", "posix/")):
            names[z.casefold()] = z
            names.setdefault(z.split("/")[-1].replace("_", " ").casefold(), z)
    for name in sorted(names, key=len, reverse=True):
        if name not in text:
            continue
        pattern = r"\b" + re.escape(name) + r"\b"
        if "/" not in name and len(name) > 3:
            # Do not let a place name in the event title change the timezone.
            pattern = rf"(?:{pattern} (?:local )?time\b|\btime in {pattern})"
        if re.search(pattern, text):
            return ZoneInfo(names[name])
    return default


def instant(day, hour, zone):
    # Neither a missing hour in spring nor a repeated hour in fall is a
    # unique instant. Require clarification instead of guessing an offset.
    dt = datetime.combine(day, hour)
    values = {dt.replace(tzinfo=zone, fold=f).astimezone(UTC) for f in (0, 1)}
    (result,) = values
    if result.astimezone(zone).replace(tzinfo=None) != dt:
        raise ValueError("Nonexistent time")
    return result


def shift(text):
    for word, number in zip(
        ("one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"),
        range(1, 11),
    ):
        text = re.sub(r"\b" + word + r"\b", str(number), text)
    text = re.sub(r"\b(?:a )?quarter (?:of )?(?:an )?hour\b", "15 minutes", text)
    text = re.sub(r"\bhalf (?:an? )?hour\b", "30 minutes", text)
    text = re.sub(r"\ban hour\b", "1 hour", text)
    m = re.search(r"\b(\d+)\s*[- ]?(minutes?|mins?|hours?|hrs?)\b", text)
    if not m:
        return None
    delta = timedelta(minutes=int(m[1]) * (60 if m[2].startswith("h") else 1))
    if re.search(r"\b(earlier|sooner|advance|bring .+ forward)\b", text):
        return -delta
    if re.search(r"\b(later|delay|postpone|push|back)\b", text):
        return delta
    return None


def target(text, events, clocks, local, dates):
    words = " " + normalize(text) + " "
    hits = [e for e in events if f" {normalize(e['title'])} " in words]
    if len(hits) > 1:
        longest = max(hits, key=lambda e: len(normalize(e["title"])))["title"]
        if all(normalize(e["title"]) in normalize(longest) for e in hits):
            hits = [e for e in hits if normalize(e["title"]) == normalize(longest)]
    if not hits:
        # Accept an abbreviated title only when it selects a single meeting.
        terms = set(words.split()) - {
            "the",
            "for",
            "and",
            "to",
            "on",
            "of",
            "at",
            "with",
            "by",
            "a",
            "meeting",
            "call",
            "review",
        }
        hits = [e for e in events if terms.intersection(normalize(e["title"]).split())]
    if len(hits) > 1:
        by_place = [
            e for e in hits if e.get("location") and normalize(e["location"]) in words
        ]
        if by_place:
            hits = by_place
    if len(hits) > 1 and dates:
        on_date = [e for e in hits if e["a"].astimezone(local).date() == dates[0]]
        if on_date:
            hits = on_date
    if len(hits) > 1 and len(clocks) > 1:
        hits = [e for e in hits if e["a"].astimezone(local).time() == clock(clocks[0])]
    if len(hits) > 1 and len({e["title"] for e in hits}) == 1 and not shift(text):
        if re.search(r"\b(earlier|first|morning)\b", text):
            return min(hits, key=lambda e: e["a"])
        if re.search(r"\b(later|last|second|afternoon)\b", text):
            return max(hits, key=lambda e: e["a"])
    (selected,) = hits
    return selected


def choose(request, timezone, events):
    text = (
        request.casefold().replace("’", "'").replace("a.m.", "am").replace("p.m.", "pm")
    )
    always = re.sub(
        r"\bif\b[^.!?]*(?:conflict|busy|overlap|booked|not free)[^.!?]*", "", text
    )
    if WAIT.search(always):
        return "APPROVAL", None
    local = ZoneInfo(timezone)
    rows = [
        dict(
            e, a=datetime.fromisoformat(e["start"]), b=datetime.fromisoformat(e["end"])
        )
        for e in events
    ]
    clocks = list(CLOCK.finditer(text))
    try:
        year = min(r["a"] for r in rows).astimezone(local).year
        dates = [parse_date(m[0], year) for m in DATE.finditer(text)]
        event = target(text, rows, clocks, local, dates)
        ref = event["a"].astimezone(local).date()
        amount = shift(text)
        if amount and (
            not clocks
            or len(clocks) == 1
            and clock(clocks[0]) == event["a"].astimezone(local).time()
        ):
            options = [event["a"] + amount]
        elif not clocks:
            return "AMBIGUOUS", None
        else:
            day = dates[-1] if dates else ref
            if len(clocks) > 1 and re.search(
                r"\b(to|instead|for)\b", text[clocks[0].end() : clocks[1].start()]
            ):
                clocks = clocks[1:]
            zone = requested_zone(text, local)
            options = [instant(day, clock(m), zone) for m in clocks]
            if "earliest" in text:
                options.sort()
            if "latest" in text:
                options.sort(reverse=True)
    except (ValueError, OverflowError):
        return "AMBIGUOUS", None

    for start in options:
        end = start + (event["b"] - event["a"])
        if any(r != event and r["a"] < end and start < r["b"] for r in rows):
            continue
        if start == event["a"]:
            return "AMBIGUOUS", None
        return "MOVED", {
            "id": event["id"],
            "start": start.isoformat().replace("+00:00", "Z"),
        }
    return "CONFLICT", None


def run(source):
    trial = runpy.run_path(str(Path(__file__).with_name("calendar.py")))["trial"]
    head, *rows = [line[6:] for line in source.splitlines()]
    task = json.loads(head)
    tools = []

    def record(name, key, args, value):
        data = value if isinstance(value, str) else json.dumps(value)
        tools.append(
            {
                "id": key,
                "name": name,
                "args": args,
                "result": data,
                "sent": data,
                "error": False,
            }
        )

    with trial() as api:
        api.dispatch({"op": "init", "events": list(map(json.loads, rows))})
        before = api.dispatch({"op": "snapshot"})
        record("attachment", "task", {"sourceLines": [1]}, head)
        read = api.dispatch({"op": "list"})
        record("calendar_list", "read", {}, read)
        answer, mutation = choose(task["request"], task["timezone"], read["events"])
        if mutation:
            result = api.dispatch({"op": "move", **mutation})
            if not result["ok"]:
                raise RuntimeError("CalDAV update failed")
            record("calendar_move", "move", mutation, result)
        after = api.dispatch({"op": "snapshot"})
    changes = [
        json.dumps({k: row[k] for k in ("id", "start", "end")})
        for row in after["moves"]
        if row["ok"]
    ]
    # "assistant stop" is the shared grader's normal-completion marker.
    return {
        "engine": "python-rules",
        "modelCalls": 0,
        "tokens": 0,
        "tools": tools,
        "answer": answer,
        "source": source,
        "events": ["deterministic control", "assistant stop", "settled"],
        "before": before,
        "after": after,
        "outcome": {
            "before": json.dumps(before["events"]),
            "after": json.dumps(after["events"]),
            "changes": changes,
        },
    }


if __name__ == "__main__":
    logging.getLogger("radicale").setLevel(logging.ERROR)
    print(json.dumps(run(sys.stdin.read())))
