import { createHash } from "node:crypto";
import { checkForCredentials } from "../../contracts/src/portable";
import type { verifyFix } from "../../runner/src/fix";

type Repair = ReturnType<typeof verifyFix>;
type Stage = Repair["development"];

// Only summary fields go into text nodes. Never embed the bundle or a JSON download.
function text(value: string) {
  checkForCredentials(value);
  return value
    .replace(
      /[\p{Cc}\p{Bidi_Control}\u200b\ufeff]/gu,
      (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
    )
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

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
* { box-sizing:border-box; min-width:0 }
body {
  margin:auto; padding:0 clamp(1rem,4vw,3rem) 2rem; max-width:73rem;
  font:1rem/1.5 system-ui,sans-serif; font-variant-numeric:tabular-nums;
  overflow-wrap:anywhere; background:var(--paper); color:var(--ink)
}
header,.row,.target { display:flex; flex-wrap:wrap; align-items:baseline; gap:.3rem 1rem }
header,.target { justify-content:space-between; padding:1rem 0 }
header { border-bottom:1px solid var(--line) }
header strong { letter-spacing:-.04em; font-size:1.125rem }
header strong::before { content:""; display:inline-block; width:.65em; height:.65em; background:var(--blue); margin-right:.45em }
h1,h2,h3 { margin:0; letter-spacing:-.035em; line-height:1.25 }
h1 { font-size:clamp(2rem,4vw,3rem); letter-spacing:-.05em }
h2 { font-size:1.5rem }
h3 { margin-top:1rem; font-size:1rem }
p,ul { margin:.35rem 0 }
ul { padding-left:1.25rem }
code { font:.875em/1.5 ui-monospace,monospace; unicode-bidi:isolate }
small,.note,footer { color:var(--muted); font-size:.875rem }
.target { align-items:center; padding-top:1.5rem }
.score { font-size:1.625rem; letter-spacing:-.04em; display:block }
.pass { color:var(--green) }
.fail { color:var(--red) }
.unknown { color:var(--amber) }
aside,.example { background:var(--tint); padding:.85rem 1rem; border-radius:.5rem }
aside strong { color:var(--blue); margin-right:.5rem }
.sets { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(28rem,100%),1fr)); gap:1.75rem; margin:1.4rem 0 }
article { border-top:2px solid var(--line); padding-top:1rem; font-size:.9375rem }
table { width:100%; border-collapse:collapse; text-align:right; margin:.85rem 0 }
th,td { padding:.4rem .35rem; border-bottom:1px solid var(--line) }
th:first-child { text-align:left }
thead { background:var(--wash); font-size:.875rem }
tbody th { font-weight:500 }
.policy { border-left:3px solid var(--blue); padding-left:.8rem; margin-top:1rem }
footer { border-top:1px solid var(--line); padding-top:.7rem }
@media (max-width:32rem) {
  th,td,thead { font-size:.8125rem; padding:.4rem .18rem }
  .target { gap:.75rem }
  .score { font-size:1.375rem }
}
`;

const numbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const number = (n: number) => numbers.format(n);

function status(value: string) {
  const state = value === "pass" || value === "fail" ? value : "unknown";
  return `<strong class="${state}">${state.toUpperCase()}</strong>`;
}

function resource(label: string, base: number | null, candidate: number | null, delta: number | null) {
  const name = `<th scope="row">${label}</th>`;
  // Instrumented or incomplete runs may carry counts without trusted measurements.
  if (delta === null || base === null || candidate === null)
    return `<tr>${name}<td colspan="2" class="unknown">Unknown</td></tr>`;
  const change = (delta > 0 ? "+" : "") + number(delta) + "%";
  return `<tr>${name}<td>${number(base)} → ${number(candidate)}</td>
    <td${delta > 10 ? ' class="fail"' : ""}>${change}</td></tr>`;
}

function policy(s: Stage) {
  const ceiling = s.maxRelativeGain;
  const limited = ceiling !== null && ceiling < 20;
  const maximum = ceiling === 0
    ? `The baseline already verified all ${number(s.expected)} trials.`
    : limited ? `Even a perfect score would increase verified results by only ${number(ceiling)}%.` : "";
  const eligibility = s.selection === "promote" ? '<strong class="pass">Eligible</strong>'
    : s.selection === "reject" ? '<strong class="fail">Rejected</strong>'
    : '<strong class="unknown">On hold</strong>';
  const reasons = s.selectionReasons.filter((r) => !limited || r !== "Observed verified gain below 20%.");
  return `<div class="policy">
    <div class="row"><span>Automatic promotion · ${eligibility}</span><span>Release · ${status(s.release)}</span></div>
    ${limited ? `<p>${maximum} Promotion requires at least 20% more verified results.</p>` : ""}
    ${reasons.length ? `<p class="note">${reasons.map(text).join(" ")}</p>` : ""}
  </div>`;
}

function stage(s: Stage, title: string) {
  const { base, candidate } = s.totals;
  const { added, unchanged, unknown } = s.failures;
  const checks = s.requiredChecks.map((c) =>
    `<li><code>${text(c.name)}</code> · ${status(c.status)} · ${number(c.passed)}/${number(s.expected)} passed${c.missing ? " · " + number(c.missing) + " unmatched" : ""}</li>`);
  const regressions = s.newFailures.slice(0, 5).map((f) =>
    `<li><code>${text(f.caseId)}</code> · Trial ${number(f.trial)} · ${f.reasons.map(text).join(", ")}</li>`);
  return `<article>
    <h2>${title}</h2>
    <p class="note">${number(s.groups)} task group${s.groups === 1 ? "" : "s"} · ${number(s.trials)} trial${s.trials === 1 ? "" : "s"} per case · ${text(s.measurement)}</p>
    <h3>Functional tests · ${status(s.tests)} · ${number(s.passed)}/${number(s.expected)} passed</h3>
    <p>${number(added)} new failure${added === 1 ? "" : "s"} · ${number(unchanged)} carried over · ${number(unknown)} unknown</p>
    ${regressions.length ? `<ul>${regressions.join("")}</ul>` : ""}
    ${added > regressions.length ? `<p>${number(added - regressions.length)} more new failures</p>` : ""}
    ${checks.length ? `<h3>Required checks</h3><ul>${checks.join("")}</ul>` : ""}
    ${s.diagnosticLosses ? `<p class="unknown">Optional checks regressed in ${number(s.diagnosticLosses)} trial${s.diagnosticLosses === 1 ? "" : "s"}.</p>` : ""}
    <table aria-label="${title} totals"><thead><tr>
      <th scope="col">Total</th><th scope="col">Baseline → Candidate</th><th scope="col">Change</th>
    </tr></thead><tbody>
      <tr><th scope="row">Verified</th><td>${number(base.verified)} → ${number(candidate.verified)}</td>
        <td>${number(s.fixed)} fixed · ${number(s.lost)} lost</td></tr>
      ${resource("Tokens", base.tokens, candidate.tokens, s.tokenChange)}
      ${resource("Time (ms)", base.elapsedMs, candidate.elapsedMs, s.timeChange)}
    </tbody></table>
    <p>Cost limit · ${status(s.budget)} <span class="note">${s.budget === "unknown"
      ? "No trusted cost comparison available." : "Up to +10% each for tokens and elapsed time."}</span></p>
    ${policy(s)}
  </article>`;
}

export function renderFix(
  result: Repair,
  recorded = false,
  example?: { title: string; description: string },
): string {
  const digest = createHash("sha256").update(styles).digest("base64");
  const { development, validation, targetPasses: { baseline, candidate, trials } } = result;
  const decision = !recorded && result.status === "pass" && result.needsDecision;
  const label = recorded
    ? (example ? text(example.title) + " · " : "") + "Recorded example · No live execution"
    : "Repair review";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${digest}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Targeted fix · ${text(result.status.toUpperCase())} · Agent Lab</title>
<style>${styles}</style></head>
<body>
<header><strong>Agent Lab</strong><span class="note">${label}</span></header>
<main>
  <div class="target">
    <div><h1>Targeted fix · ${status(result.status)}</h1>
      <p>Development target · <code>${text(result.target)}</code></p></div>
    <div><small>Target passes · Baseline → Candidate</small>
      <strong class="score">${number(baseline)}/${number(trials)} → ${number(candidate)}/${number(trials)} trials</strong></div>
  </div>
  ${recorded && example ? `<p class="example">${text(example.description)}</p>` : ""}
  ${result.problems.length ? `<ul>${result.problems.map((p) => `<li>${text(p)}</li>`).join("")}</ul>` : ""}
  ${decision ? "<aside><strong>Developer decision</strong> Prepare a patch for review, keep iterating or keep the baseline?</aside>" : ""}
  <div class="sets">${stage(development, "Development")}${validation ? stage(validation, "Separate validation") : ""}</div>
  <p>The repair check allows existing failures if the target now passes every repeat and no new failures appear.
    Release requires promotion eligibility and every trial to pass.</p>
  <p class="note">${validation
    ? "The sets use distinct case IDs, groups and inputs. Similar tasks or prior exposure are still possible."
    : "Development evidence only. No separate validation supplied."} This check does not change the baseline or deploy code.</p>
</main>
<footer>
  <p>Development · <code>${text(development.comparison)}</code>${validation ? `<br>Validation · <code>${text(validation.comparison)}</code>` : ""}</p>
  <p>Baseline SHA-256 · <code>${text(result.baseHash)}</code><br>Candidate SHA-256 · <code>${text(result.candidateHash)}</code></p>
</footer></body></html>`;
}
