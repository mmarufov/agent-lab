import { checkForCredentials } from "../../contracts/src/portable";

// Only the iteration that saved a version or its replayed history can supply
// these names. Portable comparisons establish eligibility alone.
export type Project = { invocation?: string; config?: string; entry?: string };
export type SavedVersion = Project & { current: string; previous: string };

// A report may leave the project. Keep copyable commands restricted to known
// launchers and plain project-relative paths, even for shell-quoted CLI input.
export function portableCommands({ invocation, config, entry }: Project) {
  const launchers = ["node ./agent-lab.mjs", "node .agent-lab/bin/agent-lab.mjs", "./node_modules/.bin/agent-lab"];
  const lab = invocation && launchers.includes(invocation) ? invocation : "agent-lab";
  const placeholders: string[] = [];
  function portable(path: string) {
    if (path === "FILE" || !/^[a-zA-Z0-9_./-]+$/.test(path) ||
        path.split("/").some(part => !part || (part.startsWith(".") && part !== ".agent-lab"))) return false;
    try {
      checkForCredentials(path);
      return true;
    } catch {
      return false;
    }
  }
  function option(key: string, value?: string) {
    if (!value) return "";
    const path = value.replace(/^\.\//, "");
    if (!portable(path)) {
      const name = key.toUpperCase();
      placeholders.push(name);
      return " --" + key + " " + name;
    }
    return " --" + key + (path.startsWith("-") ? "=" : " ") + path;
  }
  const configArg = option("config", config);
  const iterateArgs = configArg + option("entry", entry);
  const hint = placeholders.length
    ? '<p class="note">Replace ' + placeholders.join(" and ") + " with the original quoted project path before running these commands.</p>"
    : "";
  return { lab, configArg, iterateArgs, hint };
}

export const nextStyles = `
.next { border:1px solid var(--line); border-radius:.5rem; padding:1rem; margin:1rem 0 }
.next h2 { font-size:1.125rem; margin:0 }
.next p { font-size:.875rem; margin:.35rem 0 }
.next .choices { display:grid; grid-template-columns:repeat(3,1fr); gap:.75rem; margin:.65rem 0 }
.next details { margin:0; padding:0; border-top:1px solid var(--line) }
.next summary { font-size:.9375rem; font-weight:600; padding:.6rem 0 }
.next pre { margin:.35rem 0 }
.next pre span { white-space:nowrap }
@media (max-width:60rem) { .next .choices { grid-template-columns:1fr; gap:0 } }
`;

export function nextSteps({ current, previous, ...project }: SavedVersion) {
  const { lab, configArg, iterateArgs, hint } = portableCommands(project);
  // These values appear in copyable shell commands. A new version may branch
  // from any older parent after a rollback.
  const version = (v: string) =>
    typeof v === "string" && /^v[1-9]\d*$/.test(v) && Number.isSafeInteger(Number(v.slice(1)));
  if (
    !version(current) ||
    !version(previous) ||
    Number(current.slice(1)) <= Number(previous.slice(1))
  )
    throw Error("Expected a new local version and its earlier parent.");

  return `<aside class="next" aria-labelledby="choices">
    <h2 id="choices">Choose what happens next</h2>
    <p>Your coding agent should wait for your choice. Preview the change with <code>${lab} review ${current}${configArg}</code>.</p>${hint}
    <div class="choices">
      <details><summary>Accept for review</summary>
        <p>Save local notes and both snapshots. Add <code>--target FILE</code> with the tested ${previous} file
        to replace the snapshots with a patch. Git and your application stay unchanged.</p>
        <pre><code>${lab} review ${current} --out draft${configArg}</code></pre></details>
      <details><summary>Keep iterating from ${current}</summary>
        <p>Edit the candidate and hypothesis, then test on development cases.
        ${project.entry ? "" : "Repeat <code>--entry FILE</code> for a custom entry."}</p>
        <pre><code>${lab} iterate --split dev <span>--continue-from ${current}</span>${iterateArgs}</code></pre></details>
      <details><summary>Return to ${previous}</summary>
        <p>Switch the local baseline back to ${previous}. Both versions stay saved.</p>
        <pre><code>${lab} select ${previous}${configArg}</code></pre></details>
    </div>
    <p class="note">Confirm ${current} is still current with <code>${lab} history${configArg}</code> in the original project.
    ${configArg ? "" : "For a custom configuration, repeat <code>--config FILE</code> on each command."}</p>
  </aside>`;
}
