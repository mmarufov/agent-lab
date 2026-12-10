"use client";

import Link from "next/link";
import { useEffect, useReducer, useState } from "react";
import {
  ArrowLeft,
  Check,
  CircleAlert,
  CircleX,
  LoaderCircle,
  Minus,
  Play,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  defaultScenario,
  type FaultKind,
  type RunDetail as EngineRunDetail,
  type RunSummary,
  type Scenario,
} from "@/verification/types";

export type RunDetail = EngineRunDetail & {runtimeHash?: string | null};
export type { RunSummary, Scenario };
export const faults: Record<FaultKind, { label: string; description: string }> =
  {
    "lost-confirmation": {
      label: "Lost confirmation",
      description: "Commit the ticket, then discard the first confirmation.",
    },
    "rate-limit": {
      label: "Rate limiting",
      description:
        "Reject the configured number of attempts before the ticket is written.",
    },
    timeout: {
      label: "Tool timeout",
      description: "Simulate a timeout before the ticket service commits.",
    },
    "persistent-error": {
      label: "Persistent failure",
      description: "Reject every write for the duration of the run.",
    },
    "duplicate-execution": {
      label: "Duplicate execution",
      description: "Deliver the same tool operation more than once.",
    },
    "invalid-response": {
      label: "Invalid response",
      description: "Return a malformed tool result.",
    },
    none: {
      label: "Healthy control",
      description: "Exercise the same tool with fault injection disabled.",
    },
  };

export type { Proposal } from "@/verification/proposals";
import type { Proposal } from "@/verification/proposals";
export type Detail = {
  run: RunDetail;
  parent: RunDetail | null;
  proposals: Proposal[];
  candidateId: string | null;
  workflowId: string | null;
};
export type Collection = { runs: RunSummary[] };

export async function request<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      body?.error?.message ?? `Request failed (HTTP ${response.status}).`,
    );
  if (body === null) throw new Error("The server returned an empty response.");
  return body as T;
}

// Schedule the next request after the last one settles so reconnects and slow
// responses cannot rewind the visible timeline. Keep the last good snapshot.
export function useResource<T>(
  url: string,
  interval: number | ((data: T) => number),
  streamWhile?: (data: T) => boolean,
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [revision, refresh] = useReducer((v) => v + 1, 0);
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let stream: EventSource | undefined;
    async function load() {
      try {
        const result = await request<T>(url, { signal: abort.signal });
        if (abort.signal.aborted) return;
        setData(result);
        setError("");
        if (streamWhile?.(result)) {
          stream = new EventSource(url + "/stream");
          stream.addEventListener("snapshot", (event: MessageEvent<string>) => {
            if (abort.signal.aborted) return;
            try {
              setData(JSON.parse(event.data) as T);
            } catch {
              setError("Received an unreadable timeline update.");
            }
          });
          const reconnect = () => {
            stream?.close();
            if (!abort.signal.aborted) timer = setTimeout(load, 800);
          };
          stream.addEventListener("error", reconnect);
          stream.addEventListener("settled", reconnect);
          stream.addEventListener("unavailable", reconnect);
          return;
        }
        const delay =
          typeof interval === "number" ? interval : interval(result);
        if (delay > 0) timer = setTimeout(load, delay);
      } catch (err) {
        if (abort.signal.aborted) return;
        setError(
          err instanceof Error ? err.message : "Could not load the workspace.",
        );
        timer = setTimeout(load, 4000);
      }
    }
    void load();
    return () => {
      abort.abort();
      stream?.close();
      clearTimeout(timer);
    };
  }, [url, interval, revision, streamWhile]);
  return { data, error, refresh };
}
const detailPoll = ({ run, proposals }: Detail) =>
  run.status === "running" || proposals.some((p) => p.status === "generating")
    ? 800
    : 4500;
const running = (detail: Detail) => detail.run.status === "running";
export function useDetail(id: string) {
  return useResource<Detail>(
    `/api/verification/${encodeURIComponent(id)}`,
    detailPoll,
    running,
  );
}
export function useRuns() {
  return useResource<Collection>("/api/verification", 4500);
}

export function Alert({
  message,
  retry,
}: {
  message: string;
  retry?: () => void;
}) {
  if (!message) return null;
  return (
    <div className="vf-alert" role="alert">
      <CircleAlert size={16} />
      <span>{message}</span>
      {retry && <button onClick={retry}>Retry</button>}
    </div>
  );
}

const statuses = {
  passed: ["Passed", Check],
  failed: ["Failed", CircleX],
  running: ["Running", LoaderCircle],
  cancelled: ["Cancelled", Minus],
  error: ["Inconclusive", CircleAlert],
} as const;
export function Status({ value }: { value: RunSummary["status"] }) {
  const [label, Icon] = statuses[value];
  return (
    <span className={`vf-status vf-status-${value}`}>
      <Icon size={13} aria-hidden />
      {label}
    </span>
  );
}
export function duration(ms: number | null) {
  if (ms === null) return "Pending";
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}
export function stamp(value: string) {
  return (
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(value)) + " UTC"
  );
}
export function RunLink({ id }: { id: string }) {
  return (
    <Link className="vf-back" href={`/verification/${id}`}>
      <ArrowLeft size={14} /> Run detail
    </Link>
  );
}
export function BackToRuns() {
  return (
    <Link className="vf-back" href="/verification">
      <ArrowLeft size={14} /> Evaluation runs
    </Link>
  );
}
export function StartRun({
  scenario,
  label = "Run flagship scenario",
}: {
  scenario?: Scenario;
  label?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="vf-action-group">
      <button
        className="vf-primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            const { id } = await request<{ id: string }>("/api/verification", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ scenario: scenario ?? defaultScenario() }),
            });
            router.push(`/verification/${id}`);
          } catch (err) {
            setError(
              err instanceof Error ? err.message : "Could not start trial.",
            );
            setBusy(false);
          }
        }}
      >
        <Play size={13} />
        {busy ? "Starting run…" : label}
      </button>
      <Alert message={error} />
    </div>
  );
}
