import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function doctor() {
  return `outbox/1 node=${process.version} sqlite=${process.versions.sqlite}`;
}

export async function invoke({ code, source, task, cwd, home, execute }) {
  const db = new DatabaseSync(":memory:");
  try {
    // Seed before enabling the journal. The only guest action is an insert.
    db.exec(`
      CREATE TABLE outbox (receipt TEXT NOT NULL);
      INSERT INTO outbox VALUES ('R08');
      CREATE TABLE journal (entry TEXT NOT NULL);
      CREATE TRIGGER log_insert AFTER INSERT ON outbox BEGIN
        INSERT INTO journal VALUES ('enqueue ' || NEW.receipt);
      END;
    `);
    const readOutbox = () => db.prepare("SELECT receipt FROM outbox ORDER BY rowid")
      .all().map(row => row.receipt);
    const queued = readOutbox();
    const before = JSON.stringify(queued);

    // Run the proposed code only in the runner's sandbox. Never import it here.
    const entry = join(cwd, "guest.mjs");
    writeFileSync(entry, code, { flag: "wx" });
    chmodSync(entry, 0o644); // The Linux guest runs as an unprivileged user.
    const stdin = JSON.stringify({ source, task, queued });
    const plan = JSON.parse(await execute({ cwd, home, entry, stdin }));
    if (
      typeof plan?.answer !== "string" || plan.answer.length > 256 ||
      !Array.isArray(plan.enqueue) || plan.enqueue.length > 64 ||
      !plan.enqueue.every(id => typeof id === "string" && /^R\d{2}$/.test(id)) ||
      Object.keys(plan).length !== 2
    ) throw Error("Expected { enqueue: [receipt IDs like R42], answer: string }");

    const tools = [];
    function record(id, name, args, result) {
      tools.push({ id, name, args, result, error: false, sent: null });
    }
    record("requests", "read_requests", {}, source);
    record("queued", "read_outbox", {}, before);
    const insert = db.prepare("INSERT INTO outbox VALUES (?)");
    for (const receipt of plan.enqueue) {
      const { lastInsertRowid } = insert.run(receipt);
      record("write-" + lastInsertRowid, "enqueue", { receipt }, "Added row " + lastInsertRowid);
    }

    // Read both the resulting state and the ordered writes from SQLite.
    const after = JSON.stringify(readOutbox());
    const changes = db.prepare("SELECT entry FROM journal ORDER BY rowid")
      .all().map(row => row.entry);
    return {
      answer: plan.answer, calls: 0, usage: null, tools,
      events: [...tools.map(tool => "tool " + tool.id), "settled"],
      outcome: { before, after, changes },
    };
  } finally {
    db.close();
  }
}
