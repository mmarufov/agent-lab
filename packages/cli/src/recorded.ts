import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { verifyBundle, verifyRecords } from "../../runner/src/bundle";
import { embedded } from "./assets";

type Study = "calendar-study" | "vercel-study" | "vercel-study/follow-up";

export function studyNotes(assets: string, study: Study) {
  return embedded?.[study + "/README.md"] ??
    readFileSync(join(assets, "..", study, "README.md"), "utf8");
}

// Source and packaged demos must replay the original evidence bytes. Expand
// only the requested study and verify both the digest and the computed verdict.
export function recorded(assets: string, study: Study, split: "development" | "validation") {
  if (!embedded) return verifyBundle(join(assets, "..", study, split));
  const key = study + "/" + split;
  const data = gunzipSync(Buffer.from(embedded[key], "base64"), {
    maxOutputLength: 8 * 1024 * 1024,
  });
  return verifyRecords(data.toString("utf8"), embedded[key + ".sha256"]);
}
