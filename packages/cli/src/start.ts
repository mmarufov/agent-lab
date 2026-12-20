import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { diagnose } from "../../runner/src/diagnose";
import { run } from "../../runner/src/run";
import { iterations } from "./iteration";
import { setup } from "./setup";

export async function start(
  options: Parameters<typeof setup>[0],
  onProgress: (event: { run: string; message: string }) => void,
) {
  const snapshot = setup(options);
  const { created, config } = snapshot.result;
  if (!created || !config || !created.labeled || created.needsModel || created.warning) {
    const advice =
      !created && config
        ? "Existing configuration preserved. Review its adapter, then use doctor or choose --name NAME for a new snapshot."
        : created && !created.labeled
          ? "Prepare independent labels with agent-lab cases. Retry start --name labeled with the labeled dataset."
          : "Review setup before running.";
    return {
      result: { setup: snapshot.result, executed: false, advice },
      text: snapshot.text + "\nNothing executed. " + advice,
      exitCode: 2,
    };
  }
  const dir = dirname(config);
  const src = " --config " + config + " --entry " + created.entry;
  const intro =
    "Dev only • " +
    created.mode +
    " • " +
    config +
    "\nScoring exact text against your labels. Side effects are not verified.";
  if (created.paired) {
    const result = await iterations("iterate", [], {
      config,
      configArg: src,
      onProgress,
      out: join(dir, "review.html"),
      bundle: join(dir, "evidence"),
    });
    return {
      ...result,
      result: { ...result.result, setup: snapshot.result, executed: true },
      text: [
        intro,
        result.text,
        "Inspect saved versions with agent-lab history --config " + config,
      ].join("\n"),
    };
  }
  const {
    runs: [baseline],
  } = await run({ config, variant: "base", split: "dev", onProgress });
  const { id, identity } = baseline.manifest;
  writeFileSync(
    join(dir, "baseline-run.json"),
    JSON.stringify({ run: id, identity, entry: created.entry }) + "\n",
    {
      flag: "wx",
      mode: 0o600,
    },
  );
  const diagnosis = diagnose(baseline);
  const { incomplete, verified, expected } = diagnosis.result;
  const next = incomplete
    ? diagnosis.result.next
    : "Edit " +
      created.candidate +
      " and hypothesis in " +
      config +
      ", then run agent-lab iterate" +
      src +
      " --out " +
      join(dir, "review.html") +
      " --bundle " +
      join(dir, "evidence");
  return {
    result: { setup: snapshot.result, executed: true, baseline: diagnosis.result, next },
    text: [intro, diagnosis.text, next].join("\n"),
    exitCode: incomplete ? 2 : verified === expected ? 0 : 1,
  };
}
