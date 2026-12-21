import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { exportBundle, verifyBundle, verifyRecords } from "../../runner/src/bundle";
import { verifyFix } from "../../runner/src/fix";
import { renderFix } from "../../report/src/fix";
import { embedded } from "./assets";
import { outputPath } from "./destinations";
import { summary } from "./verify-fix";

const checks = ["calendar", "authorized", "history", "decision"];
const target = "confirm-15";

// Both distributions use the same original, unmodified evidence bytes.
// Expand only when a developer chooses this study.
function recorded(root: string, name: "development" | "validation") {
  if (!embedded) return verifyBundle(join(root, name));
  const data = gunzipSync(Buffer.from(embedded["calendar/" + name], "base64"), {
    maxOutputLength: 8 * 1024 * 1024,
  });
  return verifyRecords(data.toString("utf8"), embedded["calendar/" + name + ".sha256"]);
}

export function calendarDemo(assets: string, out?: string, bundle?: string) {
  const root = join(assets, "../calendar-study");
  const report = out ? outputPath(out) : undefined;
  if (bundle && report === outputPath(bundle)) throw Error("Use separate report and bundle paths.");

  const dev = recorded(root, "development");
  const final = recorded(root, "validation");
  const repair = { ...verifyFix(dev, target, checks, final), needsDecision: false };
  const credit = embedded?.["calendar/README.md"] ?? readFileSync(join(root, "README.md"), "utf8");
  const notice =
    "Includes adapted SMCalFlow 2.0 data by Semantic Machines and collaborators, Microsoft (CC BY-SA 4.0).";
  const example = {
    title: "OpenClaw calendar",
    description:
      "Asked for 2 pm, the assistant submitted the existing 1 pm start. The new tool blocked the write and the assistant reported the conflict. Both fixes came from repeating this one request. The guard never triggered on fresh requests. Once triggered, it also blocks legitimate corrections in the same request.",
  };
  const text = [
    "OpenClaw calendar • recorded example • offline replay",
    example.description,
    "",
    ...summary(repair),
    "",
    notice,
  ];
  if (bundle) {
    mkdirSync(bundle, { mode: 0o700 });
    writeFileSync(join(bundle, "README.md"), credit, { mode: 0o600, flag: "wx" });
    exportBundle(dev, join(bundle, "development"));
    exportBundle(final, join(bundle, "validation"));
    text.push("Both comparisons saved to " + bundle + ". See README.md for the replay commands.");
  } else
    text.push(
      "Add --bundle DIR to inspect both complete comparisons, source changes and write records.",
    );
  if (out) {
    writeFileSync(out, renderFix(repair, true, example), { flag: "wx", mode: 0o600 });
    text.push("Open " + out + " in your browser.");
  }
  return {
    result: { recorded: true, framework: "openclaw", repair, notice, credit, out, bundle },
    text: text.join("\n"),
    // As for other recorded demos, success describes the replay itself.
    exitCode: 0,
  };
}
