import readline from "node:readline/promises";
import { resolveProfileHome } from "../config/profile.js";

export interface CliChatOptions {
  readonly baseUrl?: string;
  readonly token?: string;
  readonly profile?: string;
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
  let conversationId: string | undefined;

  console.log(`Viper Pro CLI (profile: ${profilePaths.profile}, server: ${baseUrl})`);
  console.log("Ketik pesan atau /help, /clear, /exit.\n");

  try {
    while (true) {
      const line = (await rl.question("viper> ")).trim();
      if (!line) continue;
      if (line === "/exit" || line === "/quit") break;
      if (line === "/clear") {
        conversationId = undefined;
        console.log("Sesi percakapan direset.\n");
        continue;
      }
      if (line === "/help") {
        console.log("Perintah: /help, /clear (sesi baru), /profile, /exit\n");
        continue;
      }
      if (line === "/profile") {
        console.log(`Profile: ${profilePaths.profile} (${profilePaths.homeDir})\n`);
        continue;
      }

      const headers: Record<string, string> = { "content-type": "application/json" };
      if (options.token) headers.authorization = `Bearer ${options.token}`;
      const res = await fetch(`${baseUrl}/api/v1/chat`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: line, ...(conversationId ? { conversationId } : {}) }),
      });
      if (!res.ok) {
        console.error(`[HTTP ${res.status}] ${await res.text()}\n`);
        continue;
      }
      const data = (await res.json()) as { conversationId?: string; reply?: string; text?: string };
      if (data.conversationId) conversationId = data.conversationId;
      console.log(`\n${data.reply ?? data.text ?? JSON.stringify(data)}\n`);
    }
  } finally {
    rl.close();
  }
}
