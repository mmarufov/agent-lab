"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, ChevronRight, FlaskConical, Search } from "lucide-react";
import {
  Alert,
  BackToRuns,
  duration,
  faults,
  type RunSummary,
  stamp,
  StartRun,
  Status,
  useRuns,
} from "./shared";

function RunList({ runs }: { runs: RunSummary[] }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [limit, setLimit] = useState(15);
  const matching = runs.filter(
    (r) =>
      (filter === "all" || r.status === filter) &&
      [r.id, r.scenario.name, faults[r.scenario.fault].label, r.variant].some(
        (x) => x.toLowerCase().includes(search.toLowerCase()),
      ),
  );
  return (
    <section className="vf-section">
      <div className="vf-section-bar">
        <h2>Evaluation runs</h2>
        <span className="vf-counter">{runs.length}</span>
        <span className="vf-small">
          {runs.filter((run) => run.status === "running").length} in progress
        </span>
      </div>
      <div className="vf-controls">
        <label className="vf-search">
          <Search size={14} />
          <input
            aria-label="Search runs"
            placeholder="Search scenario or run ID"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(15);
            }}
          />
        </label>
        <select
          aria-label="Filter by verdict"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setLimit(15);
          }}
        >
          <option value="all">All verdicts</option>
          {["passed", "failed", "running", "cancelled", "error"].map((v) => (
            <option key={v} value={v}>
              {v === "error" ? "Inconclusive" : v[0].toUpperCase() + v.slice(1)}
            </option>
          ))}
        </select>
      </div>
      {matching.length ? (
        <div className="vf-table-scroll">
          <table className="vf-run-table">
            <thead>
              <tr>
                <th>Scenario / run</th>
                <th>Implementation</th>
                <th>Verdict</th>
                <th>Duration</th>
                <th>Started</th>
                <th>
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {matching.slice(0, limit).map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/verification/${r.id}`}>
                      <strong>{r.scenario.name}</strong>
                      <small>{r.id.slice(0, 8)}</small>
                    </Link>
                  </td>
                  <td className="vf-cap">{r.variant}</td>
                  <td>
                    <Status value={r.status} />
                  </td>
                  <td className="vf-mono">{duration(r.durationMs)}</td>
                  <td>{stamp(r.startedAt)}</td>
                  <td>
                    <Link
                      href={`/verification/${r.id}`}
                      aria-label={`Inspect run ${r.id}`}
                    >
                      <ChevronRight size={15} />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="vf-empty">
          <FlaskConical size={19} />
          <h3>{runs.length ? "No matching runs" : "No evaluations yet"}</h3>
          <p>
            {runs.length
              ? "Try a different search or verdict."
              : "Run the flagship scenario to capture the first ticket and its retry."}
          </p>
        </div>
      )}
      {matching.length > limit && (
        <button
          className="vf-secondary vf-more"
          onClick={() => setLimit(limit + 15)}
        >
          Show more runs ({matching.length - limit} remaining)
        </button>
      )}
    </section>
  );
}
export function Overview() {
  const { data, error, refresh } = useRuns();
  const runs = data?.runs ?? [];
  const completed = runs.filter(
    (r) => r.status === "passed" || r.status === "failed",
  );
  const passed = completed.filter((r) => r.status === "passed").length;
  const failed = completed.length - passed;
  const history = completed.slice(0, 24).reverse();
  return (
    <>
      <div className="vf-heading">
        <div>
          <div className="vf-eyebrow">Verification workspace</div>
          <h1>Overview</h1>
          <p>Outcome checks across the latest 200 support agent runs.</p>
        </div>
        <StartRun />
      </div>
      <Alert message={error} retry={refresh} />
      <div className="vf-metrics">
        <div>
          <span>Verified pass rate</span>
          <strong>
            {completed.length
              ? Math.round((passed / completed.length) * 100) + "%"
              : "—"}
          </strong>
          <small>
            {passed} of {completed.length} graded runs
          </small>
        </div>
        <div>
          <span>Failed runs</span>
          <strong>{data ? failed : "—"}</strong>
          <small>Independent assertions failed</small>
        </div>
        <div>
          <span>Candidate replays</span>
          <strong>
            {data ? runs.filter((r) => r.variant === "candidate").length : "—"}
          </strong>
          <small>Runs against a proposed change</small>
        </div>
        <div>
          <span>Recent verdicts</span>
          {history.length ? (
            <div className="vf-trend" aria-label="Oldest to newest graded runs">
              {history.map((r) => (
                <Link
                  key={r.id}
                  href={`/verification/${r.id}`}
                  data-status={r.status}
                  title={`${r.scenario.name}: ${r.status}`}
                  aria-label={`Open ${r.status} run ${r.id}`}
                />
              ))}
            </div>
          ) : (
            <strong>—</strong>
          )}
          <small>Last {history.length} graded runs · oldest first</small>
        </div>
      </div>
      <div className="vf-feature">
        <div className="vf-icon-square">
          <FlaskConical size={22} />
        </div>
        <div>
          <span className="vf-eyebrow">Flagship scenario</span>
          <h2>Lost confirmation</h2>
          <p>
            The ticket is stored. The response disappears. Does a retry create a
            second ticket?
          </p>
        </div>
        <Link className="vf-secondary" href="/verification/scenarios">
          Configure <ArrowRight size={14} />
        </Link>
      </div>
      {data ? (
        <RunList runs={runs} />
      ) : (
        !error && <p role="status">Loading evaluation runs…</p>
      )}
    </>
  );
}
export function AgentView() {
  const { data, error, refresh } = useRuns();
  return (
    <>
      <BackToRuns />
      <div className="vf-heading">
        <div>
          <div className="vf-eyebrow">Agent detail</div>
          <h1>Support agent</h1>
          <p>Creates a customer support ticket and reports the result.</p>
        </div>
        <StartRun />
      </div>
      <div className="vf-config">
        <div>
          <span>Harness</span>
          <strong>Vercel AI SDK</strong>
        </div>
        <div>
          <span>Model</span>
          <strong>Deterministic fixture</strong>
        </div>
        <div>
          <span>Tool under test</span>
          <strong>Create support ticket</strong>
        </div>
        <div>
          <span>Outcome evidence</span>
          <strong>Persisted ticket records</strong>
        </div>
      </div>
      <section className="vf-section">
        <div className="vf-section-bar">
          <h2>Available scenarios</h2>
        </div>
        <div className="vf-scenario-list">
          {Object.entries(faults).map(([id, f]) => (
            <Link key={id} href={`/verification/scenarios?fault=${id}`}>
              <span>
                <strong>{f.label}</strong>
                <small>{f.description}</small>
              </span>
              <ChevronRight size={15} />
            </Link>
          ))}
        </div>
      </section>
      <Alert message={error} retry={refresh} />
      {data && <RunList runs={data.runs} />}
    </>
  );
}
