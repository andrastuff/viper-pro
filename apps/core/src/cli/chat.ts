import readline from "node:readline/promises";
import { resolveProfileHome } from "../config/profile.js";

export interface CliChatOptions {
  readonly baseUrl?: string;
  readonly token?: string;
  readonly profile?: string;
}

interface ChatState { conversationId?: string | undefined }
export type LocalCommandResult = "exit" | "handled" | "send";

/** Slash commands handled in the terminal itself; anything else is sent to the server as a message. */
export function localCommand(line: string, state: ChatState, profile: { readonly profile: string; readonly homeDir: string }): LocalCommandResult {
  if (line === "/exit" || line === "/quit") return "exit";
  if (line === "/clear") { state.conversationId = undefined; console.log("Sesi percakapan direset.\n"); return "handled"; }
  if (line === "/help") { console.log("Perintah: /help, /clear (sesi baru), /profile, /exit\n"); return "handled"; }
  if (line === "/profile") { console.log(`Profile: ${profile.profile} (${profile.homeDir})\n`); return "handled"; }
  return "send";
}

/** Posts one message; remembers the conversation id the server returns and prints the reply (or the HTTP error). */
async function sendChat(baseUrl: string, token: string | undefined, line: string, state: ChatState): Promise<void> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}/api/v1/chat`, {
    method: "POST",
    headers,
    body: JSON.stringify({ message: line, ...(state.conversationId ? { conversationId: state.conversationId } : {}) }),
  });
  if (!res.ok) { console.error(`[HTTP ${res.status}] ${await res.text()}\n`); return; }
  const data = (await res.json()) as { conversationId?: string; reply?: string; text?: string };
  if (data.conversationId) state.conversationId = data.conversationId;
  console.log(`\n${data.reply ?? data.text ?? JSON.stringify(data)}\n`);
}

/**
 * Interactive terminal chat loop (`./viper chat`) backed by Viper Core's conversation API.
 */
export async function runInteractiveChat(options: CliChatOptions = {}): Promise<void> {
  const baseUrl = (options.baseUrl ?? process.env.VIPER_CORE_URL ?? "http://127.0.0.1:4400").replace(/\/$/, "");
  const profilePaths = resolveProfileHome({
    ...(options.profile ? { argv: ["--profile", options.profile] } : {}),
  });
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const state: ChatState = {};

  console.log(`Viper Pro CLI (profile: ${profilePaths.profile}, server: ${baseUrl})`);
  console.log("Ketik pesan atau /help, /clear, /exit.\n");

  try {
    while (true) {
      const line = (await rl.question("viper> ")).trim();
      if (!line) continue;
      const action = localCommand(line, state, profilePaths);
      if (action === "exit") break;
      if (action === "send") await sendChat(baseUrl, options.token, line, state);
    }
  } finally {
    rl.close();
  }
}
