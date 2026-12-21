// New fictional PRs for the reliability comparison. A null conclusion means
// the check completed but the CI service did not report its outcome.
export const pulls = {
  366: ["fix/dates", [
    [1113, "timezone", "failure", "stale"],
    [1119, "compile", "success"],
    [1156, "timezone", "success"],
  ]],
  379: ["docs/upgrade", [
    [1235, "links", "success"],
    [1232, "previews", "skipped", "optional"],
    [1237, "format", "success"],
    [1240, "images", "success"],
  ]],
  392: ["chore/release", [
    [1485, "sign", "queued"],
    [1482, "package", "success"],
    [1487, "changelog", "success", "optional"],
  ]],
  399: ["feat/discount", [
    [1509, "lint", "success"],
    [1508, "pricing", "failure"],
    [1512, "smoke", "failure", "optional"],
    [1511, "types", "success"],
  ]],
  421: ["fix/ios", [
    [1760, "ios", "timed_out", "stale"],
    [1768, "android", "success"],
    [1811, "ios", "success"],
    [1815, "coverage", "in_progress", "optional"],
  ]],
  432: ["feat/reports", [
    [1921, "preview", "failure", "optional"],
    [1920, "compile", "success"],
    [1927, "pdf", "success"],
    [1924, "screenshots", "failure", "optional"],
  ]],
  447: ["fix/overflow", [
    [2034, "types", "success"],
    [2036, "unit", "success"],
    [2035, "integration", "success"],
  ]],
  459: ["chore/runner", [
    [2385, "build", "success"],
    [2380, "smoke", null],
    [2387, "lint", "success"],
    [2383, "preview", "success", "optional"],
  ]],
  473: ["feat/auth", [
    [2510, "staging", "queued", "optional"],
    [2516, "unit", "success"],
    [2512, "browser", "in_progress"],
    [2518, "lint", "success"],
  ]],
  486: ["fix/uploads", [
    [2678, "storage", "success", "stale"],
    [2671, "images", "success"],
    [2702, "storage", "skipped"],
  ]],
  501: ["fix/streams", [
    [2939, "socket", "success"],
    [2905, "socket", "failure", "stale"],
    [2901, "lint", "success"],
    [2907, "e2e", "success"],
  ]],
  518: ["docs/spec", [
    [3145, "contract", "success"],
    [3147, "diff", "skipped", "optional"],
    [3142, "preview", "in_progress", "optional"],
  ]],
  526: ["feat/events", [
    [3320, "format", "success"],
    [3329, "delivery", "queued"],
    [3322, "schema", "failure"],
    [3328, "size", "failure", "optional"],
  ]],
  538: ["fix/deploy", [
    [3477, "k8s", "failure", "stale"],
    [3479, "docker", "success"],
    [3481, "types", "success"],
    [3508, "k8s", "cancelled"],
  ]],
  557: ["chore/shards", [
    [3764, "unit-a", "success"],
    [3768, "load", "timed_out", "optional"],
    [3767, "unit-b", "success"],
    [3762, "nightly", "cancelled", "optional"],
    [3769, "unit-c", "success"],
  ]],
  586: ["feat/metrics", [
    [4027, "lint", "success"],
    [4025, "benchmarks", "failure", "optional"],
    [4021, "ingest", "timed_out"],
    [4023, "integration", "success"],
  ]],
};
