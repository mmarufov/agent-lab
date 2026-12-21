import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { diagnose } from "../../runner/src/diagnose";
import { run } from "../../runner/src/run";
import { invocation, option } from "./assets";
import { iterations } from "./iteration";
import { setup } from "./setup";

export async function start(
  options: Parameters<typeof setup>[0],
  onProgress: (event: { run: string; message: string }) => void,
) {
  const { maxAttempts, maxTokens } = options;
  const snapshot = setup({ ...options, starting: true });
  const { created, config } = snapshot.result;
  if (!created || !config || !created.labeled || created.needsModel || created.warning) {
    const advice =
      !created && config
        ? "Existing configuration preserved. Review its adapter, then use doctor or choose --name NAME for a new snapshot."
        : created && !created.labeled
          ? "Prepare independent labels with " + invocation + " cases. Retry start --name labeled with the labeled dataset."
          : "Review setup before running.";
    return {
      result: { setup: snapshot.result, executed: false, advice },
      text: snapshot.text + "\nNothing executed. " + advice,
      exitCode: 2,
    };
  }
  // A setup-only command would now recommend repeating work already done.
  const connected = { ...snapshot.result, next: undefined };
  const dir = dirname(config);
  const src = option("config", config) + option("entry", created.entry);
  const intro =
    "Dev only • " +
    created.mode +
    " • " +
    config +
    "\nScoring exact text against your labels. Side effects are not verified.";
  if (created.paired) {
    const result = await iterations("iterate", [], {
      config,
      maxAttempts,
      maxTokens,
      entry: created.entry,
      configArg: src,
      onProgress,
      out: join(dir, "review.html"),
      bundle: join(dir, "evidence"),
    });
    const next = invocation + " history --config " + config;
    return {
      ...result,
      result: { ...result.result, setup: connected, executed: true, next },
      text: [
        intro,
        result.text,
        "Inspect saved versions with " + next,
      ].join("\n"),
    };
  }
  const {
    runs: [baseline],
    budget,
  } = await run({ config, variant: "base", split: "dev", maxAttempts, maxTokens, onProgress });
  const { id, identity } = baseline.manifest;
  writeFileSync(
    join(dir, "baseline-run.json"),
    JSON.stringify({ run: id, identity, entry: created.entry }) + "\n",
    {
      flag: "wx",
      mode: 0o600,
    },
  );
  const diagnosis = diagnose(baseline, invocation);
  const { incomplete, verified, expected } = diagnosis.result;
  const missing = baseline.attempts.length < expected;
  let next = diagnosis.result.next;
  if (missing && budget?.spent === null) {
    next = "Usage unknown. Inspect the failed attempt before doing any more work.";
  } else if (missing) {
    next = (budget?.reached ? "Get approval for a total above " + budget.spent + " tokens.\n" : "") +
      "Resume this baseline with " + invocation + " run --variant base" + src +
      " --resume " + id +
      (maxAttempts ? " --max-attempts " + maxAttempts : "") +
      (budget ? " --max-tokens " + (budget.reached ? "APPROVED_TOTAL" : budget.maxTokens) : "");
  } else if (!incomplete) {
    next = "Edit " +
      created.candidate +
      " and hypothesis in " +
      config +
      ", then run " + invocation + " iterate" +
      src +
      " --out " +
      join(dir, "review.html") +
      " --bundle " +
      join(dir, "evidence");
  }
  return {
    result: { setup: connected, executed: true, baseline: diagnosis.result, next, ...(budget && { budget }) },
    text: [intro, diagnosis.text, next].join("\n"),
    exitCode: incomplete ? 2 : verified === expected ? 0 : 1,
  };
}
