// Read a frozen study directory. For custom scenarios use the same Lab case
// shape directly in a trusted config and publish your own independent receipt.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual as same } from "node:util";

const hashes = {
  dev: "1a94becc9130acaa96e6cd807ba3749d2af8f853aeb3a892628522088d9c2283",
  final: "bc350ec92a8cda9f20c62349692fe7e546753e5def584f18af535808ce6898a7",
  reserve: "37f2cd1a7af521c5d2454f0199617e1c13dec6e3cfeb87cbd4e0326de08e654c",
  transfer: "6d5ab20f310da0a93239ed9464f499e3bce141dba132aafa929b6bcbddc94daa",
};
const hash = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));

export function load(directory, split) {
  if (!Object.hasOwn(hashes, split))
    throw Error("Specify dev, final, reserve or transfer");
  const receiptPath = resolve(directory, split + ".receipt");
  if (hash(receiptPath) !== hashes[split])
    throw Error("Different case receipt");
  const receipt = json(receiptPath);
  const root = resolve(directory, split);
  const list = json(resolve(root, "cases.json"));
  if (!Array.isArray(list) || list.length !== receipt.length)
    throw Error("Incomplete case list");
  return receipt.map(([id, sourceDigest, labelsDigest], i) => {
    const item = {
      id,
      group: id,
      split: split === "dev" ? "dev" : "final",
      source: id + ".txt",
      labels: id + ".json",
    };
    if (!same(list[i], item)) throw Error("Case order, group or path mismatch");
    const source = resolve(root, item.source);
    const labels = resolve(root, item.labels);
    if (hash(source) !== sourceDigest || hash(labels) !== labelsDigest)
      throw Error("Case or answer differs from receipt");
    return { ...item, source, labels };
  });
}

if (import.meta.main) {
  if (process.argv.length !== 4)
    throw Error("Usage: node load.mjs DIRECTORY dev|final|reserve|transfer");
  console.log(JSON.stringify(load(process.argv[2], process.argv[3]), null, 2));
}
