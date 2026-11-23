// Live check of HttpChatDriver against a running stack, through the SAME path the browser uses:
// viper-ui (/viper-api rewrite) → viper-host → engine → model → MCP gateway. Not part of `npm test`.
//   TOKEN_FILE=<file with a launchpad APP_TOKEN> npx tsx scripts/live-http-driver.mts ["question"] [--accept|--reject]
// Prints status changes, tools and the answer; never prints the token.
import { readFileSync } from "node:fs";
import { HttpChatDriver } from "../src/lib/chat/http-driver";
import { createViperClient } from "../src/lib/viper/client";

const baseUrl = process.env.VIPER_API_URL ?? "http://localhost:3100/viper-api";
const token = readFileSync(String(process.env.TOKEN_FILE), "utf8").trim();
const question = process.argv[2] ?? "Ardi Mahendra lahir tanggal berapa?";
const decision = process.argv.includes("--accept") ? "accept" : "reject";

// PAGE_CONTEXT='{"page":"employee-detail","employeeId":"D-0005"}' simulates the embed host page context.
const pageContext = JSON.parse(process.env.PAGE_CONTEXT ?? "{}") as Record<string, unknown>;
const driver = new HttpChatDriver(createViperClient({ baseUrl, getToken: () => token }), { getContext: () => pageContext });
const seen: string[] = [];
driver.subscribe(() => {
  const status = driver.getState().status;
  if (seen.at(-1) !== status) { seen.push(status); console.log(`[${new Date().toISOString().slice(11,19)}] status ${status}`); }
});

const until = async (done: () => boolean, ms = 180_000) => {
  for (const end = Date.now() + ms; Date.now() < end && !done();) await new Promise((r) => setTimeout(r, 200));
};
const terminal = () => ["completed", "partial", "failed", "cancelled"].includes(driver.getState().status);

await driver.send(question);
console.log(`[${new Date().toISOString().slice(11,19)}] send returned`);
await until(() => terminal() || driver.getState().status === "waiting_for_approval");
const approval = driver.getState().approval;
if (approval) {
  console.log(`approval: ${approval.summary} -> ${decision}`);
  await driver.decideApproval(decision);
  await until(terminal);
}
const state = driver.getState();
const assistant = state.messages.filter((m) => m.role === "assistant").at(-1);
console.log(JSON.stringify({ statuses: seen, conversationId: state.conversationId, error: state.error,
  tools: assistant?.tools.map((t) => `${t.title} (${t.name}): ${t.status}`) }, null, 1));
console.log(`answer: ${assistant?.text.slice(0, 400) ?? "(none)"}`);
process.exit(0);
