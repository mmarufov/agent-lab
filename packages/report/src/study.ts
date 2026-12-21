import { createHash } from "node:crypto";
import type { Attempt, Comparison } from "../../contracts/src/experiment";
import { tokenBreakdown } from "../../runner/src/usage";
import type { gate } from "../../runner/src/gate";
import { download, escapeText as text, styles, tokenChart, writeHtml } from "./index";

export type Study = {
  key: string;
  title: string;
  change: string;
  finding: string;
  scope: string;
  errors: string;
  dev: Comparison;
  final: Comparison;
  answers: Map<string, string>;
  release: ReturnType<typeof gate>["result"];
};

const css = styles + `
:root { --blue:#176149; --tint:#e6f5ed; --paper:#fdfdfc; --ink:#191c1b; --sub:#55605a; --wash:#f2f4f2 }
@media (prefers-color-scheme:dark) {
  :root { --blue:#75deaf; --tint:#173027; --paper:#101211; --ink:#f0f3f0; --sub:#b0b9b2; --wash:#1c201e }
}
body { max-width:67rem }
header strong::before { transform:rotate(45deg);border-radius:1px }
.intro { margin:2rem 0 }
.intro p { max-width:46rem }
h1 { margin:.45rem 0 .75rem; font-size:clamp(2rem,4vw,2.7rem) }
h2 { font-size:1.7rem; margin-top:.4rem; margin-bottom:.35rem }
h3 { margin:1rem 0 .5rem }
.overview { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(20rem,100%),1fr)); gap:.9rem; margin-top:1.4rem }
.overview a { display:block; border:1px solid var(--line); color:var(--ink); background:var(--wash); border-radius:10px; padding:1.05rem 1.2rem; text-decoration:none }
.overview a:hover,.overview a:focus-visible { border-color:var(--blue); background:var(--tint) }
.overview strong { display:block; font-size:clamp(1.35rem,3vw,1.9rem); letter-spacing:-.04em; margin:.25rem 0 }
.overview .label { color:var(--blue) }
.overview small { display:block }
.study { margin-top:1.7rem; border-top:2px solid var(--ink); padding-top:1.3rem }
.token-chart { margin-top:1rem; padding-top:1rem }
.token-chart h2 { font-size:1.1rem; margin:0 }
.stats { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(12rem,100%),1fr)); gap:1rem; margin:1.15rem 0 }
.stats span { color:var(--sub);font-size:.875rem }
.stats strong { display:block;font-size:1.35rem;letter-spacing:-.03em }
details summary { padding:.6rem 0 }
details[open] { padding-bottom:.75rem }
details pre { max-height:24rem; overflow:auto; font-size:.78rem }
.result { display:grid; grid-template-columns:1.1fr 1fr 1fr 1fr; align-items:center; gap:.4rem; font-size:.84rem }
.result span:not(:first-child) { text-align:right; font-family:ui-monospace,monospace }
.results { color:var(--sub); padding-bottom:.65rem }
summary .result span:first-child::before { content:"+"; margin-right:.45rem }
details[open] > summary .result span:first-child::before { content:"−" }
summary:has(.result) { list-style:none; color:var(--ink) }
summary::-webkit-details-marker { color:var(--blue) }
summary:has(.result)::-webkit-details-marker { display:none }
@media(max-width:37rem) {
  .result { font-size:.73rem }
  .result span:not(:first-child) { font-family:inherit }
  .stats { grid-template-columns:1fr 1fr }
  .stats strong { font-size:1.12rem }
  .intro { margin-top:1.6rem }
}
`;

function receipt(name: string, side: Attempt | null) {
  const sent = side?.tools.find(tool => tool.name === "checks")?.sent;
  if (!sent || !side?.usage) throw Error("Expected a complete SDK tool receipt.");
  return `<div><strong>${name} · ${side.usage.totalTokens.toLocaleString("en-US")} tokens</strong>
    <p class="note">${Buffer.byteLength(sent).toLocaleString("en-US")} bytes sent as the tool response · ${side.elapsedMs} ms</p>
    <pre tabindex="0" aria-label="${name} tool response">${text(JSON.stringify(JSON.parse(sent), null, 2))}</pre></div>`;
}

function* details(study: Study) {
  const { final, answers, dev, release } = study;
  const { base, candidate } = final.totals;
  const stat = (name: string, value: string) => `<div><span>${name}</span><strong>${text(value)}</strong></div>`;
  const seconds = (ms: number) => (ms / 1000).toFixed(1) + "s";
  yield `<section class="study" tabindex="-1" id="${text(study.key)}">
    <div class="label">${text(study.key)} · ${text(study.scope)}</div>
    <h2>${text(study.title)}</h2>
    <p>${text(study.change)}</p>
    <div class="stats">
      ${stat("Verified", base.verified + " → " + candidate.verified + " / " + final.expected)}
      ${stat("Fixed · Lost", release.delta.fixed.length + " · " + release.delta.lost.length)}
      ${stat("Elapsed time", seconds(base.elapsedMs) + " → " + seconds(candidate.elapsedMs))}
      ${stat("Model calls", base.calls + " → " + candidate.calls)}
    </div>
    <p>${text(study.finding)}</p>
    <p><strong>${release.selection === "promote" ? "Keep for review" : "Review the decision"}</strong> ·
      <span class="${release.status === "pass" ? "good" : "bad"}">Release checks ${release.status}</span></p>
    <p class="note">Candidate · ${text(study.errors)}. ${release.quality.failed} failed trials overall.</p>
    ${tokenChart(final)}
    <details><summary>Inspect the code change</summary><pre tabindex="0">${text(final.candidate.manifest.proposal!.diff)}</pre></details>
    <details><summary>Development results and decision rules</summary>
      <p>Development verified ${dev.totals.base.verified} → ${dev.totals.candidate.verified} of ${dev.expected}. The results above use a separate held-out set.</p>
      <p>${text(release.selectionReasons.join(" "))}</p>
      <p>Local promotion measures the benefit of a change. The release check additionally requires every answer and tool check to pass. Nothing was deployed.</p>
      <a download="${text(study.key)}-development.json" href="data:application/json;base64,`;
  yield* download(dev);
  yield `">Development JSON</a> · <a download="${text(study.key)}-validation.json" href="data:application/json;base64,`;
  yield* download(final);
  yield `">Held-out JSON</a></details>
    <h3>Inspect a trial</h3>
    <p class="note">Expand any row to compare what the model received. Each answer must match the independent label, including the blocking run ID.</p>
    <div class="result results"><span>Case / Trial</span><span>Expected</span><span>Baseline</span><span>Candidate</span></div>`;
  for (const { caseId, trial, base: before, candidate: after } of final.pairs) {
    const answer = (a: Attempt | null) =>
      `<span class="${a?.verified ? "good" : "bad"}">${text(a?.answer ?? "Missing")}${a?.verified ? " ✓" : " ×"}</span>`;
    yield `<details><summary><span class="result"><span>${text(caseId)} / ${trial}</span>
        <span>${text(answers.get(caseId)!)}</span>${answer(before)}${answer(after)}</span></summary>
      <p>${text(before?.tools[0].sent ?? "")}</p>
      <div class="arms">${receipt("Baseline", before)}${receipt("Candidate", after)}</div></details>`;
  }
  yield '<a href="#top">Back to overview</a></section>';
}

function overview({ key, final, scope }: Study, i: number) {
  const { quality, changePercent } = tokenBreakdown(final);
  const headline = final.reliability
    ? quality.base + " → " + quality.candidate + " / " + final.expected + " verified"
    : changePercent === null ? "Unknown token change"
    : Math.abs(changePercent).toFixed(1) + (changePercent <= 0 ? "% fewer tokens" : "% more tokens");
  const context = final.reliability ? quality.wins + " fixes · " + quality.losses + " lost passes"
    : quality.base + " → " + quality.candidate + " verified · " + quality.losses + " lost passes";
  return `<a href="#${text(key)}"><span class="label">0${i + 1} / ${text(key)} ↘</span>
    <strong>${text(headline)}</strong><span>${text(context)}</span><small>${text(scope)}</small></a>`;
}

function* page(studies: Study[]) {
  const digest = createHash("sha256").update(css).digest("base64");
  yield `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${digest}'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>CI triage · Agent Lab</title><style>${css}</style></head>
    <body id="top"><header><strong>Agent Lab</strong><nav aria-label="Experiments">${studies.map((s, i) =>
      `<a href="#${text(s.key)}">0${i + 1} / ${text(s.key)}</a>`).join("")}</nav></header>
    <main><div class="intro"><div class="label">Vercel AI SDK · ToolLoopAgent · Offline replay</div>
      <h1>Which check blocks the merge?</h1>
      <p>The agent must reply <code>CLEAR</code> or cite the first blocking run. We changed what its tool sends to the model, then used Agent Lab to check every answer against the same CI rules.</p>
      <div class="overview">${studies.map(overview).join("")}</div>
      <p class="note">Qwen3 8B on a Mac · Fictional CI snapshots · Separate test sets. The second experiment uses 6 clear and 6 blocked requests. Compare each change with its own baseline.</p>
    </div>`;
  for (const study of studies) yield* details(study);
  yield `<section><h2>When to use a rule</h2><p>A deterministic check given the structured rows matched all 27 case labels. Use it for a fixed merge policy. These experiments measure how a tool-using model handles changes to its input, including how often it points to the wrong run.</p></section></main></body></html>`;
}

export function writeStudy(path: string, studies: Study[]) {
  return writeHtml(path, page(studies));
}
