import { accessSync, constants, existsSync, lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";

function protect(path: string, implicitStore = false) {
  // Check the actual parent, including links. A new directory is just as
  // damaging as a new file in an exact-file evidence bundle.
  let parent = dirname(path);
  while (!existsSync(parent)) {
    const next = dirname(parent);
    if (next === parent) throw Error("Choose an output path with an existing parent.");
    parent = next;
  }
  const real = realpathSync.native(parent);
  if (!implicitStore && existsSync(dirname(path))) {
    const destination = join(real, basename(path));
    if (/[/\\]\.agent-lab(?:[/\\](?:\.gitignore|history|exp-[0-9a-f-]{36}))?$/i.test(destination))
      throw Error("Choose a new output path outside reserved study locations.");
  }
  if (existsSync(join(real, "comparison.json")) && existsSync(join(real, "SHA256SUMS")))
    throw Error("Choose an output path outside the sealed evidence bundle.");
  if (/[/\\]\.agent-lab[/\\]history(?:[/\\]|$)/i.test(real))
    throw Error("Choose an output path outside the version history.");
  if (/[/\\]\.agent-lab[/\\]exp-[0-9a-f-]{36}(?:[/\\]|$)/i.test(real))
    throw Error("Choose an output path outside the recorded runs.");
}

// Advisory preflight. Recheck at the point of exclusive creation too.
export function outputPath(path: string) {
  protect(path);
  if (lstatSync(path, { throwIfNoEntry: false }))
    throw Error("Choose a new output path. Existing files are preserved.");
  const parent = realpathSync.native(dirname(path));
  if (!lstatSync(parent).isDirectory()) throw Error("Choose an existing output directory.");
  accessSync(parent, constants.W_OK | constants.X_OK);
  return join(parent, basename(path)).normalize("NFC").toLowerCase();
}

export function checkDestinations(command: string, ids: string[], values: {
  out?: string; junit?: string; bundle?: string; draft?: string;
  run?: boolean; preview?: boolean; config?: string;
}) {
  if (values.junit?.endsWith("/") ||
      (values.out?.endsWith("/") && !["review", "export"].includes(command)))
    throw Error("Choose a file name without a trailing slash.");
  const paths = [values.out, values.junit, values.bundle, values.draft];
  if (command === "init") paths.push(ids[0] ?? "lab-example");
  if (["start", "setup", "iterate", "pair", "run", "select", "abandon"].includes(command) ||
      (command === "install" && !values.preview) ||
      (command === "review" && values.out) ||
      (command === "gate" && !ids.length) || (command === "verify-fix" && values.run))
    protect(".agent-lab", true);
  for (const path of paths) if (path) protect(path);
}
