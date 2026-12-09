"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import {
  defaultScenario,
  expectations,
  faultKinds,
  parseScenario,
  type FaultKind,
  type Scenario,
} from "@/verification/types";
import { BackToRuns, faults, StartRun } from "./shared";

export function ScenarioBuilder({
  initialFault = "lost-confirmation",
}: {
  initialFault?: FaultKind;
}) {
  const [config, setConfig] = useState<Scenario>(() =>
    defaultScenario(initialFault),
  );
  const [feedback, setFeedback] = useState("");
  const expected = expectations(config);
  const json = JSON.stringify(config, null, 2) + "\n";
  let validation = "";
  try {
    parseScenario(config);
  } catch {
    validation = "Check the scenario name, ticket subject, and attempt limits.";
  }
  const numericField = (key: "failures" | "maxAttempts", label: string) => (
    <label>
      {label}
      <input
        type="number"
        min={1}
        max={8}
        value={config[key]}
        onChange={(e) =>
          setConfig({ ...config, [key]: Number(e.target.value) })
        }
      />
    </label>
  );
  return (
    <>
      <BackToRuns />
      <div className="vf-heading">
        <div>
          <div className="vf-eyebrow">Configuration</div>
          <h1>Scenario builder</h1>
          <p>
            Configure the injected fault and save the same scenario for a CLI
            replay.
          </p>
        </div>
      </div>
      <div className="vf-columns vf-builder">
        <section className="vf-panel">
          <header>
            <h2>Scenario settings</h2>
            <span className="vf-counter">v1</span>
          </header>
          <div className="vf-form">
            <label>
              Fault type
              <select
                value={config.fault}
                onChange={(e) => {
                  setConfig(defaultScenario(e.target.value as FaultKind));
                  setFeedback("");
                }}
              >
                {faultKinds.map((k) => (
                  <option key={k} value={k}>
                    {faults[k].label}
                  </option>
                ))}
              </select>
            </label>
            <p className="vf-help">{faults[config.fault].description}</p>
            <label>
              Scenario name
              <input
                value={config.name}
                onChange={(e) => setConfig({ ...config, name: e.target.value })}
              />
            </label>
            <label>
              Ticket subject
              <input
                value={config.subject}
                onChange={(e) =>
                  setConfig({ ...config, subject: e.target.value })
                }
              />
            </label>
            <div className="vf-form-row">
              {numericField("failures", "Fault deliveries")}
              {numericField("maxAttempts", "Maximum attempts")}
            </div>
            <label>
              Expected ticket count
              <input
                type="number"
                min="0"
                max="16"
                value={expected.tickets}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    expected: {
                      tickets: Number(e.target.value),
                      response: expected.response,
                    },
                  })
                }
              />
            </label>
            <label>
              Expected final response
              <select
                value={expected.response}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    expected: {
                      tickets: expected.tickets,
                      response: e.target.value as "created" | "unconfirmed",
                    },
                  })
                }
              >
                <option value="created">Creation confirmed</option>
                <option value="unconfirmed">Creation unconfirmed</option>
              </select>
            </label>
            {validation ? (
              <p className="vf-alert" role="alert">
                {validation}
              </p>
            ) : (
              <StartRun label="Run scenario" scenario={config} />
            )}
          </div>
        </section>
        <section className="vf-panel vf-source">
          <header>
            <h2>scenario.json</h2>
            <button
              className="vf-secondary"
              disabled={!!validation}
              onClick={() => {
                const url = URL.createObjectURL(
                  new Blob([json], { type: "application/json" }),
                );
                const a = document.createElement("a");
                a.href = url;
                a.download = `${config.fault}.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                setFeedback("Scenario exported.");
              }}
            >
              <Download size={13} />
              Export JSON
            </button>
          </header>
          <pre>{json}</pre>
          <div className="vf-command">
            <span>Run from the CLI</span>
            <code>pnpm lab verify {config.fault}.json</code>
          </div>
          <span role="status" className="vf-help">
            {feedback}
          </span>
        </section>
      </div>
    </>
  );
}
