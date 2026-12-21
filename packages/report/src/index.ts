import { checkSummary, displayReasons, offlineEffects } from "../../runner/src/checks";
import { tokenBreakdown } from "../../runner/src/usage";
import { attachmentCount } from "../../runner/src/trace";
import { assessTests, qualityLine } from "../../runner/src/gate";
import { assessRuns, decide, type Decision } from "../../runner/src/decision";
import { checkForCredentials } from "../../contracts/src/portable";
import { createHash, randomUUID } from "node:crypto";
import { link, open, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { scoredAttempt, scoredCounts, scoredPair } from "../../runner/src/compare";
import { unscored } from "../../runner/src/diagnose";
import type { Attempt, Comparison, Manifest, Tool, Totals } from "../../contracts/src/experiment";
import { nextStyles, nextSteps, type SavedVersion } from "./choices";

// All record content goes into text nodes. Fragment names use local indexes,
// never case keys, line IDs or other untrusted strings.
export function escapeText(value: string) {
  return value
    .replace(/[\p{Cc}\p{Bidi_Control}\u200b\ufeff]/gu, (c) =>
      c === "\n" || c === "\t"
        ? c
        : "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
    )
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export const styles = `
:root {
  color-scheme: light dark;
  --paper:#fff; --ink:#16181e; --sub:#565e6c; --line:#dadde6;
  --blue:#364eb7; --tint:#eff3ff; --wash:#f6f7f9;
  --bad:#a1321c; --good:#16623f; --wait:#885300;
}
@media (prefers-color-scheme:dark) {
  :root {
    --paper:#131519; --ink:#f2f3f8; --sub:#b6bccb; --line:#373e49;
    --blue:#a9bcff; --tint:#212c46; --wash:#1d2026;
    --bad:#ffa18d; --good:#87e4b8; --wait:#ffd493;
  }
}
* { box-sizing:border-box; min-width:0; scroll-margin-top:1rem }
body {
  margin:0 auto; padding:0 clamp(1rem,4vw,3rem) 4rem; max-width:73rem;
  font:1rem/1.55 system-ui,sans-serif; font-variant-numeric:tabular-nums;
  overflow-wrap:anywhere; background:var(--paper); color:var(--ink)
}
header, nav, .row { display:flex; flex-wrap:wrap; align-items:center; gap:.5rem 1.25rem }
header { justify-content:space-between; border-bottom:1px solid var(--line); padding:.9rem 0 }
header strong { letter-spacing:-.04em; font-size:1.125rem }
header strong::before { content:""; display:inline-block; width:.65em; height:.65em; background:var(--blue); margin-right:.45em }
section, article { margin-top:2rem }
h1,h2,h3,h4 { margin:0; line-height:1.25; letter-spacing:-.03em }
h1 { font-size:clamp(2rem,4vw,3rem); letter-spacing:-.05em }
h2 { font-size:1.375rem; margin-bottom:.75rem }
h3 { font-size:1.125rem }
p,ul { margin:.5rem 0 }
ul { padding-left:1.2rem }
a, summary { color:var(--blue); cursor:pointer; text-underline-offset:.2em; padding-block:.4rem }
a:hover,summary:hover { text-decoration:underline; text-decoration-thickness:2px }
:focus-visible, :target { outline:2px solid var(--blue); outline-offset:3px }
small,nav,.note,details { font-size:.875rem }
small,.note,.label { color:var(--sub) }
pre,code,.label { font: .8125rem/1.55 ui-monospace,monospace }
.label { letter-spacing:.075em; text-transform:uppercase; font-weight:600 }
pre { white-space:pre-wrap; tab-size:2; background:var(--wash); padding:.8rem; border-radius:6px; margin:.5rem 0; unicode-bidi:isolate }
details { border-top:1px solid var(--line); padding:.35rem 0 }
summary { font-weight:550 }
.bad { color:var(--bad) }
.good { color:var(--good) }
.wait { color:var(--wait) }
table { width:100%; border-collapse:collapse; font-size:.9375rem }
th,td { text-align:right; padding:.5rem; border-bottom:1px solid var(--line) }
th:first-child { text-align:left }
tbody th { font-weight:450 }
thead th { position:sticky; top:0; background:var(--wash); z-index:1 }
tr, th a { scroll-margin-top:3.5rem }
h1::first-letter { text-transform:uppercase }
.metrics,.arms { display:grid; gap:1rem; margin:1rem 0; grid-template-columns:repeat(3,minmax(0,1fr)) }
.metrics { background:var(--tint); padding:1rem; border-radius:8px; font-size:.875rem }
.metrics strong { display:block; font-size:1.625rem; letter-spacing:-.04em }
.arms { grid-template-columns:repeat(2,minmax(0,1fr)); gap:1.5rem }
article, #change { border-top:2px solid var(--line); padding-top:1.25rem }
article h2 { margin:0 }
.citation { margin-block:1rem; border-left:3px solid var(--blue); padding-left:.75rem; font-size:.875rem }
.policy { border-left:3px solid currentColor; padding-left:.75rem; margin:.8rem 0 1rem }
.policy p { color:var(--ink); margin:.2rem 0 }
.outcome { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(22rem,100%),1fr)); gap:1rem; margin:1.25rem 0 }
.outcome .policy { margin:0 }
.outcome .note { color:var(--sub) }
${nextStyles}
tr:target { background:var(--tint) }
@media (hover:hover) { tbody tr:not(:target):hover { background:var(--wash) } }
[aria-current] { color:var(--ink); font-weight:650; text-decoration:none }
ol { padding-left:2rem }
ol li { padding:.35rem 0 }
ol code { display:inline-block }
.token-chart { border-block:1px solid var(--line); padding:1.25rem 0 .25rem }
.token-chart h2 { margin:0 }
.token-chart .row { justify-content:space-between; margin-bottom:1rem }
.legend { display:flex; flex-wrap:wrap; gap:1rem; font-size:.875rem }
.legend span::before { content:""; display:inline-block; width:.7rem; height:.7rem; background:var(--ink); margin-right:.4rem }
.legend span + span::before { background:var(--blue) }
.token-row { display:grid; grid-template-columns:5.5rem 1fr minmax(4.5rem,auto); gap:.7rem; align-items:center; margin-block:.5rem; font-size:.925rem }
.token-row strong { text-align:right }
.token-row svg { background:var(--wash) }
.token-row .initial { fill:var(--ink) }
.token-row .follow { fill:var(--blue) }
@media screen {
  /* A native anchor selects the trial or source to lay out. Older browsers
     keep the full document visible. Printing always includes every trial. */
  @supports selector(article:has(:target)) {
    .large article:not(:target):not(:has(:target)), .source:not(:target) { display:none }
  }
}
@media (max-width:44rem) {
  .metrics,.arms { grid-template-columns:minmax(0,1fr) }
  .metrics { gap:.55rem }
  .metrics div { display:flex; align-items:center; justify-content:space-between; gap:1rem }
  .metrics strong { font-size:1.125rem; flex-shrink:0; max-width:48% }
}
@media (max-width:37rem) {
  nav { column-gap:1rem }
  .check-table th,.check-table td { overflow-wrap:anywhere; font-size:.75rem }
  thead th { overflow-wrap:normal }
  th,td { font-size:.8125rem; padding:.45rem .25rem }
}
`;

const numbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
function number(value: number | null) {
  return value === null ? "Unknown" : numbers.format(value);
}

function percent(value: number | null) {
  return value === null ? "Unknown" : number(value) + "%";
}

function signed(value: number) {
  return (value > 0 ? "+" : "") + number(value);
}

function reliabilityDetails(c: Comparison, r: NonNullable<Comparison["reliability"]>) {
  function limit(label: string, value: number | null) {
    const state = value === null ? '<span class="wait">Unknown</span>'
      : value > 10 ? '<span class="bad">Over limit</span>' : '<span class="good">Within limit</span>';
    return `<tr><th scope="row">${label}</th><td>${value === null ? "Unknown" : signed(value) + "%"}</td><td>${state}</td></tr>`;
  }
  const { base, candidate } = c.totals;
  const groups = new Set(c.base.manifest.cases.map(task => task.group)).size;
  return `<p>Correct answers <strong>${base.correct} → ${candidate.correct}</strong> ·
    Unsupported answers <strong>${base.unsupported} → ${candidate.unsupported}</strong></p>
    <p>Verified rate change · Exploratory 95% interval ·
      <strong>${r.interval ? r.interval.map(signed).join(" to ") + " percentage points" : "Unavailable"}</strong></p>
    <p class="note">${number(groups)} task group${groups === 1 ? "" : "s"} · The bootstrap keeps repeated trials together.
      Adoption requires at least 20% more verified answers and a positive lower bound.
      Any lost verification or new unsupported answer blocks adoption. Correct answers must hold steady or increase.
      Unsupported answers must decrease or stay at zero.</p>
    <table aria-label="Reliability cost limits"><thead><tr>
      <th scope="col">Cost</th><th scope="col">Change</th><th scope="col">+10% limit</th>
    </tr></thead><tbody>${limit("Total tokens", r.tokenChange)}${limit("Total elapsed time", r.timeChange)}</tbody></table>`;
}

// Use a shared scale, even when one arm made more calls. The visible data
// table carries the exact values for assistive technology and for print.
export function tokenChart(c: Comparison) {
  if (c.base.manifest.measurement !== "provider") return "";
  const { base, candidate, changePercent } = tokenBreakdown(c);
  if (!base.total || !candidate.total || !base.first || !candidate.first ||
      !base.later || !candidate.later || changePercent === null ||
      (base.calls <= base.attempts && candidate.calls <= candidate.attempts)) return "";
  const max = Math.max(base.total.totalTokens, candidate.total.totalTokens);
  const width = (n: number) => (100 * n / max).toFixed(4) + "%";
  function row(name: string, first: number, later: number) {
    return `<div class="token-row"><span>${name}</span>
      <svg aria-hidden="true" width="100%" height="15" focusable="false">
        <rect class="initial" width="${width(first)}" height="100%"/>
        <rect class="follow" x="${width(first)}" width="${width(later)}" height="100%"/>
      </svg><strong>${number(first + later)}</strong></div>`;
  }
  const delta = changePercent === 0 ? "Same number of tokens" :
    percent(Math.abs(changePercent)) + (changePercent < 0 ? " fewer tokens" : " more tokens");
  return `<section class="token-chart" aria-label="Tokens by model call">
    <div class="row"><h2>${delta}</h2>
      <span class="legend"><span>First call</span><span>Later calls</span></span></div>
    ${row("Baseline", base.first.totalTokens, base.later.totalTokens)}
    ${row("Candidate", candidate.first.totalTokens, candidate.later.totalTokens)}
    <p class="note">First calls ${number(base.first.totalTokens)} → ${number(candidate.first.totalTokens)} · Later calls ${number(base.later.totalTokens)} → ${number(candidate.later.totalTokens)}. Includes cache traffic and unsuccessful attempts.</p>
    <details><summary>Input, output and cache tokens</summary>
      <table aria-label="Provider token counts">
        <thead><tr><th scope="col">Tokens</th><th scope="col">Baseline</th><th scope="col">Candidate</th></tr></thead>
        <tbody>${(["input", "output", "cacheRead", "cacheWrite"] as const).map((key, i) =>
          `<tr><th scope="row">${["Input", "Output", "Cache reads", "Cache writes"][i]}</th><td>${number(base.total![key])}</td><td>${number(candidate.total![key])}</td></tr>`).join("")}</tbody>
      </table>
    </details>
  </section>`;
}

function scorecard(c: Comparison, counts: Counts) {
  const offline = offlineEffects(c);
  const { base, candidate } = c.totals;
  const attached = [c.base, c.candidate].some(run => run.attempts.some(attachmentCount));
  function metric(label: string, key: keyof Totals) {
    return `<tr><th scope="row">${label}</th><td>${number(base[key])}</td><td>${number(candidate[key])}</td></tr>`;
  }
  return `<table aria-label="Comparison totals">
    <thead><tr><th scope="col">Measure</th><th scope="col">Baseline</th><th scope="col">Candidate</th></tr></thead>
    <tbody>
    <tr><th scope="row">Attempts</th>${[base, candidate].map(t => `<td>${t.attempts} / ${c.expected}</td>`).join("")}</tr>
    <tr><th scope="row">Verified / scored pairs</th>${[counts.base, counts.candidate].map(n =>
      `<td>${counts.scored ? n + " / " + counts.scored : "No score"}</td>`).join("")}</tr>
    ${offline ? "" : metric("Total tokens", "tokens")}
    ${offline || counts.scored !== c.expected ? "" : metric("Tokens per verified result", "perVerified")}
    ${metric("Model calls", "calls")}
    ${metric("Tool calls", "tools")}
    ${metric("Elapsed (ms)", "elapsedMs")}
    </tbody></table>
    ${counts.scored !== c.expected ? '<p class="note">Incomplete or unscored pairs are excluded from verification. Usage includes all recorded attempts.</p>' : `<details><summary>Accuracy, ${attached ? "evidence" : "citations"} and other checks</summary>
    <table aria-label="Outcome counts"><thead><tr><th scope="col">Count</th><th scope="col">Baseline</th><th scope="col">Candidate</th></tr></thead>
    <tbody>${metric("Task correct", "correct")}${metric(attached ? "Evidence checks passed" : "Citations correct", "citations")}${metric("Format correct", "format")}
    ${metric("Unsupported", "unsupported")}${metric("Abstained", "abstained")}${metric("Timed out", "timeouts")}</tbody></table></details>`}
    ${offline || counts.scored !== c.expected ? "" : `<p class="note">Tokens per verified result include unsuccessful attempts. Missing usage or zero verified results can leave the reduction unknown.</p>
    <p class="note">${c.reliability ? "Reduction in tokens per verified result · " + percent(c.savings) + "<br>" : ""}Exploratory 95% bootstrap interval for the reduction · ${c.interval ? c.interval.map(percent).join(" to ") : "Unavailable"}<br>
    Reduction without the largest source · ${percent(c.withoutLargest)}. Equal counts alone cannot establish equivalent accuracy.</p>`}`;
}

function checkDetails(c: Comparison) {
  const s = checkSummary(c);
  function links(indexes: number[]) {
    if (!indexes.length) return "";
    return indexes.slice(0, 5).map(i => {
      const t = s.trials[i];
      return `<a href="#trial-${i}">${escapeText(t.caseId)} · ${t.trial}</a>`;
    }).join(", ") + (indexes.length > 5 ? " and " + (indexes.length - 5) + " more" : "");
  }
  function count(value: number, total: number) {
    return total ? value + " / " + total : "—";
  }
  const effects = s.observed.length ? `
    <h3>What actually changed</h3>
    <p>Both runs recorded state on ${s.observed.length} of ${s.expected} pairs.
    Unverified attempts with writes went from <strong>${s.failedWithWrites.base.length} to ${s.failedWithWrites.candidate.length}</strong>.</p>
    ${s.sameReplyDifferentEffects.length ? `<p class="policy wait"><strong>Same reply, different effects · ${s.sameReplyDifferentEffects.length}</strong><br>
    ${links(s.sameReplyDifferentEffects)}</p>` : ""}
    ${s.failedWithWrites.candidate.length ? `<p>Review candidate writes on unverified attempts · ${links(s.failedWithWrites.candidate)}</p>` : ""}
    <p class="note">A difference in final state or the recorded sequence of changes counts. Check the individual writes to judge their impact.</p>` : "";
  if (!s.checks.length) return effects;
  const rows = s.checks.map(r => {
    const inspect = r.lost.length ? r.lost : r.bothFailed.length ? r.bothFailed : r.fixed;
    const label = r.lost.length ? "Lost" : r.bothFailed.length ? "Both failed" : "Fixed";
    return `<tr><th scope="row">${escapeText(r.name)}
       ${inspect.length ? `<br><small class="${r.lost.length ? "bad" : ""}">${label} · ${links(inspect)}</small>` : ""}</th>
      <td>${count(r.basePassed,r.matched)}</td><td>${count(r.candidatePassed,r.matched)}</td>
      <td${r.lost.length ? ' class="bad"' : ""}>${r.matched ? "+" + r.fixed.length + " / −" + r.lost.length : "—"}</td></tr>`;
  });
  return effects + `<details${effects || s.checks.some(r => r.lost.length) ? " open" : ""}>
    <summary>Matched verifier checks</summary>
    <p class="note">Passes on trials with this check scored on both sides. Repeated names must pass every time within a trial. Links prioritize losses, then shared failures, then fixes.</p>
    <table class="check-table" aria-label="Matched verifier checks"><thead><tr>
      <th scope="col">Check</th><th scope="col">Baseline</th><th scope="col">Candidate</th><th scope="col">Fixed / lost</th>
    </tr></thead><tbody>${rows.join("")}</tbody></table></details>`;
}

type Counts = ReturnType<typeof scoredCounts>;

function status(a: Attempt | null) {
  if (!a) return '<span class="wait">Missing</span>';
  if (a.status !== "complete") return `<span class="wait">${escapeText(a.status)}</span>`;
  if (!a.grade) return '<span class="wait">Ungraded</span>';
  if (unscored(a)) return '<span class="wait">Unscored probe</span>';
  return a.verified ? '<span class="good">Verified</span>' : '<span class="bad">Failed</span>';
}

type Pair = Comparison["pairs"][number];

function taskIndex(c: Comparison, groups: Map<string, number[]>) {
  const { trials, cases } = c.base.manifest;
  if (trials === 1 || !groups.size) return "";
  const tasks = cases.map(({ id, source }) => ({ id, bytes: Buffer.byteLength(source) }))
    .sort((a, b) => b.bytes - a.bytes);

  const regressions = new Set(c.regressions);
  const improvements = new Set(c.improvements);
  function metrics(indexes: number[], side: "base" | "candidate") {
    const attempts = indexes.map(i => c.pairs[i][side]).filter(a => a !== null);
    // Do not treat collection errors as task failures or average only successful trials.
    const scored = attempts.filter(scoredAttempt);
    const verified = scored.filter(a => a.verified).length;
    const elapsed = scored.reduce((sum, a) => sum + a.elapsedMs, 0);
    const tokens = scored.every(a => a.usage !== null)
      ? scored.reduce((sum, a) => sum + a.usage!.totalTokens, 0) : null;
    return `<td><strong>${scored.length ? verified + " / " + scored.length : "No score"}</strong><br>
      ${scored.length === trials
        ? `<small>${number(tokens)} tokens<br>${number(elapsed / trials)} ms</small>`
        : attempts.some(unscored) ? `<small class="wait">Unscored probes · ${attempts.length} recorded</small>`
        : `<small class="wait">Incomplete · ${trials} expected</small>`}</td>`;
  }

  return `<section id="tasks" tabindex="-1">
    <h2>Results by task</h2>
    <p class="note">Largest sources first. Each column shows verified / scored, total tokens and mean time per trial.
    Select a task to compare its repeats.</p>
    <table aria-label="Task results"><thead><tr><th scope="col">Task / size</th>
    <th scope="col">Baseline</th><th scope="col">Candidate</th></tr></thead>
    <tbody>${tasks.map(({ id, bytes }) => {
      const indexes = groups.get(id) ?? [];
      const label = escapeText(id);
      const change = regressions.has(id) ? '<br><small class="bad">Regression</small>'
        : improvements.has(id) ? '<br><small class="good">Improvement</small>' : "";
      return `<tr><th scope="row">${indexes.length ? `<a href="#row-${indexes[0]}">${label}</a>` : label}
        <br><small>${number(bytes)} bytes</small>${change}</th>
        ${metrics(indexes, "base")}${metrics(indexes, "candidate")}</tr>`;
    }).join("")}</tbody></table></section>`;
}

function chronology(pairs: Pair[]) {
  const attempts: {attempt: Attempt; side: string; id: string}[] = [];
  pairs.forEach((p, i) => {
    if (p.base) attempts.push({ attempt: p.base, side: "Baseline", id: "b" + i });
    if (p.candidate) attempts.push({ attempt: p.candidate, side: "Candidate", id: "c" + i });
  });
  if (!attempts.length) return "";
  attempts.sort((a, b) => Date.parse(a.attempt.startedAt) - Date.parse(b.attempt.startedAt));
  return `<details><summary>Execution order · ${attempts.length} recorded attempts</summary>
    <p>Times are UTC. Equal start times do not establish order.</p>
    <ol>${attempts.map(({ attempt: a, side, id }) => `<li>
      <code>${escapeText(a.startedAt)}</code>
      <a href="#${id}">${escapeText(a.caseId)} · Trial ${a.trial} · ${side}</a>
      · ${number(a.elapsedMs)} ms</li>`).join("")}</ol></details>`;
}

function trialCell(a: Attempt | null) {
  return `<td>${status(a)}<br><small>${number(a?.usage?.totalTokens ?? null)} tokens</small>
    ${a?.outcome ? "<br><small>" + changeCount(a.outcome) + "</small>" : ""}
    ${a?.retry ? "<br><small>Retried once</small>" : ""}
    ${a?.providerAnswer !== undefined && a.providerAnswer !== a.answer ? "<br><small>Model answer edited</small>" : ""}
    ${a?.grade?.unsupported ? '<br><small class="bad">Unsupported claim</small>' : ""}
    ${a?.grade?.format === false ? '<br><small class="wait">Format failed</small>' : ""}</td>`;
}

function* pairIndex(c: Comparison, counts: Counts) {
  if (!c.pairs.length) {
    yield "<p>No paired records available.</p>";
    return;
  }
  yield `<p>${counts.scored
    ? counts.wins + " wins · " + counts.ties + " ties · " + counts.losses + " losses on paired verification"
    : "No scored pairs"}</p>
    ${chronology(c.pairs)}
    <p class="note">Select a trial to inspect both answers, checks and source evidence. Format is checked separately from verification.</p>
    <table aria-label="Trial outcomes and token counts"><thead><tr>
    <th scope="col">Case / trial</th><th scope="col">Baseline</th><th scope="col">Candidate</th></tr></thead>
    <tbody>`;
  for (const [i, pair] of c.pairs.entries())
    yield `<tr id="row-${i}" tabindex="-1">
    <th scope="row"><a href="#trial-${i}">${escapeText(pair.caseId)} / ${pair.trial}</a></th>
    ${trialCell(pair.base)}${trialCell(pair.candidate)}
    </tr>`;
  yield "</tbody></table>";
}

function code(text: string) {
  return `<pre><code>${escapeText(text)}</code></pre>`;
}

type Source = Manifest["cases"][number] & { anchor: string; lines: string[] };

function captured(text: string, source?: Source) {
  return source && text.length > 1024 && source.source === text
    ? `<p><a href="#${source.anchor}">Identical to full source</a></p>` : code(text);
}

function toolResult(t: Tool, id: string, attached: boolean, source?: Source) {
  return `<details id="${id}">
    <summary>${attached ? "Attachment" : escapeText(t.name)} · ${escapeText(t.id)}${t.error ? " · Error" : ""}</summary>
    <strong>Arguments</strong>${code(JSON.stringify(t.args, null, 2))}
    <strong>${attached ? "Attached file" : "Tool result"}</strong>${captured(t.result, source)}
    <strong>Sent to the model</strong>
    ${t.sent === null ? "<p>Unknown · No request capture</p>"
      : t.sent === t.result ? `<p>Identical to the ${attached ? "attached file" : "tool result"} above.</p>` : captured(t.sent, source)}</details>`;
}

function evidence(a: Attempt, source: Source | undefined, id: string) {
  const refs = a.grade?.refs ?? [];
  if (!refs.length) return "";
  const lines = source?.lines;
  return refs.map((ref, i) => {
    const line = lines?.[ref.line - 1];
    const tool = a.tools.findIndex(t => t.id === ref.toolId);
    const t = a.tools[tool];
    const attached = tool >= 0 && tool < attachmentCount(a);
    return `<div class="citation" id="${id}-ref-${i}" tabindex="-1">
      <strong>Source line ${ref.line}</strong>
      ${line === undefined ? "<p>Line unavailable</p>" : captured(line, source)}
      <strong>${attached ? "Verifier-linked evidence" : "Cited text"}</strong>${captured(ref.quote, source)}
      ${t ? `<a href="#${id}-tool-${tool}">${attached ? "Attachment" : "Tool result · " + escapeText(t.name)} · ${escapeText(t.id)}</a>
        <p>Quote in ${attached ? "attached file" : "result"} · ${t.result.includes(ref.quote) ? "Yes" : "No"}<br>
        Quote in model request · ${t.sent === null ? "Unknown" : t.sent.includes(ref.quote) ? "Yes" : "No"}</p>`
        : "<p>Matching tool event unavailable</p>"}
      <a href="#${id}">Back to answer</a></div>`;
  }).join("");
}

// An incorrect line number often has no verifier reference. Only offer a
// lookup in the numbered source. Never convert a mention into a citation.
function unlinkedLines(a: Attempt, source: Source | undefined, id: string) {
  if (!source || a.verified || !a.answer) return "";
  const known = new Set(a.grade?.refs.map(r => r.line));
  const mentions = new Set<string>();
  for (const [key] of a.answer.matchAll(/\bL\d{4,9}\b/g)) {
    if (!known.has(Number(key.slice(1)))) mentions.add(key);
    if (mentions.size === 6) break;
  }
  if (!mentions.size) return "";
  const rows = source.lines;
  const items = [...mentions].map(key => {
    const n = Number(key.slice(1));
    const line = rows[n - 1];
    if (!line?.startsWith(key + " ")) return `<li>${key} · No matching source line</li>`;
    const tools = a.tools.flatMap((t, i) => {
      if (t.error || !t.result.split(/\r?\n/).includes(line)) return [];
      const sent = t.sent === null ? "Request unknown" :
        t.sent.split(/\r?\n/).includes(line) ? "Also in request" : "No full row in request";
      return [`<a href="#${id}-tool-${i}">${escapeText(t.name)} · Result ${i + 1}</a> · ${sent}`];
    });
    const context = rows.slice(Math.max(0, n - 2), n + 1)
      .map(row => row.length > 1024 ? row.slice(0, 1024) + "… [see full source]" : row);
    return `<li><details><summary>Look up ${key} · Nearby source</summary>
      ${code(context.join("\n"))}
      ${tools.length ? tools.join("<br>") : "No standalone matching row in a successful result."}
    </details></li>`;
  });
  return `<p class="note">Unverified line mentions · Up to six source lookups</p><ul>${items.join("")}</ul>`;
}

function retryEvidence(retry: NonNullable<Attempt["retry"]>, id: string) {
  const { first, target, lastUsage } = retry;
  return `<details>
    <summary>Retried after an unchanged file · ${escapeText(target)}</summary>
    <p>The first call left this file unchanged. Both calls count toward the total.
    The verifier checked the file from the second call.</p>
    <p>First call · ${number(first.usage.totalTokens)} tokens · Second call · ${number(lastUsage.totalTokens)} tokens</p>
    <strong>First model answer</strong>${code(first.providerAnswer)}
    <strong>First file on disk</strong>${code(first.answer)}
    ${first.tools.map((t, i) => toolResult(t, id + "-first-" + i, true)).join("")}
    <strong>First event order</strong>${code(first.events.join("\n"))}
    <strong>Usage by call</strong>${code(JSON.stringify([first.usage, lastUsage], null, 2))}
  </details>`;
}

function changeCount(outcome: NonNullable<Attempt["outcome"]>) {
  const n = outcome.changes.length;
  return number(n) + " observed change" + (n === 1 ? "" : "s");
}

function observedState(outcome: NonNullable<Attempt["outcome"]>) {
  const { before, after, changes } = outcome;
  const result = before !== after ? "Final state changed" : "Final state unchanged";
  return `<strong>Host observation</strong>
    <p>${result} · ${changeCount(outcome)}</p>
    ${changes.length ? `<ol>${changes.map(change => `<li>${code(change)}</li>`).join("")}</ol>` : ""}
    <details><summary>Full snapshots before and after</summary>
      <strong>Before</strong>${code(before)}
      <strong>After</strong>${code(after)}</details>`;
}

function usageByCall(usage: NonNullable<Attempt["callUsage"]>) {
  return `<details><summary>Tokens by model call</summary>
    <ol>${usage.map(turn =>
      `<li><strong>${number(turn.totalTokens)} tokens</strong><br>
      Fresh input ${number(turn.input)} · Output ${number(turn.output)} ·
      Cache read ${number(turn.cacheRead)} · Cache write ${number(turn.cacheWrite)}</li>`).join("")}
    </ol></details>`;
}

function attempt(name: string, a: Attempt | null, source: Source | undefined, id: string) {
  const heading = `<h3 id="${id}" tabindex="-1">${name} · ${status(a)}</h3>`;
  if (!a) return `<div>${heading}<p>No attempt recorded.</p></div>`;
  const { grade, usage } = a;
  const attached = attachmentCount(a);
  const calls = a.tools.length - attached;
  const files = new Set(a.tools.slice(0, attached).map(t => t.id));
  return `<div>${heading}
    <p class="note">${a.outcome && !a.calls ? "" : number(usage?.totalTokens ?? null) + " tokens · "}${a.calls} model call${a.calls === 1 ? "" : "s"} · ${calls} tool call${calls === 1 ? "" : "s"}${attached ? " · " + attached + " attached file" + (attached === 1 ? "" : "s") : ""} · ${number(a.elapsedMs)} ms</p>
    ${a.error ? code(a.error) : ""}
    ${a.retry ? retryEvidence(a.retry, id) : ""}
    <strong>Agent answer</strong>${a.answer ? captured(a.answer, source) : "<p>No answer recorded.</p>"}
    ${a.providerAnswer !== undefined && a.providerAnswer !== a.answer
      ? `<details open><summary>Original model answer (before edits)</summary>${code(a.providerAnswer)}
        <p class="note">The verifier checks the agent answer above.</p></details>` : ""}
    ${a.outcome ? observedState(a.outcome) : ""}
    ${a.callUsage ? usageByCall(a.callUsage) : ""}
    <div class="row">${grade?.refs.map((r, i) => `<a href="#${id}-ref-${i}">${files.has(r.toolId) ? "Verifier-linked evidence" : "Citation"} ${i + 1} · Line ${r.line}</a>`).join("") || (attached ? "No linked evidence." : "No linked citation.")}</div>
    ${unlinkedLines(a, source, id)}
    ${grade ? `<p>Task ${unscored(a) ? "unscored" : grade.correct ? "correct" : "incorrect"} · ${attached ? "Evidence" : "Citations"} ${grade.citations ? "pass" : "fail"} · Format ${grade.format ? "pass" : "fail"}
      ${grade.unsupported ? " · Unsupported claim" : ""}${grade.abstained ? " · Abstention" : ""}</p>
      <details${a.verified ? "" : " open"}><summary>Verifier checks (${grade.checks.length})</summary>
      <ul>${grade.checks.map(k => `<li><b>${k.pass ? "Pass" : "Fail"}</b> · ${escapeText(k.name)} ${escapeText(k.detail)}</li>`).join("")}</ul></details>`
      : "<p>No grade available.</p>"}
    <details><summary>Attempt, usage and event order</summary>
    <p>Attempt <code>${escapeText(a.id)}</code> · ${escapeText(a.startedAt)}</p>
    <p>Evidence hash <code>${escapeText(a.evidence)}</code></p>
    <p>${usage ? `Input ${number(usage.input)} · Output ${number(usage.output)} · Cache read ${number(usage.cacheRead)} · Cache write ${number(usage.cacheWrite)}` : a.outcome && !a.calls ? "No model calls" : "Usage unknown"}</p>
    ${code(a.events.join("\n"))}</details>
    ${evidence(a, source, id)}
    ${a.tools.map((t, i) => toolResult(t, id + "-tool-" + i, i < attached, source)).join("")}</div>`;
}

function sourcePanel(
  c: Comparison, repeats: number[], base?: Source, candidate?: Source,
) {
  const id = "source-" + repeats[0];
  function fullSource(label: string, source?: Source) {
    return `<h3>${label}</h3>${source
      ? `<p>Group ${escapeText(source.group)} · SHA-256 <code>${escapeText(source.sourceHash)}</code></p>${code(source.source)}`
      : "Unavailable"}`;
  }
  return `<section id="${id}" class="source" tabindex="-1">
    <h2>${escapeText(c.pairs[repeats[0]].caseId)} · Source</h2>
    <nav aria-label="Return to trial">${repeats.map(i => `<a href="#trial-${i}">Trial ${c.pairs[i].trial}</a>`).join("")}</nav>
    ${base && candidate && base.source === candidate.source && base.sourceHash === candidate.sourceHash
      ? fullSource("Full source · Both variants", base)
      : fullSource("Baseline source", base) + fullSource("Candidate source", candidate)}
    <a href="#${id}">Back to trial links</a></section>`;
}

// Share only structurally identical observations in repeats of one case
// and arm. Every timestamp, duration, identifier and seal remains inspectable.
function trialArm(name: string, prefix: string, source: Source | undefined, compact: boolean) {
  let reference: { index: number; trial: number; observed: object } | undefined;
  return (a: Attempt | null, i: number) => {
    const id = prefix + i;
    if (compact && a) {
      const { id: key, evidence, trial, elapsedMs, startedAt, ...observed } = a;
      if (reference && isDeepStrictEqual(observed, reference.observed))
        return `<div><h3 id="${id}" tabindex="-1">${name} · ${status(a)}</h3>
          <p><a href="#${prefix}${reference.index}">Same answer, checks, usage and events as trial ${reference.trial}</a></p>
          <details><summary>Attempt · ${number(elapsedMs)} ms</summary>
          <code>${escapeText(key)}</code> · ${escapeText(startedAt)}<br>Evidence hash <code>${escapeText(evidence)}</code></details></div>`;
      reference = { index: i, trial, observed };
    }
    return attempt(name, a, source, id);
  };
}

function* trials(c: Comparison, groups: Map<string, number[]>, compact: boolean) {
  const cases = (m: Manifest) => new Map(m.cases.map(s => [s.id, s]));
  const base = cases(c.base.manifest), candidate = cases(c.candidate.manifest);
  for (const [key, repeats] of groups) {
    const anchor = "source-" + repeats[0];
    const lookup = (source?: Manifest["cases"][number]) =>
      source && { ...source, anchor, lines: source.source.split(/\r?\n/) };
    const left = lookup(base.get(key)), right = lookup(candidate.get(key));
    const baseline = trialArm("Baseline", "b", left, compact);
    const proposed = trialArm("Candidate", "c", right, compact);
    for (const [position, i] of repeats.entries()) {
      const pair = c.pairs[i];
      const nearby = repeats.length <= 4 ? repeats : repeats.slice(Math.max(0, position - 1), position + 2);
      yield `<article id="trial-${i}" tabindex="-1">
        <div class="row"><h2>${escapeText(key)} · Trial ${pair.trial}</h2>
          <a href="#row-${i}">Back to trial row</a><a href="#change">Candidate diff</a></div>
        <div class="row note"><a href="#${anchor}">Full source${repeats.length > 1 ? " and all repeats" : ""}</a>
        ${repeats.length > 1 ? nearby.map(index => `<a href="#trial-${index}"${index === i ? ' aria-current="true"' : ""}>Trial ${c.pairs[index].trial}</a>`).join("") +
          '<a href="#tasks">All tasks</a>' : ""}</div>
        <div class="arms">${baseline(pair.base, i)}${proposed(pair.candidate, i)}</div>
        <div class="row note"><a href="#row-${i}">Back to trial row</a>
          <a href="#cases">All trials</a><a href="#decision">Decision</a></div>
        </article>`;
    }
    yield sourcePanel(c, repeats, left, right);
  }
}

function changes(c: Comparison, groups: Map<string, number[]>, label: "Regressions" | "Improvements") {
  const cases = label === "Regressions" ? c.regressions : c.improvements;
  if (!cases.length) return "";
  return `<div class="row"><strong>${label}</strong>${cases.map(key => {
    const pair = groups.get(key)?.find(i => {
      const p = c.pairs[i];
      return scoredPair(p.base, p.candidate) &&
        (label === "Regressions" ? p.base?.verified && !p.candidate?.verified : !p.base?.verified && p.candidate?.verified);
    });
    return pair === undefined ? escapeText(key) : `<a href="#trial-${pair}">${escapeText(key)}</a>`;
  }).join(" ")}</div>`;
}

function pairedRisks(c: Comparison) {
  const losses: string[] = [];
  const unsupported: string[] = [];
  const edits: string[] = [];
  for (const [i, { base, candidate, caseId, trial }] of c.pairs.entries()) {
    const link = `<a href="#trial-${i}">${escapeText(caseId)} · ${trial}</a>`;
    if (candidate?.providerAnswer !== undefined && candidate.providerAnswer !== candidate.answer) edits.push(link);
    if (!base || !candidate || !scoredPair(base, candidate)) continue;
    if (base.verified && !candidate.verified) losses.push(link);
    if (!base.grade?.unsupported && candidate.grade?.unsupported) unsupported.push(link);
  }
  function row(title: string, links: string[]) {
    if (!links.length) return "";
    return `<div class="row"><strong>${title} (${links.length})</strong>${links.slice(0, 8).join(" ")}
      ${links.length > 8 ? '<a href="#cases">All trials</a>' : ""}</div>`;
  }
  function retries(side: "base" | "candidate", name: string) {
    const links: string[] = [];
    let tokens = 0, passed = 0;
    for (const [i, pair] of c.pairs.entries()) {
      const attempt = pair[side];
      if (!attempt?.retry) continue;
      tokens += attempt.retry.lastUsage.totalTokens;
      if (attempt.verified) passed++;
      links.push(`<a href="#trial-${i}">${escapeText(pair.caseId)} · ${pair.trial}</a>`);
    }
    if (!links.length) return "";
    return row(name + " retries", links) +
      `<p class="note">${passed} of ${links.length} verified after retry. Second calls used ${number(tokens)} tokens, included in the total.</p>`;
  }
  return row("Lost verification", losses) + row("New unsupported flags", unsupported) +
    retries("base", "Baseline") + retries("candidate", "Candidate") + row("Edited candidate answers", edits);
}

function identity(c: Comparison) {
  const base = c.base.manifest;
  const candidate = c.candidate.manifest;
  const proposal = candidate.proposal;
  return `<section id="change" tabindex="-1">
    <h2>Candidate change</h2>
    ${proposal ? `<p>${escapeText(proposal.hypothesis)}</p>
      <p class="note">Parent <code>${escapeText(proposal.parent)}</code><br>
      Candidate <code>${escapeText(proposal.hash)}</code></p>
      <strong>Diff · ${escapeText(proposal.path)}</strong>${code(proposal.diff)}`
      : "<p>No proposal recorded.</p>"}
    <details><summary>Task, run IDs and runtime</summary>
    <p>Comparison <code>${escapeText(c.id)}</code> · Version ${c.version}</p>
    <p>${base.series ? "Both manifests bind this pair to the candidate hash." : "No pair binding in these manifests. Check the original run records."}</p>
    ${[base, candidate].map((m, i) => `<h3>${i === 0 ? "Baseline" : "Candidate"} · ${escapeText(m.id)}</h3>
      ${code(m.task)}
      <p>${escapeText(m.split)} · ${m.trials} trials per case · ${number(m.timeoutMs)} ms limit · Seed ${m.seed}</p>
      ${code(m.runtime)}
      <p>Identity <code>${escapeText(m.identity)}</code><br>Source <code>${escapeText(m.sourceHash)}</code><br>
      Verifier <code>${escapeText(m.verifier)}</code><br>Adapter <code>${escapeText(m.adapter)}</code></p>`).join("")}
    </details></section>`;
}

type Tests = ReturnType<typeof assessTests>;

function candidateTests(c: Comparison, eligible: boolean, tests: Tests) {
  const { quality: q, failures: { unchanged, added } } = tests;
  const first = q.rows.findIndex(row => row.status !== "pass");
  const issue = first < 0 ? "" :
    `<a href="#trial-${first}">Inspect ${escapeText(q.rows[first].caseId)} · Trial ${q.rows[first].trial}</a>`;
  const failures = q.failed
    ? `${unchanged} carried over · ${added} new failure${added === 1 ? "" : "s"}`
    : "";
  if (!eligible) {
    const tone = q.status === "pass" ? "good" : q.status === "fail" ? "bad" : "wait";
    return `<p><strong class="${tone}">${qualityLine(q)}</strong>
      ${c.base.manifest.measurement === "fixture" ? "Synthetic fixture." : failures} ${issue}</p>`;
  }
  // Here promotion eligibility already passed. The default release gate also
  // requires every trial to pass, including failures inherited from the parent.
  const passed = q.status === "pass";
  return `<div class="policy ${passed ? "good" : "wait"}">
    <strong>${passed ? "Default release checks passed" : "Release checks still block deployment"}</strong>
    <p>${q.passed}/${q.expected} passed${failures ? " · " + failures : ""}${q.unknown ? " · " + q.unknown + " unknown" : ""}</p>
    <p class="note">${passed ? "Review before deployment." : "Every trial must pass. " + issue}</p>
    </div>`;
}

// A small repair can pass every test without meeting the relative growth target.
// Keep the original verdict prominent for regressions and cost overruns.
function reliabilityCeiling(c: Comparison, tests: Tests) {
  const baseline = c.totals.base.verified;
  const r = c.reliability;
  if (!r || c.verdict !== "reject" || !baseline || tests.quality.status === "unknown") return null;
  if (tests.failures.added || (r.tokenChange ?? 0) > 10 || (r.timeChange ?? 0) > 10) return null;
  const maximum = 100 * (c.expected - baseline) / baseline;
  if (maximum >= 20) return null;

  const heading = c.wins ? `${c.wins} more verified trial${c.wins === 1 ? "" : "s"}` : "Verified counts tied";
  const reason = maximum === 0
    ? `The baseline already verified all ${c.expected} trials.`
    : `The baseline verified ${baseline}/${c.expected} trials. A perfect score of ${c.expected}/${c.expected} raises that count by only ${percent(maximum)}.`;
  const { split, series } = c.base.manifest;
  const trial = c.pairs.findIndex(p => !p.base?.verified && p.candidate?.verified);
  const repair = split === "dev" && series && trial >= 0
    ? `<p>Check a specific repair with your development bundle. For <code>ID</code>, choose an improved case such as
        <a href="#trial-${trial}">${escapeText(c.pairs[trial].caseId)}</a>.</p>
      <pre><code>agent-lab verify-fix DEV_BUNDLE --case ID</code></pre>`
    : "";
  return {
    heading,
    policy: `<div class="policy wait">
      <strong>Automatic promotion rejected</strong>
      <p>${escapeText(reason)} The policy requires at least a 20% relative gain.</p>
      <p>Keep the current baseline.</p>${repair}
    </div>`,
  };
}

function baselinePolicy(c: Comparison, d: Decision | null, severity: string, tests: Tests, saved?: SavedVersion) {
  if (!d) return '<p class="note">Keep the current baseline. This comparison does not qualify for local promotion.</p>';
  const { metrics, evidence } = d;
  const { groups, trials, focus } = evidence;
  const change = (n: number | null) => n === null ? "unknown" : signed(n) + "%";
  const i = focus && c.pairs.findIndex(p => p.caseId === focus.caseId && p.trial === focus.trial);
  const link = focus && i !== null && i >= 0
    ? ` <a href="#trial-${i}">Inspect ${escapeText(focus.caseId)} · Trial ${focus.trial}</a>`
    : "";
  const usage = `Total tokens ${change(metrics.tokenChange)} · Total time ${change(metrics.timeChange)}`;
  const sample = `${groups} task group${groups === 1 ? "" : "s"} · ${trials} trial${trials === 1 ? "" : "s"} per case`;
  const rules = `<details><summary>How Agent Lab evaluates a new baseline</summary>
      ${d.action === "promote" ? displayReasons(c, d.reasons).map(r => `<p>${escapeText(r)}</p>`).join("") : ""}
      <p>Alongside the ${c.reliability ? "reliability" : "efficiency"} target,
      promotion requires a locked final comparison with independent provider measurements,
      at least two task groups and two trials per case. Every trial must finish. Previously
      verified and correct answers must remain so, with no new unsupported claims.
      Total tokens and time may each rise by at most 10%.</p>
      <p>${sample}. Release checks also require every trial to pass. This report uses the default checks.</p>
    </details>`;
  if (d.action !== "promote") return `<div class="policy ${severity}">
    <strong>Keep the current baseline</strong>
    <p>${escapeText(d.next)}${link}</p>
    <p class="note">${sample} · ${usage}</p>
    </div>${rules}`;
  const explanation = saved
    ? `${saved.previous} remains available. Your application is unchanged.`
    : "This comparison does not change version history. Check <code>agent-lab history</code> in the original project.";
  const gain = c.reliability
    ? `${metrics.wins} more verified trial${metrics.wins === 1 ? "" : "s"}`
    : `${percent(c.savings)} fewer tokens per verified result`;
  return `<p>${explanation}</p>
    <div class="outcome"><div class="policy good">
      <strong>${saved ? gain : "Eligible for the next local baseline"}</strong>
      <p>${metrics.base.verified} → ${metrics.candidate.verified} of ${metrics.expected} verified · ${metrics.losses} lost</p>
      <p class="note">${usage}</p>
    </div>${candidateTests(c, true, tests)}</div>
    ${saved ? nextSteps(saved) : ""}${rules}`;
}

export function* download(original: Comparison) {
  const json = JSON.stringify(original);
  checkForCredentials(json);
  const data = Buffer.from(json);
  // Base64 padding belongs only at the end. Preserve multi-byte UTF-8.
  const size = 3 * 32768;
  for (let start = 0; start < data.length; start += size)
    yield data.toString("base64", start, start + size);
}

// A historical record can be large. Reassess its sealed runs once for this
// report and return the same view to the terminal. Never cache across reads.
function reportView(original: Comparison) {
  const reassessed = original.policy ? undefined : assessRuns(original.base, original.candidate);
  const c = reassessed?.current ?? original;
  const probes = [c.base, c.candidate].some(run => run.attempts.some(unscored));
  const timeout = c.totals.base.timeouts + c.totals.candidate.timeouts > 0;
  const policy = c.verdict === "ship" || probes || timeout ||
    (c.verdict === "inconclusive" && c.base.manifest.measurement === "provider")
    ? reassessed?.policy ?? decide(c) : null;
  return { current: c, policy, probes, timeout, reassessed } as const;
}

function* reportParts(original: Comparison, recorded: boolean, saved?: SavedVersion, view = reportView(original)) {
  const { current: c, probes, timeout, policy } = view;
  const digest = createHash("sha256").update(styles).digest("base64");
  const counts = scoredCounts(c);
  const collected = c.pairs.filter(p => p.base && p.candidate).length;
  const compact = c.pairs.length > 256;
  const { base, candidate } = c.totals;
  const decision=policy && (policy.action==="reject" || c.verdict==="ship" || probes || timeout) ? policy : null;
  const eligible = decision?.action === "promote";
  if (saved && (recorded || !eligible))
    throw Error("A saved version requires a promoted local iteration.");
  const tests = assessTests(c);
  const ceiling = reliabilityCeiling(c, tests);
  const heading = saved ? `Saved ${saved.current} as the local baseline`
    : eligible ? "Measured improvement" : ceiling?.heading ?? decision?.action ?? c.verdict;
  const reasons = eligible ? [] : displayReasons(c, decision?.reasons ?? c.reasons)
    .filter(reason => !ceiling || reason !== "Observed verified gain below 20%.");
  const reasonList = reasons.length ? `<ul>${reasons.map(reason => `<li>${escapeText(reason)}</li>`).join("")}</ul>` : "";
  const offline = offlineEffects(c);
  const severity = eligible ? "good" :
    ceiling || heading === "hold" || heading === "illustrative" || heading === "inconclusive" ? "wait" : "bad";
  const measurement = c.base.manifest.measurement;
  const groups = new Map<string, number[]>();
  c.pairs.forEach((p, i) => {
    if (!groups.has(p.caseId)) groups.set(p.caseId, []);
    groups.get(p.caseId)!.push(i);
  });
  const tasks = taskIndex(c, groups);
  yield `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${digest}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(heading)} · Agent Lab comparison</title>
<style>${styles}</style></head>
<body${compact ? ' class="large"' : ""}>
<header><strong>Agent Lab</strong><nav aria-label="Report">
  ${tasks ? '<a href="#tasks">Tasks</a>' : ""}<a href="#cases">Trials</a><a href="#change">Candidate diff</a>
  <a download="comparison.json" href="data:application/json;base64,`;
  yield* download(original);
  yield `">Download JSON</a>
</nav></header>
<main>
<section id="decision" tabindex="-1">
  <div class="label">${recorded ? "Recorded example" : "Executed runs"}${c.reliability ? " · Reliability" : ""} · ${escapeText(c.base.manifest.split)} · ${escapeText(measurement)} usage</div>
  ${eligible || ceiling ? "" : `<p>${offline ? "Did the candidate perform the right actions and return the right answer?" : c.reliability ? "Did more answers pass verification within the token and time limits?"
    : "Did the candidate reduce token use while preserving verified results?"}</p>`}
  <h1 class="${severity}">${escapeText(heading)}</h1>
  ${original.policy ? "" : `<p class="note">Recorded verdict (policy 1) · ${escapeText(original.verdict)}. Metrics and recommendations use policy 2. Download JSON to review the original record.</p>`}
  ${ceiling ? "" : reasonList}
  ${eligible ? "" : candidateTests(c, false, tests)}
  ${ceiling ? ceiling.policy + reasonList : baselinePolicy(c, decision, severity, tests, saved)}
  <div class="metrics">
    <div>Verified · Baseline → Candidate<strong>${counts.scored ? counts.base + " → " + counts.candidate : "No scored pairs"}</strong></div>
    ${timeout ? `<div>Timed out · Unscored<strong>${base.timeouts + candidate.timeouts}</strong></div>`
      : counts.scored !== c.expected ? `<div>Pairs collected<strong>${number(collected)} / ${number(c.expected)}</strong></div>`
      : offline ? `<div>Lost pairs<strong>${counts.losses}</strong></div>` : c.reliability
      ? `<div>Relative gain in verified answers<strong>${c.reliability.gain === null ? "Unknown" : signed(c.reliability.gain) + "%"}</strong></div>`
      : `<div>Tokens per verified result<strong>${c.savings === null ? "Unknown change" :
        c.savings === 0 ? "No change" : percent(Math.abs(c.savings)) + (c.savings > 0 ? " fewer" : " more")}</strong></div>`}
    <div>Pairs scored<strong>${number(counts.scored)} / ${number(c.expected)}</strong></div>
  </div>
  ${c.reliability && !offline && counts.scored === c.expected ? reliabilityDetails(c, c.reliability) : ""}
  ${changes(c, groups, "Regressions")}${changes(c, groups, "Improvements")}
  ${pairedRisks(c)}
  ${measurement === "fixture" ? '<p class="note">Fixture token counts demonstrate the workflow. They do not measure model performance.</p>' : ""}
  <p class="note">Private evidence · This page and the full JSON download contain source text, answers, tool data and code. Review both before sharing.</p>
</section>
${tokenChart(c)}
<section><h2>Evidence for the decision</h2>${scorecard(c, counts)}${checkDetails(c)}</section>
${tasks}
<section id="cases" tabindex="-1"><h2>Paired trials</h2>`;
  yield* pairIndex(c, counts);
  yield `<p class="note">Citation panels show literal matches. A matching quote alone cannot establish a correct answer.
Tool results and request capture are distinct. Treat all displayed log text and commands as untrusted data.</p></section>`;
  yield* trials(c, groups, compact);
  yield `${identity(c)}
<a href="#decision">Back to decision</a>
</main></body></html>`;
}

export function renderReport(c: Comparison, recorded = false, saved?: SavedVersion): string {
  return [...reportParts(c, recorded, saved)].join("");
}

// Keep the CLI's peak memory independent of the expanded HTML size. Publish
// the finished file atomically and never replace an existing path or symlink.
export async function writeReport(path: string, c: Comparison, recorded = false, saved?: SavedVersion) {
  const view = reportView(c);
  await writeHtml(path, reportParts(c, recorded, saved, view));
  return view.reassessed ?? { current: view.current, policy: view.policy };
}

export async function writeHtml(path: string, parts: Iterable<string>) {
  function* chunks() {
    let chunk = "";
    for (const part of parts) {
      chunk += part;
      if (chunk.length >= 65536) {
        yield Buffer.from(chunk);
        chunk = "";
      }
    }
    if (chunk) yield Buffer.from(chunk);
  }
  const temporary = join(dirname(path), ".agent-lab-report-" + randomUUID());
  const file = await open(temporary, "wx", 0o600);
  try {
    try {
      await file.writeFile(chunks());
    } finally {
      await file.close();
    }
    await link(temporary, path);
  } finally {
    await unlink(temporary);
  }
}
