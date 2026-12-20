"""Prepare a read-only uv.lock reference for version questions, never installation."""
import re
import sys
import tomllib

NOTICE = "# [download records omitted]\n"


def compact(text):
    # Support an ordinary lockfile or the exact same lines numbered by Agent Lab.
    rows = text.splitlines(keepends=True)
    numbered = text.startswith("L0001 ")
    if numbered and any(not row.startswith(f"L{i:04d} ") for i, row in enumerate(rows, 1)):
        return text
    body = [row.split(" ", 1)[1] if numbered else row for row in rows]
    try:
        expected = tomllib.loads("".join(body))
        packages = expected.get("package")
        if expected.get("version") != 1 or not isinstance(packages, list):
            return text
        for package in packages:
            if not isinstance(package, dict) or not isinstance(package.get("name"), str):
                return text
            package.pop("wheels", None)
            package.pop("sdist", None)

        out, check = [], []
        in_package = False
        i = 0
        while i < len(rows):
            line = body[i].rstrip("\r\n")
            if line.startswith("["):
                in_package = line == "[[package]]"
            if in_package and (re.fullmatch(r"sdist = \{.*\}", line)
                               or re.fullmatch(r"wheels = \[.*\]", line)
                               or line == "wheels = ["):
                if line == "wheels = [":
                    i += 1
                    while i < len(rows) and body[i].lstrip().startswith("{"):
                        i += 1
                    if i >= len(rows) or body[i].rstrip("\r\n") != "]":
                        return text
                if not out or out[-1] != NOTICE:
                    out.append(NOTICE)
            else:
                out.append(rows[i])
                check.append(body[i])
            i += 1

        # A new uv layout or unexpected TOML must never silently hide other data.
        if tomllib.loads("".join(check)) != expected:
            return text
        result = "".join(out)
        return result if len(result) < len(text) else text
    except (tomllib.TOMLDecodeError, RecursionError):
        return text


if __name__ == "__main__":
    sys.stdout.write(compact(sys.stdin.read()))
