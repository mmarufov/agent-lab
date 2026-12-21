import { createHash } from "node:crypto";
import { checkForCredentials } from "../../contracts/src/portable";
import type { history } from "../../runner/src/history";
import { nextSteps, nextStyles, portableCommands, type Project } from "./choices";

type History = ReturnType<typeof history>;
type Iteration = History["iterations"][number];
type Decision = NonNullable<Iteration["decision"]>;

const labels = {
  promote: "Saved",
  reject: "Rejected",
  hold: "Held",
  pending: "Pending",
  incomparable: "Incomparable",
  abandoned: "Abandoned",
};

function text(value: string) {
  return value
    .replace(
      /[\p{Cc}\p{Bidi_Control}\u200b\ufeff]/gu,
      (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
    )
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

const numbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const number = (n: number | null) => (n === null ? "Unknown" : numbers.format(n));
const count = (n: number, noun: string, plural = noun + "s") =>
  number(n) + " " + (n === 1 ? noun : plural);
const date = (s: string) => text(s.replace("T", " ").replace("Z", " UTC"));

const styles = `
:root {
  color-scheme:light dark; --paper:#fff; --ink:#16181e; --muted:#545d6a; --line:#dadde6;
  --blue:#364eb7; --tint:#eff3ff; --wash:#f6f7f9; --red:#a1321c; --green:#16623f; --amber:#885300
}
@media (prefers-color-scheme:dark) {
  :root {
    --paper:#131519; --ink:#f2f3f8; --muted:#b6bccb; --line:#414753; --blue:#a9bcff;
    --tint:#212c46; --wash:#1d2026; --red:#ffa18d; --green:#87e4b8; --amber:#ffd493
  }
}
* { box-sizing:border-box; min-width:0; scroll-margin-top:1rem }
body {
  margin:0 auto; padding:0 clamp(1rem,4vw,3rem) 3rem; max-width:72rem;
  font:1rem/1.5 system-ui,sans-serif; font-variant-numeric:tabular-nums;
  overflow-wrap:anywhere; background:var(--paper); color:var(--ink)
}
header, nav, .row { display:flex; flex-wrap:wrap; align-items:center; gap:.35rem 1.1rem }
header { justify-content:space-between; border-bottom:1px solid var(--line); padding:1rem 0 }
header strong { letter-spacing:-.04em; font-size:1.125rem }
header strong::before { content:""; display:inline-block; width:.65em; height:.65em; background:var(--blue); margin-right:.45em }
a,summary { color:var(--blue); text-underline-offset:.2em; cursor:pointer }
a:hover,summary:hover { text-decoration:underline; text-decoration-thickness:2px }
:focus-visible,:target { outline:2px solid var(--blue); outline-offset:3px }
h1,h2,h3 { letter-spacing:-.035em; line-height:1.2; margin:0 }
h1 { font-size:clamp(2rem,4vw,3rem); letter-spacing:-.05em; margin:.3rem 0 }
h2 { font-size:1.5rem }
h3 { font-size:1.25rem }
p { margin:.45rem 0 }
nav,small,.note,summary,table { font-size:.875rem }
small,.note,.label { color:var(--muted) }
code,.label { font:.8125rem/1.5 ui-monospace,monospace }
.label { text-transform:uppercase; letter-spacing:.075em; font-weight:600 }
section { margin-top:2rem }
.versions { margin:.8rem 0; display:grid; grid-template-columns:repeat(auto-fit,minmax(min(15rem,100%),1fr)); gap:.65rem }
.version { border:1px solid var(--line); border-radius:.5rem; padding:.85rem 1rem }
[aria-current] { background:var(--tint); border-color:var(--blue) }
[aria-current] strong { color:var(--blue) }
.version b { font-size:1.25rem }
article { margin:1.2rem 0; border-top:1px solid var(--line); padding:1.2rem 0 .35rem }
.grid { display:grid; grid-template-columns:1.2fr 1fr; gap:2rem }
.promote { color:var(--green) }
.reject { color:var(--red) }
.hold,.pending,.incomparable { color:var(--amber) }
.abandoned { color:var(--muted) }
.reason { margin-top:.9rem; padding-left:.8rem; border-left:3px solid var(--line); font-size:.9375rem }
table { border-collapse:collapse; width:100%; text-align:right; margin-bottom:.6rem }
td,th { border-bottom:1px solid var(--line); padding:.38rem .35rem }
th:first-child { text-align:left }
tbody th { color:var(--muted); font-weight:500 }
thead { background:var(--wash) }
details { margin-top:.45rem }
summary { padding:.4rem 0; font-weight:500 }
${nextStyles}
pre { white-space:pre-wrap; background:var(--wash); border-radius:.4rem; padding:.65rem; margin:.4rem 0 }
footer { border-top:1px solid var(--line); padding-top:1rem }
@media (max-width:48rem) {
  .grid { grid-template-columns:1fr; gap:.55rem }
  table { table-layout:fixed }
  th:first-child { width:44% }
  thead th:last-child { width:32% }
}
@media print { article { break-inside:avoid } nav { display:none } }
`;

function scorecard({ metrics: m, evidence: e }: Decision, parent: string) {
  const { base: a, candidate: b, expected } = m;
  const unit = e.measurement === "fixture" ? "Synthetic units" : "Tokens";
  const scored = e.labeled && e.complete;
  const row = (name: string, before: number | null, after: number | null, suffix = "") =>
    `<tr><th scope="row">${name}</th><td>${number(before)}${suffix}</td><td>${number(after)}${suffix}</td></tr>`;
  const change = e.objective === "efficiency" ? m.savings : m.verifiedGain;
  const summary =
    e.objective === "efficiency"
      ? "Savings per verified result"
      : "Relative gain in verified answers";
  return `<table aria-label="Recorded totals"><thead><tr><th scope="col">Metric</th>
    <th scope="col">${text(parent)}</th><th scope="col">Candidate</th></tr></thead><tbody>
    ${scored ? row("Verified", a.verified, b.verified, " / " + number(expected)) : row("Attempts", a.attempts, b.attempts)}
    ${row(unit, a.tokens, b.tokens)}
    ${scored ? row(unit + " per verified result", a.perVerified, b.perVerified) : ""}
    ${row("Model calls", a.calls, b.calls)}
    ${row("Total time (ms)", a.elapsedMs, b.elapsedMs)}
    </tbody></table>
    ${
      !scored
        ? `<strong class="hold">${!e.labeled ? "Unscored probes" : "Incomplete trials"} · No performance claim</strong>
            <p class="note">${m.scored ? number(m.scored) + " / " + number(expected) + " pairs scored" : "No scored pairs"}</p>`
        : `<p>${count(m.wins, "win")} · ${count(m.ties, "tie")} · ${count(m.losses, "loss", "losses")}</p>
       ${
         e.measured === false || change === null || e.measurement !== "provider"
           ? ""
           : `<p class="note">${summary} <strong>${number(change)}%</strong></p>`
       }`
    }
    ${e.measured === false ? '<p class="hold">Incomplete usage or timing</p>' : ""}
    <p class="note">${count(e.groups, "task group")} · ${count(e.trials, "trial")} per case</p>`;
}

type Commands = ReturnType<typeof portableCommands>;

function commands(i: Iteration, { lab, configArg }: Commands) {
  const { base, candidate, decision } = i;
  const focus = decision?.evidence.focus;
  // Run IDs and case IDs are validated by the manifest. Never put proposal text in a command.
  const commands = [
    lab + " inspect " + candidate + (focus ? " --case " + focus.caseId : ""),
    i.incomparable
      ? lab + " inspect " + base
      : lab + " report " + base + " " + candidate + " --out " + (decision?.evidence.comparison ?? candidate) + ".html",
    lab + " restore " + candidate + " --out " + candidate + ".txt" + configArg,
  ];
  return `<details><summary>Inspect runs and recover this candidate</summary>
    <p class="note">Use the original project directory. Restore writes a new file and leaves the baseline unchanged.
    ${configArg ? "" : "For a custom configuration, add <code>--config FILE</code> to restore."}</p>
    ${commands.map((c) => `<pre><code>${text(c)}</code></pre>`).join("")}
    <p class="note">Candidate SHA-256 <code>${text(i.digest)}</code></p></details>`;
}

function followUp(i: Iteration, { lab, configArg, iterateArgs }: Commands) {
  if (i.status === "incomparable" || (i.status === "pending" && i.maxTokens && i.spendUnknown))
    return `<p>Review the recorded attempts and close the stopped iteration.</p>
      <pre><code>${lab} abandon ${text(i.base)}${configArg}</code></pre>`;
  if (i.status !== "pending") return "";
  const exhausted = i.maxTokens && i.spent !== undefined && i.spent >= i.maxTokens;
  return `<p>${exhausted
    ? "The budget is exhausted. Replace APPROVED_TOTAL with a higher cumulative token limit only after approval."
    : "Resume with the original configuration after checking the budget."}</p>
    <pre><code>${lab} iterate${iterateArgs} --split ${text(i.split)} --resume ${text(i.base)}${exhausted ? " --max-tokens APPROVED_TOTAL" : ""}</code></pre>`;
}

function iteration(i: Iteration, index: number, cli: Commands) {
  if (!Object.hasOwn(labels, i.status)) throw Error("Unknown iteration status.");
  const d = i.decision;
  const e = d?.evidence;
  const usage =
    e &&
    {
      fixture: "Synthetic fixture",
      instrumented: "Self-reported usage",
      provider: "Provider usage",
    }[e.measurement];
  return `<article id="run-${index}" tabindex="-1">
    <div class="grid"><div>
    <div class="row"><h3 class="${i.status}">${labels[i.status]}${i.version ? " " + text(i.version) : ""}</h3>
    <span class="label">#${index + 1} · ${text(i.parent)} · ${e?.locked ? "Locked " : ""}${text(i.split)}</span></div>
    <p class="note">${date(i.time)} · <code>${text(i.digest.slice(0, 10))}</code></p>
    <p>${text(i.hypothesis)}</p>
    <div class="reason">
    ${
      d
        ? d.reasons.map((reason) => `<p>${text(reason)}</p>`).join("")
        : i.status === "pending"
          ? i.maxTokens && i.spendUnknown
            ? "Token usage is unknown. The budget prevents further attempts."
            : "Awaiting a decision. Resume or abandon this iteration first."
          : "Stopped without a decision."
    }
    ${i.incomparable ? "<p>" + text(i.incomparable) + "</p>" : ""}
    ${i.reason ? "<p>" + text(i.reason) + "</p>" : ""}
    ${i.observedHarm ? '<strong class="reject">Regression observed in a matched trial</strong>' : ""}
    ${e?.focus ? `<p><b>Inspect</b> ${text(e.focus.caseId)} · Trial ${number(e.focus.trial)}</p>` : ""}
    </div></div>
    <div>${d ? scorecard(d, i.parent) : ""}
    <p class="note">${number(i.completed)} / ${number(i.planned)} attempts recorded${usage ? " · " + usage : ""}
    ${i.maxTokens ? " · Budget " + number(i.maxTokens) + " tokens" : ""}</p>
    ${followUp(i, cli)}
    </div></div>${commands(i, cli)}</article>`;
}

function savedBaseline({ current, pending, iterations, versions }: History, project: Project) {
  const saved = iterations.find(i => i.version === current && i.status === "promote");
  if (!current || !saved || saved.decision?.action !== "promote") return "";
  const { base, candidate, expected, losses } = saved.decision.metrics;
  const remaining = expected - candidate.verified;
  return `<p><strong class="promote">${number(base.verified)} → ${number(candidate.verified)} of ${number(expected)} verified</strong>
    · ${count(losses, "previously verified trial")} lost · Application unchanged</p>
    ${remaining ? `<p class="hold">${count(remaining, "trial")} still unverified. Release checks require every trial to pass.</p>`
      : '<p class="note">Review release checks before deployment.</p>'}
    ${pending ? '<p class="note">Resolve the pending iteration before changing the baseline.</p>'
      : versions.some(v => v.name === current && v.acceptedAt)
        ? '<p class="note">Ask the developer before testing another change.</p>'
        : saved.currentAction ? `<p class="hold">${text(saved.reason ?? "Recheck this historical decision with the current policy.")}</p>`
        : saved === iterations.at(-1) ? nextSteps({ ...project, current, previous: saved.parent }) : ""}`;
}

function versions({ current, versions, selections, iterations }: History, { lab, configArg }: Commands) {
  return `<div class="versions">${versions
    .map((v) => {
      const index = iterations.findIndex((i) => i.version === v.name);
      return `<div class="version"${current === v.name ? ' aria-current="true"' : ""}>
      <div class="row"><b>${text(v.name)}</b><strong>${current === v.name ? "Current" : "Saved"}</strong>
      ${v.parent ? `<a href="#run-${index}">Saved from ${text(v.parent)} · #${index + 1}</a>` : "Original"}</div>
      ${v.acceptedAt ? `<p class="promote">Accepted for review · ${date(v.acceptedAt)}</p>` : ""}
      <small>SHA-256 <code>${text(v.digest.slice(0, 10))}</code></small></div>`;
    })
    .join("")}</div>
  ${selections
    .map((s) => {
      const label = s.version === "v1" ? "Rolled back" : "Switched";
      return `<p><b>${label}${s.previous ? " from " + text(s.previous) : ""} to ${text(s.version)}</b>
      <small> · ${date(s.time)}</small>${s.reason ? "<br>" + text(s.reason) : ""}</p>`;
    })
    .join("")}
  <details><summary>Switch the baseline or restore a saved version</summary>
    <p>Use <code>${lab} select VERSION${configArg}</code> to change the baseline for future iterations.
    Resolve any pending iteration first. Project files stay unchanged.</p>
    <p>Use <code>${lab} restore VERSION --out FILE${configArg}</code> to recover the exact source to a new file.
    ${configArg ? "" : "Add <code>--config FILE</code> when using a custom configuration."}</p>
    ${versions.map((v) => `<p>${text(v.name)} · SHA-256 <code>${text(v.digest)}</code></p>`).join("")}</details>`;
}

export function renderHistory(
  data: History,
  initial?: {
    run: string;
    verified: number;
    expected: number;
    incomplete: boolean;
    unscored?: number;
    iterate: string;
  },
  project: Project = {},
): string {
  const cli = portableCommands(project);
  checkForCredentials(JSON.stringify(data));
  const digest = createHash("sha256").update(styles).digest("base64");
  const { current, iterations } = data;
  const first = !initial ? "" : initial.unscored
    ? `${count(initial.unscored, "unscored probe")} on dev · No performance claim`
    : initial.incomplete
      ? "Incomplete dev run · No performance claim"
      : `${initial.verified} / ${initial.expected} verified on dev`;
  const counts = (Object.keys(labels) as Iteration["status"][])
    .map((status) => {
      const count = iterations.filter((i) => i.status === status).length;
      if (!count && (status === "pending" || status === "abandoned" || status === "incomparable")) return "";
      return `<span class="${status}"><b>${count}</b> ${labels[status].toLowerCase()}</span>`;
    })
    .join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${digest}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Version history · Agent Lab</title><style>${styles}</style></head>
<body><header id="top"><strong>Agent Lab</strong>
${current ? '<nav aria-label="History"><a href="#versions">Versions</a><a href="#iterations">Iterations</a></nav>' : ""}</header>
<main><section id="versions" tabindex="-1">
<div class="label">Local version history</div>${cli.hint}
${initial ? `<p>First baseline · ${first}<br><code>${cli.lab} diagnose ${text(initial.run)}</code></p>` : ""}
${
  current
    ? `<h1>Current baseline · ${text(current)}</h1>
${savedBaseline(data, project)}<div class="row">${counts}</div>${versions(data, cli)}</section>
<section id="iterations" tabindex="-1"><h2>Iterations</h2>
<p class="note">Newest first. Each candidate is compared with its parent on the same cases.
Development results are exploratory. Only a locked final comparison can advance the local baseline.</p>
${iterations.map((i, index) => iteration(i, index, cli)).reverse().join("")}`
    : `<h1>No saved iterations</h1><p>Start with <code>${cli.lab} iterate${cli.iterateArgs} --split dev</code> in your project.</p>`
}
</section></main>
<footer class="row note"><a href="#top">Back to top</a>Private snapshot · Review hypotheses and case names before sharing.</footer>
</body></html>`;
}
