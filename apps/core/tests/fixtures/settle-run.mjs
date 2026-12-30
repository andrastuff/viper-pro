import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { engineTransactionStores, migrateDatabase, parseId, parseMessage } from "viper-engine";
import { openProDatabase, proTransaction } from "../../src/runtime/database.ts";
import { upgradeSchema } from "../../src/runtime/schema-upgrade.ts";

const ok = result => { if (!result.ok) throw new Error(JSON.stringify(result.error)); return result.value; };
export const says = text => ({ role: "assistant", content: [{ type: "text", text }] });
/** A remark followed by a tool call: what a run that was cut off leaves as its last assistant message. */
export const saysThenCalls = text => ({ ...says(text), toolCalls: [{ id: "call-1", name: "deploy", arguments: {} }] });

/** A migrated SQLite database in its own folder, removed afterwards. */
export async function withDatabase(name, run) {
  await mkdir(path.resolve("artifacts"), { recursive: true });
  const root = await mkdtemp(path.resolve(`artifacts/${name}-`));
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  try {
    await migrateDatabase(db);
    await upgradeSchema(db, true);
    await run(db);
  } finally {
    await db.end();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/** Ends a queued run the way the engine records it: its messages, then the closing event with the stored reason. */
export async function settleRun(db, scope, { conversationId, runId, at, status, reason, messages }) {
  const run = parseId("run", runId);
  await proTransaction(db, async tx => {
    const engine = engineTransactionStores(tx, "sqlite");
    const conversation = ok(await engine.conversations.get(scope, parseId("conversation", conversationId)));
    ok(await engine.messages.append(scope, conversation.id, { expectedRevision: conversation.revision, at, runId: run,
      messages: messages.map(message => parseMessage({ id: `message-${randomUUID()}`, ...message })) }));
    const queued = ok(await engine.runs.get(scope, run));
    const running = ok(await engine.runs.transition(scope, run, { expectedRevision: queued.revision, at, to: "running", events: [] }));
    ok(await engine.runs.transition(scope, run, { expectedRevision: running.revision, at, to: status, events: [
      { eventId: parseId("run_event", `run_event-${randomUUID()}`), type: `run.${status}`, occurredAt: at, payload: { status, reason } }] }));
  });
}
