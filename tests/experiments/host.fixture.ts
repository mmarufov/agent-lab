import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { configSchema } from "../../packages/contracts/src/experiment";
import { hostPlan } from "../../packages/runner/src/host";

// Only for our locally authored test recorders. Real users inspect the
// static doctor output and provide the reviewed digest outside the checkout.
export function fixtureEnv(root: string, name = "lab.json") {
  const file = resolve(root, name);
  try {
    const raw = readFileSync(file, "utf8");
    const config = configSchema.parse(JSON.parse(raw));
    const read = (path: string) => readFileSync(resolve(dirname(file), path), "utf8");
    const plan = hostPlan(file, raw, config, config.adapter ? read(config.adapter) : undefined, read(config.verifier), root);
    return { ...process.env, AGENT_LAB_TRUST_DIGEST: plan.digest };
  } catch {
    // Tests also cover intentionally absent and malformed fixtures.
    return { ...process.env, AGENT_LAB_TRUST_DIGEST: "" };
  }
}
