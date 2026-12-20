import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Research checkouts in .context are not part of this project's test suite.
    include: [
      "packages/*/test/**/*.test.ts",
      "my-agent/test/**/*.test.ts",
      "scripts/lib/**/*.test.ts",
      "tests/experiments/**/*.test.ts",
    ],
    // The Docker, database and paging tests also run child processes.
    // Bound contention on high-core machines without relaxing deadlines.
    maxWorkers: 4,
    environment: "node",
  },
});
