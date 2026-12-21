// Fictional snapshots from a CI dashboard. Each row is one run. The dashboard
// joins the repository's required checks and marks superseded runs as stale.
const pulls = {
  101: ["docs/search", [
    [7112, "lint", "success"],
    [7113, "unit", "success"],
    [7115, "preview", "failure", "optional"],
    [7118, "build", "success"],
  ]],
  114: ["fix/retry", [
    [7391, "types", "success"],
    [7394, "integration", "failure"],
    [7398, "unit", "success"],
    [7395, "coverage", "success", "optional"],
  ]],
  127: ["feat/tags", [
    [7680, "lint", "success"],
    [7683, "unit", "success"],
    [7685, "benchmarks", "success", "optional"],
    [7682, "build", "in_progress"],
  ]],
  215: ["feat/offline", [
    [8124, "browser", "failure", "stale"],
    [8123, "types", "success"],
    [8125, "package", "success"],
    [8176, "browser", "success"],
  ]],
  222: ["chore/locks", [
    [8291, "licenses", "skipped"],
    [8294, "audit", "success"],
    [8297, "smoke", "success"],
    [8298, "bundle-size", "success", "optional"],
  ]],
  238: ["fix/migration", [
    [8416, "schema", "success"],
    [8423, "preview", "in_progress", "optional"],
    [8419, "database", "cancelled"],
    [8418, "compile", "success"],
  ]],
  252: ["fix/pagination", [
    [8703, "types", "success"],
    [8705, "contract", "queued"],
    [8706, "client", "success"],
    [8707, "coverage", "skipped", "optional"],
  ]],
  271: ["feat/export", [
    [8845, "snapshot", "success", "stale"],
    [8841, "lint", "success"],
    [8872, "snapshot", "failure"],
    [8843, "bundle", "success"],
  ]],
  293: ["feat/webhooks", [
    [9021, "lint", "success"],
    [9027, "integration", "failure"],
    [9024, "delivery", "failure"],
    [9028, "types", "success"],
  ]],
  301: ["docs/images", [
    [9247, "visual", "failure", "optional"],
    [9243, "examples", "success"],
    [9245, "deploy", "skipped", "optional"],
    [9246, "links", "success"],
  ]],
  340: ["fix/cache", [
    [9604, "benchmarks", "failure", "optional"],
    [9601, "build", "success"],
    [9606, "unit", "success"],
    [9603, "end-to-end", "timed_out"],
  ]],
};

export function checks(pr) {
  if (!Object.hasOwn(pulls, pr)) throw Error("Unknown pull request");
  const [branch, runs] = pulls[pr];
  return runs.map(([id, name, state, flag]) => {
    const status = ["in_progress", "queued"].includes(state) ? state : "completed";
    const url = "https://ci.example.invalid/forge/checks/" + id;
    const start = Date.UTC(2026, 10, 10, 9, Math.floor(id / 10), id % 10);
    return {
      id, name, required: flag !== "optional", current: flag !== "stale",
      status, conclusion: status === "completed" ? state : null,
      details_url: url,
      pull_request: { number: pr, head: branch, base: "main" },
      workflow: { path: ".github/workflows/ci.yml", event: "pull_request", job: name },
      runner: { os: "linux", architecture: "x64", image: "ubuntu-24.04" },
      started_at: status === "queued" ? null : new Date(start).toISOString(),
      completed_at: status === "completed" ? new Date(start + 180000).toISOString() : null,
      output: { title: name + " / " + state, log_url: url + "/logs", annotations_url: url + "/annotations" },
    };
  });
}
