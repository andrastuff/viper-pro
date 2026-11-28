// Viper CLI: talk to the running core from any terminal.
//   viper login | logout | whoami
//   viper run "prompt" [--yes]      one-shot (streams answer, asks y/n for approvals; --yes accepts all)
//   viper chat [--yes]              interactive REPL (/new, /exit)
// Auth: VIPER_API_TOKEN, or token saved by `viper login` in ~/.viper/cli.json. Core: VIPER_API_URL or http://127.0.0.1:${VIPER_PRO_PORT||4400}
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline";

const BASE = (process.env.VIPER_API_URL || `http://127.0.0.1:${process.env.VIPER_PRO_PORT || 4400}`).replace(/\/$/, "");
const CONFIG = path.join(os.homedir(), ".viper", "cli.json");
const TERMINAL = new Set(["completed", "partial", "failed", "cancelled"]);
const args = process.argv.slice(2);
const autoYes = args.includes("--yes") || args.includes("-y");
const positional = args.filter((a) => !a.startsWith("-"));
// Lines are queued from one reader so piped input is never lost between questions.
const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: process.stdin.isTTY });
const lineQueue = [];
const lineWaiters = [];
let inputClosed = false;
rl.on("line", (line) => { const waiter = lineWaiters.shift(); if (waiter) waiter(line); else lineQueue.push(line); });
rl.on("close", () => { inputClosed = true; while (lineWaiters.length) lineWaiters.shift()(""); });
const ask = (q) => new Promise((resolve) => {
  process.stderr.write(q);
  if (lineQueue.length) return resolve(lineQueue.shift());
  if (inputClosed) return resolve("");
  lineWaiters.push(resolve);
});
const dim = (s) => (process.stderr.isTTY ? `\x1b[2m${s}\x1b[0m` : s);

const readConfig = () => { try { return JSON.parse(fs.readFileSync(CONFIG, "utf8")); } catch { return {}; } };
const token = () => process.env.VIPER_API_TOKEN || readConfig().token || "";

async function api(method, route, body, headers = {}) {
  let response;
  try {
    response = await fetch(BASE + route, { method, headers: { accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token() ? { authorization: `Bearer ${token()}` } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch (error) { throw new Error(`Core tidak terjangkau di ${BASE} (${error.message}). Jalankan: ./viper start`); }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) throw new Error("Belum login. Jalankan: viper login");
    throw new Error(`${method} ${route} -> ${response.status} ${data?.error?.message ?? ""}`.trim());
  }
  return data;
}

async function login() {
  const email = await ask("Email: ");
  const password = await ask("Password: ");
  const result = await api("POST", "/api/pro/auth/login", { email: email.trim(), password });
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  fs.writeFileSync(CONFIG, JSON.stringify({ token: result.token, expiresAt: result.expiresAt, baseUrl: BASE }), { mode: 0o600 });
  console.error(`Login berhasil sebagai ${result.account?.email ?? email}.`);
}

async function* sse(runId, signal) {
  const response = await fetch(`${BASE}/api/v1/runs/${encodeURIComponent(runId)}/events`, { headers: { accept: "text/event-stream", authorization: `Bearer ${token()}` }, signal });
  if (!response.ok || !response.body) throw new Error(`events -> ${response.status}`);
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let index;
    while ((index = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const frame = buffer.slice(0, index);
      buffer = buffer.slice(index).replace(/^\r?\n\r?\n/, "");
      let event = "message"; const data = [];
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (data.length) { try { yield { event, data: JSON.parse(data.join("\n")) }; } catch { /* ignore malformed */ } }
    }
  }
}

const textOf = (content) => (content ?? []).flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n\n").trim();

async function decide(approval) {
  const tool = approval.proposal?.tool?.name ?? "tool";
  console.error(`\n? Persetujuan: ${tool}\n${dim(JSON.stringify(approval.arguments ?? {}, null, 2).slice(0, 1500))}`);
  const accept = autoYes || /^(y|ya|yes)$/i.test((await ask("Izinkan? [y/N] ")).trim());
  await api("POST", `/api/v1/approvals/${encodeURIComponent(approval.approvalId)}/decision`,
    { expectedRevision: approval.revision, proposal: approval.proposal, decision: accept ? "accept" : "reject" });
  console.error(accept ? "  -> diizinkan" : "  -> ditolak");
}

async function runPrompt(conversationId, text) {
  const run = await api("POST", `/api/v1/conversations/${conversationId}/runs`,
    { input: { content: [{ type: "text", text }] } }, { "Idempotency-Key": crypto.randomUUID() });
  const abort = new AbortController();
  const onSigint = () => { api("POST", `/api/v1/runs/${run.runId}/cancel`, {}).catch(() => {}); abort.abort(); };
  process.once("SIGINT", onSigint);
  let streamed = false; const handled = new Set();
  try {
    for await (const { event, data } of sse(run.runId, abort.signal)) {
      if (event === "message.delta") { streamed = true; process.stdout.write(data.delta ?? ""); continue; }
      switch (data.type) {
        case "tool.started": console.error(dim(`\n• ${data.payload?.name ?? data.payload?.tool?.name ?? "tool"}`)); break;
        case "tool.failed": console.error(dim(`  ✗ ${data.payload?.reason ?? "gagal"}`)); break;
        case "approval.required": {
          const approval = data.payload.approval;
          if (!handled.has(approval.approvalId)) { handled.add(approval.approvalId); await decide(approval); }
          break;
        }
        case "run.input_required": {
          const answer = await ask(`\n${data.payload?.question ?? "Input diperlukan"}\n> `);
          const snapshot = await api("GET", `/api/v1/runs/${run.runId}`);
          await api("POST", `/api/v1/runs/${run.runId}/inputs`, { inputId: crypto.randomUUID(), expectedRevision: snapshot.revision, input: { content: [{ type: "text", text: answer }] } });
          break;
        }
        case "run.failed": case "run.partial": console.error(`\n[${data.type}] ${data.payload?.reason ?? ""}`); break;
        default: break;
      }
    }
  } catch (error) { if (!abort.signal.aborted) throw error; console.error("\n(dibatalkan)"); }
  finally { process.off("SIGINT", onSigint); }
  const snapshot = await api("GET", `/api/v1/runs/${run.runId}`);
  if (!streamed) {
    const history = await api("GET", `/api/v1/conversations/${conversationId}`);
    const last = history.messages?.filter((m) => m.role === "assistant").at(-1);
    if (last) process.stdout.write(textOf(last.content));
  }
  process.stdout.write("\n");
  return snapshot.status;
}

async function main() {
  const [command, ...rest] = positional;
  if (command === "login") return login();
  if (command === "logout") { fs.rmSync(CONFIG, { force: true }); return console.error("Token dihapus."); }
  if (command === "whoami") { const me = await api("GET", "/api/pro/auth/me"); return console.log(JSON.stringify(me, null, 2)); }
  if (command === "run") {
    const prompt = rest.join(" ").trim() || (process.stdin.isTTY ? "" : fs.readFileSync(0, "utf8").trim());
    if (!prompt) throw new Error('Pakai: viper run "perintah"');
    const conversation = await api("POST", "/api/v1/conversations", { title: prompt.slice(0, 80) });
    const status = await runPrompt(conversation.conversationId, prompt);
    process.exitCode = status === "completed" ? 0 : 1;
    return;
  }
  if (command === "chat" || command === undefined) {
    let conversation = await api("POST", "/api/v1/conversations", { title: `CLI ${path.basename(process.cwd())}` });
    console.error(`Viper CLI (${process.cwd()}). /new = percakapan baru, /exit = keluar, Ctrl+C = batalkan run.`);
    for (;;) {
      const line = (await ask("\n› ")).trim();
      if (!line) continue;
      if (line === "/exit" || line === "/quit") break;
      if (line === "/new") { conversation = await api("POST", "/api/v1/conversations", {}); console.error("Percakapan baru."); continue; }
      try { await runPrompt(conversation.conversationId, `[cwd: ${process.cwd()}]\n${line}`); } catch (error) { console.error(`Error: ${error.message}`); }
    }
    return;
  }
  throw new Error(`Perintah tidak dikenal: ${command}. Pakai: login | run | chat | whoami | logout`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => rl.close());
