import type { Run } from "../../packages/contracts/src/experiment";
import { hash, identity, seal } from "../../packages/runner/src/trace";
import { pair } from "./reliability.fixture";

// Synthetic recorder for acceptance tests only. No agent or provider ran.
export function synthetic(arms: [Run, Run], order?: number[]): [Run, Run] {
  const runs = structuredClone(arms);
  for (const run of runs) {
    const m = run.manifest;
    if (order) m.cases = order.map(i => m.cases[i]);
    m.adapter = hash("synthetic policy test");
    m.runtime = "simulation";
    m.identity = identity(m);
    run.attempts = run.attempts.map(({ evidence, ...row }) => {
      if (!evidence) throw Error("Missing original test record.");
      return seal(row, m);
    });
  }
  return runs;
}

// Same task IDs, groups and attempts in every placement. Only manifest
// order and its derived seals change. Exactly three groups gain one trial.
export function* placements() {
  const rows = Array<string>(9).fill("VV");
  const arms = pair(["VC", "VC", "VC", ...rows.slice(3)], rows);
  for (let i = 0; i < 7; i++)
    for (let j = i + 1; j < 8; j++)
      for (let k = j + 1; k < 9; k++) {
        let improved = 0, unchanged = 3;
        const order = rows.map((_, n) => [i, j, k].includes(n) ? improved++ : unchanged++);
        yield synthetic(arms, order);
      }
}
