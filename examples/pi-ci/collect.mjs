// Private curator process. Use an empty private directory as cwd. Pass 32 random bytes as hex via stdin.
import { execFile } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { hash } from "./prepare.mjs";

export const secret = () => Buffer.from(readFileSync(0, "utf8").trim(), "hex");
export function seal(path, key, record) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(record)),
    cipher.final(),
  ]);
  writeFileSync(path, Buffer.concat([iv, cipher.getAuthTag(), body]), {
    mode: 0o600,
    flag: "wx",
  });
}
export function open(path, key) {
  const blob = readFileSync(path);
  const cipher = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
  cipher.setAuthTag(blob.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([
      cipher.update(blob.subarray(28)),
      cipher.final(),
    ]).toString(),
  );
}
const rank = (x) => hash("lab-ci-v1/" + x.id);
const sorted = (xs) => xs.sort((a, b) => rank(a).localeCompare(rank(b)));
const get = async (path) =>
  (
    await promisify(execFile)("gh", ["api", path], {
      encoding: "buffer",
      timeout: 45000,
      maxBuffer: 32 * 1024 * 1024,
    })
  ).stdout;
const repos = [
  "earendil-works/pi",
  "vitest-dev/vitest",
  "colinhacks/zod",
  "pytest-dev/pytest",
  "pydantic/pydantic",
  "pallets/flask",
  "vercel/ai",
  "fastapi/fastapi",
  "microsoft/playwright",
  "nodejs/node",
  "golang/go",
  "rust-lang/cargo",
  "django/django",
  "microsoft/vscode",
  "kubernetes/kubernetes",
  "esbuild/esbuild",
  "oven-sh/bun",
  "vitejs/vite",
  "astral-sh/uv",
  "pnpm/pnpm",
  "eslint/eslint",
  "axios/axios",
  "nestjs/nest",
  "prisma/prisma",
  "nuxt/nuxt",
  "hashicorp/terraform",
  "redis/redis",
  "apache/arrow",
  "numpy/numpy",
  "scipy/scipy",
  "apache/spark",
  "huggingface/transformers",
  "duckdb/duckdb",
  "moby/moby",
  "rails/rails",
  "bitcoin/bitcoin",
  "sympy/sympy",
  "pola-rs/polars",
  "apache/airflow",
  "godotengine/godot",
  "llvm/llvm-project",
  "ansible/ansible",
  "python/cpython",
  "actions/checkout",
  "neovim/neovim",
  "denoland/fresh",
  "jqgrid/jqgrid",
  "Homebrew/brew",
  "grafana/k6",
  "rust-lang/rust",
];
const successes = [
  "prettier/prettier",
  "sindresorhus/got",
  "lodash/lodash",
  "expressjs/body-parser",
  "chalk/chalk",
  "date-fns/date-fns",
  "jsdom/jsdom",
  "angular/angular",
  "jashkenas/underscore",
  "yargs/yargs",
  "reduxjs/redux",
  "sveltejs/kit",
];
const dev = [
  "isaacs/node-glob",
  "tj/commander.js",
  "debug-js/debug",
  "eslint/js",
  "mochajs/mocha",
  "chaijs/chai",
];
async function collect(repo, status, key, slot) {
  const root = "repos/" + repo + "/actions";
  const events = [];
  let n = 0;
  const runs = JSON.parse(
    await get(
      root +
        "/runs?status=" +
        status +
        "&created=2026-11-15..2026-12-10&per_page=25",
    ),
  ).workflow_runs;
  for (const run of sorted(runs).slice(0, 5)) {
    if (run.repository.private !== false || run.run_attempt !== 1) {
      events.push([run.id, "retry/private"]);
      continue;
    }
    const jobs = JSON.parse(
      await get(root + "/runs/" + run.id + "/jobs?per_page=100"),
    ).jobs;
    const job = sorted(
      jobs.filter(
        (j) =>
          j.conclusion === status &&
          j.steps?.some((s) => s.conclusion === status),
      ),
    )[0];
    if (!job) {
      events.push([run.id, "no matching job"]);
      continue;
    }
    let raw;
    try {
      raw = await get(root + "/jobs/" + job.id + "/logs");
    } catch {
      events.push([job.id, "unavailable"]);
      continue;
    }
    if (raw.length < 500 || raw.length > 85000) {
      events.push([job.id, "size", raw.length]);
      continue;
    }
    const record = {
      url: job.html_url,
      job: job.name,
      status,
      repo,
      sha: run.head_sha,
      created: run.created_at,
      steps: job.steps.map((s) => [s.name, s.conclusion]),
      raw: raw.toString("base64"),
    };
    events.push([job.id, "inspect", n]);
    seal(slot + "-" + n + ".bin", key, record);
    if (++n === 2) break;
  }
  seal(slot + ".bin", key, { repo, events });
}
if (import.meta.main) {
  const key = secret();
  const [kind, start, end] = process.argv.slice(2);
  const list = { dev, healthy: successes, failure: repos }[kind];
  const queue = list.map((repo, i) => [repo, kind + i]).slice(+start, +end);
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length) {
        const [repo, slot] = queue.shift();
        if (existsSync(slot + ".bin")) continue;
        try {
          await collect(
            repo,
            kind === "failure" ? "failure" : "success",
            key,
            slot,
          );
          console.log(slot, "done");
        } catch {
          console.log(slot, "unavailable");
        }
      }
    }),
  );
}
