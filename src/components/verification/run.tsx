"use client";

import { reviewedStatus } from "@/verification/types";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowDownRight,
  Braces,
  Check,
  ChevronDown,
  CircleX,
  Database,
  GitPullRequest,
  ListTree,
  Search,
  ShieldCheck,
  Square,
} from "lucide-react";
import type { EventKind, RunEvent } from "@/verification/types";
import { expectations } from "@/verification/types";
import {
  Alert,
  BackToRuns,
  duration,
  faults,
  request,
  type RunDetail,
  stamp,
  Status,
  useDetail,
} from "./shared";

export function elapsed(at: string, start: string) {
  return Math.max(0, Date.parse(at) - Date.parse(start));
}
export function Assertions({ run }: { run: RunDetail }) {
  return (
    <section className="vf-panel">
      <header>
        <h2>
          <ShieldCheck size={15} /> Independent assertions
        </h2>
        <span className="vf-counter">
          {run.assertions.filter((a) => a.passed).length}/
          {run.assertions.length}
        </span>
      </header>
      {run.assertions.length ? (
        <ul className="vf-assertions">
          {run.assertions.map((a) => (
            <li key={a.id}>
              <span
                className={a.passed ? "vf-good" : "vf-bad"}
                aria-label={a.passed ? "Passed" : "Failed"}
              >
                {a.passed ? <Check size={15} /> : <CircleX size={15} />}
              </span>
              <div>
                <strong>{a.label}</strong>
                <small>
                  Expected <code>{String(a.expected)}</code>
                  <span> · </span>Observed <code>{String(a.actual)}</code>
                </small>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="vf-placeholder">
          {run.status === "running"
            ? "Waiting for execution to settle."
            : "No assertion results recorded."}
        </p>
      )}
    </section>
  );
}

export function Records({
  run,
  select,
  selected,
}: {
  run: RunDetail;
  select?: (event: RunEvent) => void;
  selected?: number;
}) {
  return (
    <section className="vf-panel">
      <header>
        <h2>
          <Database size={15} /> Persisted tickets
        </h2>
        <span className="vf-counter">{run.tickets.length}</span>
      </header>
      {run.tickets.length ? (
        <ul className="vf-records">
          {run.tickets.map((ticket) => {
            const commit = run.events.find(
              (e) => e.kind === "state" && e.data.ticketId === ticket.id,
            );
            const content = (
              <>
                <span className="vf-record-id">{ticket.id}</span>
                <span className="vf-record-subject">{ticket.subject}</span>
                <span className="vf-record-time">
                  {new Date(ticket.createdAt).toISOString().slice(11, 23)} UTC{" "}
                  {commit && select && (
                    <span>
                      · Event {String(commit.seq).padStart(2, "0")}{" "}
                      <ArrowDownRight size={11} />
                    </span>
                  )}
                </span>
              </>
            );
            return (
              <li key={ticket.id}>
                {commit && select ? (
                  <button
                    className="vf-record"
                    data-active={selected === commit.seq}
                    onClick={() => select(commit)}
                    aria-label={`Inspect commit for ticket ${ticket.id}`}
                  >
                    {content}
                  </button>
                ) : (
                  <div className="vf-record">{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="vf-placeholder">No ticket rows stored for this run.</p>
      )}
    </section>
  );
}

const eventKinds: EventKind[] = [
  "run",
  "model",
  "tool",
  "state",
  "fault",
  "retry",
  "recovery",
  "assertion",
];
function RunWorkspace({
  run,
  workflowId,
  refresh,
  loadError,
}: {
  run: RunDetail;
  workflowId: string | null;
  refresh: () => void;
  loadError: string;
}) {
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number | undefined>();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const events = run.events.filter(
    (e) =>
      (filter === "all" || e.kind === filter) &&
      (e.title + e.kind + JSON.stringify(e.data))
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const expected = expectations(run.scenario);
  const failedAssertions = run.assertions.filter((a) => !a.passed).length;
  function showEvent(event: RunEvent) {
    setFilter("all");
    setQuery("");
    setSelected(event.seq);
    requestAnimationFrame(() => {
      const item = document.getElementById(`receipt-${event.seq}`);
      item?.focus({ preventScroll: true });
      item?.scrollIntoView({ behavior: "instant", block: "nearest" });
    });
  }
  return (
    <>
      <BackToRuns />
      <div className="vf-heading">
        <div>
          <div className="vf-eyebrow">
            Run detail <b>/</b> <code>{run.id.slice(0, 8)}</code>
          </div>
          <h1>{run.scenario.name}</h1>
          <div className="vf-heading-meta">
            <Status value={reviewedStatus(run)} />
            <span className="vf-cap">{run.variant}</span>
            <span>{stamp(run.startedAt)}</span>
          </div>
        </div>
        {run.status === "running" ? (
          <button
            className="vf-secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await request(`/api/verification/${run.id}/cancel`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: "{}",
                });
                refresh();
              } catch (e) {
                setActionError(
                  e instanceof Error ? e.message : "Could not cancel run.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <Square size={12} />
            Cancel run
          </button>
        ) : (
          <Link className="vf-primary" href={`/verification/${run.id}/repair`}>
            <GitPullRequest size={14} />
            {run.parentId ? "Compare repair" : "Repair workspace"}
          </Link>
        )}
      </div>
      <Alert
        message={loadError || actionError || run.error || ""}
        retry={loadError ? refresh : undefined}
      />
      <div className="vf-outcome" data-status={reviewedStatus(run)}>
        <div className="vf-outcome-main">
          <span className="vf-eyebrow">Independent outcome</span>
          <strong>
            {run.status === "running"
              ? "Evaluating ticket state"
              : run.status === "cancelled" || run.status === "error"
                ? "Verification incomplete"
                : `${run.tickets.length} ticket${run.tickets.length === 1 ? "" : "s"} stored`}
          </strong>
          <p>
            Expected {expected.tickets} · {failedAssertions} failed assertion
            {failedAssertions === 1 ? "" : "s"}
          </p>
        </div>
        <div>
          <span>Fault delivered</span>
          <strong>
            {run.events.filter((e) => e.kind === "fault").length}
            <small>
              {" "}
              {run.events.filter((e) => e.kind === "fault").length === 1
                ? "receipt"
                : "receipts"}
            </small>
          </strong>
        </div>
        <div>
          <span>Tool attempts</span>
          <strong>
            {run.attempts}
            <small> / {run.scenario.maxAttempts}</small>
          </strong>
        </div>
        <div>
          <span>Duration</span>
          <strong>{duration(run.durationMs)}</strong>
        </div>
      </div>
      {run.variant === "candidate" && run.status !== "running" && (
        <section className="vf-panel vf-disclosure">
          <h2>Mapper contract · {run.contract ? (run.contract.passed ? "Passed" : "Failed") : "Unverified"}</h2>
          {run.contract ? <>
            <p>Scenario {run.assertions.length ? (failedAssertions ? "failed" : "passed") : "ungraded"} · Separate operations must stay distinct even with identical subjects.</p>
            <ul>{run.contract.checks.map(c => <li key={c.label}>{c.passed ? "Pass" : "Fail"} · {c.label}</li>)}</ul>
            <details>
              <summary>Contract receipts and hashes</summary>
              <pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{JSON.stringify(run.contract, null, 2)}</pre>
            </details>
          </> : <p>No contract was recorded. This result cannot approve a mapper.</p>}
        </section>
      )}
      <div className="vf-columns">
        <section className="vf-panel vf-timeline">
          <header>
            <h2>
              <ListTree size={16} /> Execution timeline
            </h2>
            <span className="vf-counter">{run.events.length}</span>
          </header>
          <div className="vf-controls">
            <label className="vf-search">
              <Search size={13} />
              <input
                aria-label="Search events"
                value={query}
                placeholder="Search events or payloads"
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <select
              aria-label="Filter event type"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">All events</option>
              {eventKinds.map((k) => (
                <option key={k} value={k}>
                  {k[0].toUpperCase() + k.slice(1)}
                </option>
              ))}
            </select>
          </div>
          <ul className="vf-events">
            {events.map((e) => (
              <li key={e.seq} data-kind={e.kind} data-open={e.seq === selected}>
                <button
                  aria-expanded={e.seq === selected}
                  id={`receipt-${e.seq}`}
                  onClick={() =>
                    setSelected(e.seq === selected ? undefined : e.seq)
                  }
                >
                  <span className="vf-event-marker" aria-hidden />{" "}
                  <span className="vf-event-name">
                    <span>{e.kind}</span>
                    <strong>{e.title}</strong>
                  </span>
                  <time>+{duration(elapsed(e.at, run.startedAt))}</time>
                  <ChevronDown size={12} />
                </button>
                {e.seq === selected && (
                  <div className="vf-event-body">
                    <span>
                      Event {String(e.seq).padStart(2, "0")} ·{" "}
                      {new Date(e.at).toISOString()}
                    </span>
                    <pre>{JSON.stringify(e.data, null, 2)}</pre>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {!events.length && (
            <p className="vf-placeholder">
              {run.events.length
                ? "No events match these filters."
                : "Waiting for the first event."}
            </p>
          )}
        </section>
        <aside className="vf-stack">
          <section className="vf-panel">
            <header>
              <h2>
                <Braces size={15} /> Agent response
              </h2>
              <span className="vf-small">Deterministic model</span>
            </header>
            <p className="vf-answer">
              {run.response ||
                (run.status === "running"
                  ? "Awaiting final response."
                  : "No final response recorded.")}
            </p>
          </section>
          <Records run={run} select={showEvent} selected={selected} />
          <Assertions run={run} />
          <details className="vf-panel vf-disclosure">
            <summary>Execution metadata</summary>
            <dl>
              <dt>Run ID</dt>
              <dd>{run.id}</dd>
              {workflowId && (
                <>
                  <dt>Workflow run ID</dt>
                  <dd>{workflowId}</dd>
                </>
              )}
              <dt>Assertion digest</dt>
              <dd>{run.assertionHash}</dd>
              <dt>Fault</dt>
              <dd>{faults[run.scenario.fault].label} · simulated</dd>
              <dt>Scenario digest</dt>
              <dd>{run.scenarioHash}</dd>
              <dt>Source digest</dt>
              <dd>{run.sourceHash}</dd>
              <dt>Model</dt>
              <dd>{run.model}</dd>
              <dt>Tokens / cost</dt>
              <dd>Unmeasured · deterministic fixture</dd>
            </dl>
          </details>
        </aside>
      </div>
    </>
  );
}
export function RunView({ id }: { id: string }) {
  const { data, error, refresh } = useDetail(id);
  if (!data)
    return (
      <>
        <BackToRuns />
        <h1>Run detail</h1>
        <Alert message={error} retry={refresh} />
        {!error && <p role="status">Loading run evidence…</p>}
      </>
    );
  return (
    <RunWorkspace
      run={data.run}
      workflowId={data.workflowId}
      refresh={refresh}
      loadError={error}
    />
  );
}
