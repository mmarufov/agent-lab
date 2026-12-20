import { checkReference } from "./reference.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { prepare, writeCases } from "./prepare.mjs";

const revision = "c2bba6cb62906880831049676c8d4cc54a33eb20";
const [cache, root] = process.argv.slice(2);
const cases = [];
function archived(name, specs, cutoff) {
  const id = name.split("-")[0],
    file = name + ".log";
  const data = prepare(readFileSync(join(cache, file)), cutoff);
  data.provenance.url =
    "https://github.com/patchrail/patchrail/blob/" +
    revision +
    "/examples/real-world/" +
    file;
  data.provenance.status =
    "PatchRail archive of failed runs (job metadata not assumed available)";
  const facts = specs.map(([name, ...any]) => ({ name, any }));
  cases.push({
    id,
    group: id,
    ...data,
    labels: { outcome: cutoff ? "insufficient" : "failed", facts },
  });
}

archived("jellyfin-29544616523-excerpt", [
  ["target", [102, "AudioFileProberChapterTests.cs"]],
  [
    "failure",
    [102, "CS0117"],
    [
      102,
      "does not contain a definition for 'PreferCueSidecarForAudiobookChapters'",
    ],
  ],
]);
archived("containerd-29358848438-excerpt", [
  [
    "target",
    [2, "TestContainerCgroupWritable"],
    [3, "TestContainerCgroupWritable"],
  ],
  [
    "failure",
    [2, "FAIL: TestContainerCgroupWritable"],
    [3, "FAIL: TestContainerCgroupWritable"],
  ],
]);
archived("grafana-27635190952", [
  [
    "target",
    ...[289, 292, 295, 298, 301, 304, 307, 310].map((n) => [
      n,
      "request_config_test.go",
    ]),
  ],
  [
    "failure",
    ...[289, 292, 295, 298, 301, 304, 307, 310].map((n) => [
      n,
      "not enough arguments in call to config.ApplyOverrides",
    ]),
  ],
]);
archived("react-29335289512-excerpt", [
  ["target", [8, "useEffectEvent-test.js"]],
  [
    "failure",
    [5, "yarn prettier-all"],
    [4, "prettier to format"],
    [9, "Run prettier"],
  ],
]);
archived("express-29218121905-excerpt", [
  [
    "target",
    [1, "coveralls"],
    [2, "coveralls.io"],
    [2, "Posting coverage"],
    [5, "coverage"],
  ],
  ["failure", [5, "Gateway Timeout"], [5, "(504)"]],
]);
archived("phoenix-28866117635-excerpt", [
  ["test 1", [17, "log level callback"], [18, "logger_test.exs:79"]],
  [
    "test 2",
    [28, "log level from Plug.Telemetry"],
    [29, "logger_test.exs:103"],
  ],
  [
    "test 3",
    [45, "log is set to a 1-arity function"],
    [46, "routing_test.exs:276"],
  ],
  [
    "test 4",
    [57, "plug with pipeline and custom level"],
    [58, "routing_test.exs:258"],
  ],
  [
    "failure",
    ...[19, 30, 47, 59].map((n) => [n, "Assertion with =~ failed"]),
    [89, "4 failures"],
  ],
]);
archived(
  "signal-android-28969358490-excerpt",
  [["cutoff", [5, "validateDebugScreenshotTest"]]],
  5,
);
const mocha = prepare(readFileSync(join(cache, "mocha.log")));
Object.assign(
  mocha.provenance,
  JSON.parse(readFileSync(join(cache, "mocha.meta.json"))),
);
cases.push({
  id: "mocha",
  group: "mocha",
  ...mocha,
  labels: {
    outcome: "healthy",
    facts: [
      {
        name: "success",
        any: [[226, "All matched files use Prettier code style"]],
      },
    ],
  },
});
cases.forEach(checkReference);
writeCases(root, "dev", cases);
