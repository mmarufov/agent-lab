"use client";

import { reviewedStatus } from "@/verification/types";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowRight,
  Check,
  CodeXml,
  FileDiff,
  GitPullRequest,
  Play,
} from "lucide-react";
import {
  Alert,
  duration,
  type Detail,
  type RunDetail,
  type Proposal,
  request,
  RunLink,
  Status,
  useDetail,
  useRuns,
  stamp,
} from "./shared";
import { matchedTicketPair } from "@/verification/compare";
import { Records } from "./run";

function Comparison({
  original,
  candidate,
}: {
  original: RunDetail;
  candidate: RunDetail;
}) {
  const metrics = (r: RunDetail) =>
    [
      ["Persisted tickets", r.tickets.length],
      ["Mapper contract", r.variant === "baseline" ? "Not required" : r.contract ? (r.contract.passed ? "Passed" : "Failed") : "Unverified"],
      ["Fault receipts", r.events.filter((e) => e.kind === "fault").length],
      ["Tool attempts", r.attempts],
      ["Duration", duration(r.durationMs)],
      [
        "Assertions passed",
        `${r.assertions.filter((a) => a.passed).length} / ${r.assertions.length}`,
      ],
    ] as const;
  const before = metrics(original),
    after = metrics(candidate);
  const aligned = matchedTicketPair(original, candidate);
  return (
    <section className="vf-section">
      <div className="vf-section-bar">
        <h2>Observed outcomes</h2>
      </div>
      <div className="vf-compare">
        <div className="vf-compare-head">
          <span>Observed result</span>
          <div>
            <small>Before</small>
            <Link href={`/verification/${original.id}`}>
              Baseline <ArrowRight size={12} />
            </Link>
            <Status value={reviewedStatus(original)} />
          </div>
          <div>
            <small>After</small>
            <Link href={`/verification/${candidate.id}`}>
              Candidate <ArrowRight size={12} />
            </Link>
            <Status value={reviewedStatus(candidate)} />
          </div>
        </div>
        {before.map(([name, value], i) => (
          <div key={name}>
            <span>{name}</span>
            <samp>{value}</samp>
            <samp>{after[i][1]}</samp>
          </div>
        ))}
        <div className="vf-comp-ids">
          <span>Ticket IDs</span>
          {[original, candidate].map((r) => (
            <div key={r.id}>
              {r.tickets.length ? (
                r.tickets.map((t) => (
                  <code key={t.id} title={t.id}>
                    {t.id.slice(0, 8)}
                  </code>
                ))
              ) : (
                <small>None recorded</small>
              )}
            </div>
          ))}
        </div>
        <div>
          <span>Model usage / cost</span>
          <small>Unmeasured</small>
          <small>Unmeasured</small>
        </div>
      </div>
      <p className="vf-receipt-note">
        {aligned ? <Check size={14} /> : <CodeXml size={14} />}
        {aligned
          ? "Matched scenario, model, assertions and runtime. Candidate contract checked."
          : "Unverified comparison. Complete, matched runs and a mapper contract are required."}
      </p>
      <details className="vf-panel vf-disclosure">
        <summary>Compare assertions, fault receipts and records</summary>
        <div className="vf-table-scroll">
          <table className="vf-run-table">
            <thead>
              <tr>
                <th>Assertion</th>
                <th>Baseline</th>
                <th>Candidate</th>
              </tr>
            </thead>
            <tbody>
              {Array.from(
                new Set(
                  [...original.assertions, ...candidate.assertions].map(
                    (a) => a.id,
                  ),
                ),
              ).map((id) => {
                const a = original.assertions.find((x) => x.id === id),
                  b = candidate.assertions.find((x) => x.id === id);
                const observed = (x: typeof a) =>
                  x ? (
                    <span className={x.passed ? "vf-good" : "vf-bad"}>
                      {x.passed ? "Passed" : "Failed"} · {String(x.actual)}
                    </span>
                  ) : (
                    "Unavailable"
                  );
                return (
                  <tr key={id}>
                    <td>{(a ?? b)?.label}</td>
                    <td>{observed(a)}</td>
                    <td>{observed(b)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="vf-pair">
          {[original, candidate].map((r) => (
            <div key={r.id}>
              <h3 className="vf-cap">{r.variant}</h3>
              <Records run={r} />
              <h4>Fault receipts</h4>
              {r.events
                .filter((e) => e.kind === "fault")
                .map((e) => (
                  <p className="vf-fault-receipt" key={e.seq}>
                    #{e.seq} · {e.title}
                    <br />
                    {String(e.data.phase ?? "")} · attempt{" "}
                    {String(e.data.attempt ?? "unknown")}
                  </p>
                ))}
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}
function Diff({ proposal }: { proposal: Proposal }) {
  const usageFields = [
    ["inputTokens", "input"],
    ["outputTokens", "output"],
    ["reasoningTokens", "reasoning"],
    ["cacheReadTokens", "cache read"],
    ["cacheWriteTokens", "cache write"],
  ] as const;
  const usage = usageFields.flatMap(([key, label]) => {
    const count = proposal.usage?.[key];
    return typeof count === "number"
      ? [count.toLocaleString("en-US") + " " + label]
      : [];
  });
  return (
    <section className="vf-panel vf-diff">
      <header>
        <h2>
          <FileDiff size={15} /> Proposed source diff
        </h2>
        <span className="vf-small">{proposal.model ?? "fx"}</span>
      </header>
      {proposal.diff ? (
        <pre>
          {proposal.diff
            .trimEnd()
            .split("\n")
            .map((line, i) => (
              <span
                key={i}
                data-change={
                  /^[+][^+]/.test(line)
                    ? "add"
                    : /^-[^-]/.test(line)
                      ? "del"
                      : "ctx"
                }
              >
                {line || " "}
              </span>
            ))}
        </pre>
      ) : (
        <p className="vf-placeholder">
          {proposal.status === "generating"
            ? "fx is investigating the failure and preparing a candidate."
            : "No candidate diff was produced."}
        </p>
      )}
      {(usage.length > 0 || proposal.durationMs !== null) && (
        <p className="vf-proposal-usage">
          {proposal.durationMs !== null && (
            <>Generation {duration(proposal.durationMs)} </>
          )}
          {usage.length > 0 && (
            <>· Provider-reported tokens: {usage.join(" / ")}</>
          )}
        </p>
      )}
      {proposal.error && (
        <p className="vf-alert" role="alert">
          {proposal.error}
        </p>
      )}
    </section>
  );
}
function SavedReplays({ originalId }: { originalId: string }) {
  const { data } = useRuns();
  const runs = data?.runs.filter((run) => run.parentId === originalId) ?? [];
  if (!runs.length) return null;
  return (
    <section className="vf-section">
      <div className="vf-section-bar">
        <h2>Saved replays</h2>
        <span className="vf-counter">{runs.length}</span>
      </div>
      <div className="vf-scenario-list">
        {runs.map((run) => (
          <Link href={`/verification/${run.id}/repair`} key={run.id}>
            <span>
              <strong>Compare replay {run.id.slice(0, 8)}</strong>
              <small>
                {stamp(run.startedAt)} · {duration(run.durationMs)}
              </small>
            </span>
            <Status value={reviewedStatus(run)} />
          </Link>
        ))}
      </div>
    </section>
  );
}

function Workspace({
  detail,
  refresh,
}: {
  detail: Detail;
  refresh: () => void;
}) {
  const router = useRouter();
  const { run, proposals, parent, candidateId } = detail;
  const original = parent ?? run;
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState<"generate" | "replay" | null>(null);
  const [error, setError] = useState("");
  const selected =
    proposals.find((p) => p.id === (parent ? candidateId : picked)) ??
    (parent ? undefined : proposals[0]);
  const generating = proposals.some((p) => p.status === "generating");
  async function generate() {
    setBusy("generate");
    setError("");
    try {
      const p = await request<Proposal>(
        `/api/verification/${original.id}/repair`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        },
      );
      setPicked(p.id);
      refresh();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not generate a candidate.",
      );
      refresh();
    } finally {
      setBusy(null);
    }
  }
  async function replay() {
    if (!selected) return;
    setBusy("replay");
    setError("");
    try {
      const r = await request<{ id: string }>("/api/verification", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ candidateId: selected.id }),
      });
      router.push(`/verification/${r.id}/repair`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not replay candidate.");
    } finally {
      setBusy(null);
    }
  }
  return (
    <>
      <RunLink id={run.id} />
      <div className="vf-heading">
        <div>
          <div className="vf-eyebrow">
            Repair workspace <b>/</b> <code>{run.id.slice(0, 8)}</code>
          </div>
          <h1>{parent ? "Repair comparison" : "Review a repair"}</h1>
          <p>{original.scenario.name} · Support agent</p>
        </div>
        {!parent && original.runtimeHash && original.status === "failed" && (
          <button className="vf-primary" disabled={!!busy} onClick={generate}>
            <GitPullRequest size={14} />
            {busy === "generate"
              ? "Generating repair…"
              : generating
                ? "Retry generation"
                : proposals.length
                  ? "Generate another candidate"
                  : "Generate fx repair"}
          </button>
        )}
      </div>
      <Alert message={error} />
      {!parent && !original.runtimeHash && (
        <p className="vf-placeholder">
          This historical run predates runtime fingerprints. Start a fresh baseline in the{" "}
          <Link href="/verification/scenarios">scenario builder</Link> to generate or replay a repair.
        </p>
      )}
      {parent ? (
        <Comparison original={original} candidate={run} />
      ) : (
        <div className="vf-feature">
          <div className="vf-icon-square">
            <GitPullRequest size={20} />
          </div>
          <div>
            <span className="vf-eyebrow">Original outcome</span>
            <h2>
              {original.assertions.filter((a) => !a.passed).length} failed
              assertion
              {original.assertions.filter((a) => !a.passed).length === 1
                ? ""
                : "s"}
            </h2>
            <p>
              {original.tickets.length} ticket rows recorded ·{" "}
              {original.events.filter((e) => e.kind === "fault").length} fault
              receipts
            </p>
          </div>
          <Status value={reviewedStatus(original)} />
        </div>
      )}
      {!parent && proposals.length > 1 && (
        <label className="vf-proposal-select">
          Repair attempt
          <select
            value={selected?.id ?? ""}
            onChange={(e) => setPicked(e.target.value)}
          >
            {proposals.map((p, i) => (
              <option value={p.id} key={p.id}>
                {p.id.slice(0, 8)} · {p.status} ·{" "}
                {i === 0 ? "latest" : "earlier"}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected ? (
        <>
          <Diff proposal={selected} />
          <div className="vf-replay-bar">
            <div>
              <strong>
                {parent ? "Replayed implementation" : "Candidate verification"}
              </strong>
              <p>
                {parent
                  ? `Source digest ${run.sourceHash.slice(0, 16)}`
                  : "Run the original scenario and assertions against this change."}
              </p>
            </div>
            {!parent && original.runtimeHash && selected.status === "proposed" && (
              <button className="vf-primary" disabled={!!busy} onClick={replay}>
                <Play size={13} />
                {busy === "replay" ? "Starting replay…" : "Replay candidate"}
              </button>
            )}
          </div>
        </>
      ) : (
        <section className="vf-panel">
          <header>
            <h2>
              <FileDiff size={16} /> Candidate source
            </h2>
          </header>
          <p className="vf-placeholder">
            {parent
              ? "The source proposal for this replay is unavailable."
              : original.status === "failed"
                ? "Generate a repair to inspect its source diff before replaying it."
                : "Generate a repair from a baseline with a failed assertion."}
          </p>
        </section>
      )}
      {!parent && <SavedReplays originalId={run.id} />}
    </>
  );
}
export function RepairView({ id }: { id: string }) {
  const { data, error, refresh } = useDetail(id);
  return (
    <>
      <Alert message={error} retry={refresh} />
      {data ? (
        <Workspace detail={data} refresh={refresh} />
      ) : (
        <p role="status">Loading repair workspace…</p>
      )}
    </>
  );
}
