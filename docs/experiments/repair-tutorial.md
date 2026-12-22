# Fix a duplicate SQLite write offline

Both versions say each receipt was queued once. Use the SQLite journal to find
the duplicate writes, then check a one-line repair. The example makes no model
calls and sends no mail.

Start in an empty directory with Node 24 and `agent-lab` on your PATH. macOS
uses its built-in sandbox, and Linux needs Docker running with
`node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5`
cached. Run the commands interactively, since some exit nonzero on purpose.

## Find the regression

```sh
agent-lab init --effects outbox
cd outbox
agent-lab iterate --bundle broken --out before.html
agent-lab triage broken --require journal
```

Both `iterate` and `triage` exit 1. Open `before.html` and compare the writes on
`retry`: the input requests R42 twice, and the baseline inserts one row while
the candidate inserts two. On `already`, the candidate inserts R08 even though
it was queued before the request.

## Test the repair

`verify-fix` needs a baseline that fails the target case. The original baseline
passed, so the script below writes a separate config that uses the broken
`candidate.mjs` as the baseline and leaves the cases and grader unchanged. Its
`fix.mjs` filters out queued IDs and uses a `Set` to keep only the first
occurrence of each remaining ID.

```sh
node <<'NODE'
const fs = require("node:fs")
const config = require("./lab.json")
config.base = "candidate.mjs"
config.candidate = "fix.mjs"
config.hypothesis = "Skip queued receipts and deduplicate each batch."
fs.writeFileSync("repair.json", JSON.stringify(config, null, 2))
const code = fs.readFileSync(config.base, "utf8")
fs.writeFileSync("fix.mjs", code.replace(
  "const enqueue = requests;",
  "const enqueue = [...new Set(requests.filter(id => !queued.includes(id)))];"
))
NODE
agent-lab iterate --config repair.json --bundle repaired
```

Look for `Candidate tests • PASS` and `Evidence saved to repaired`. Expect
`HOLD` (exit 2), because this development run can't promote a version. If
elapsed time increased by more than 10%, expect `REJECT` (exit 1) instead.

```sh
agent-lab verify-fix repaired --case retry --require journal --out fix.md
```

Expect `Targeted fix • PASS • retry` (exit 0). In `fix.md`, the target goes
from 0/1 to 1/1, with two cases fixed, zero lost and all three journal checks
passing. That covers one development trial per case, so it provides no
independent validation, token savings estimate or release approval.
