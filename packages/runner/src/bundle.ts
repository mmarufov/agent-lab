import { boundedFile } from "./inputs";
import { isUtf8 } from "node:buffer";
import { checkForCredentials } from "../../contracts/src/portable";
import {
  mkdirSync,
  writeFileSync,
  readdirSync,
  lstatSync,
} from "node:fs";
import { join } from "node:path";
import { type Comparison } from "../../contracts/src/experiment";
import { hash } from "./trace";
import { compareRuns, matchesEarlierTimeoutRecord } from "./compare";

export function exportBundle(c: Comparison, directory: string) {
  const data = JSON.stringify(compareRuns(c.base, c.candidate, c.policy ?? 1)) + "\n";
  if (Buffer.byteLength(data) > 128 * 1024 * 1024)
    throw Error("Bundle exceeds 128 MiB.");
  checkForCredentials(data);
  mkdirSync(directory, { mode: 0o700 });
  writeFileSync(join(directory, "comparison.json"), data, {
    flag: "wx",
    mode: 0o600,
  });
  writeFileSync(
    join(directory, "SHA256SUMS"),
    hash(data) + "  comparison.json\n",
    { flag: "wx", mode: 0o600 },
  );
}
export function verifyBundle(directory: string): Comparison {
  if (!lstatSync(directory).isDirectory()) throw Error("Choose a local bundle directory without links.");
  const files = readdirSync(directory).sort();
  if (
    files.join("|") !== "SHA256SUMS|comparison.json" ||
    files.some((f) => !lstatSync(join(directory, f)).isFile())
  )
    throw Error(
      "Expected exactly SHA256SUMS and comparison.json as regular files.",
    );
  if (
    lstatSync(join(directory, "comparison.json")).size > 128 * 1024 * 1024 ||
    lstatSync(join(directory, "SHA256SUMS")).size > 128
  )
    throw Error("Bundle exceeds offline replay limits.");
  const bytes = boundedFile(join(directory, "comparison.json"), 128 * 1024 * 1024);
  if (!isUtf8(bytes)) throw Error("Bundle contains invalid UTF-8.");
  const data = bytes.toString("utf8");
  return verifyRecords(
    data,
    boundedFile(join(directory, "SHA256SUMS"), 128).toString("utf8"),
  );
}

export function verifyRecords(data: string, checksum: string): Comparison {
  if (checksum !== hash(data) + "  comparison.json\n")
    throw Error("Bundle checksum mismatch.");
  const { base, candidate, policy } = JSON.parse(data);
  if (policy !== undefined && policy !== 2) throw Error("Unsupported comparison policy.");
  const comparison = compareRuns(base, candidate, policy ?? 1);
  if (
    data !== JSON.stringify(comparison) + "\n" &&
    !matchesEarlierTimeoutRecord(comparison, data)
  )
    throw Error("Bundle comparison does not match the evidence.");
  return comparison;
}
