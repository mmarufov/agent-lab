// Original synthetic input for offline verification or one live Pi smoke test.
import { prepare, writeCases } from "./prepare.mjs";
import { checkReference } from "./reference.mjs";
const data = prepare(
  Buffer.from(
    "Start test suite\nPASS: handles network errors\nFAIL: test_empty_basket expected 0, got 1\nPost job cleanup.\n",
  ),
);
const item = {
  id: "sample",
  group: "sample",
  ...data,
  labels: {
    outcome: "failed",
    facts: [
      { name: "target", any: [[3, "test_empty_basket"]] },
      { name: "failure", any: [[3, "expected 0, got 1"]] },
    ],
  },
};
item.provenance.origin = "Synthetic control, excluded from the benchmark";
const answer = checkReference(item);
if (process.argv[2]) writeCases(process.argv[2], "dev", [item]);
else
  console.log(
    JSON.stringify({
      source: item.source,
      labels: item.labels,
      answer,
      tools: [
        {
          name: "read",
          args: { path: "ci.log" },
          id: "sample",
          result: item.source,
          sent: item.source,
          error: false,
        },
      ],
    }),
  );
