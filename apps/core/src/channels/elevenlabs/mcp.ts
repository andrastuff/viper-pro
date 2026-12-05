import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../../auth/store.js";
import { toolFailure } from "../../server/tool-errors.js";
import type { ElevenLabsStore, ElevenLabsSynthInput } from "./store.js";

export interface ElevenLabsMcpDeps {
  readonly accounts: Pick<AuthStore, "byActorId" | "owner">;
  readonly elevenlabs: ElevenLabsStore;
}

export interface ElevenLabsMcpOptions {
  readonly workspaceRoot?: string | undefined;
}

const json = (data: Record<string, unknown>, isError = false) => ({
  isError,
  structuredContent: { kind: "viper_elevenlabs_v1", ...data },
  content: [{ type: "text" as const, text: String(data.message ?? (isError ? "ElevenLabs failed." : "ElevenLabs operation succeeded.")) }],
});

async function resolveAccountId(accounts: Pick<AuthStore, "byActorId" | "owner">, scope?: TrustedScope): Promise<string> {
  if (scope?.actorId) {
    const acc = await accounts.byActorId(scope.actorId);
    if (acc) return acc.id;
  }
  const owner = await accounts.owner();
  if (owner) return owner.id;
  throw new Error("No authenticated account found for ElevenLabs.");
}

function safeOutputName(outputFile: string | undefined, now: number): string {
  if (outputFile && /^[a-zA-Z0-9._-]{1,120}\.mp3$/.test(outputFile)) return outputFile;
  return `elevenlabs-${now}.mp3`;
}

async function statusHandler(deps: ElevenLabsMcpDeps, scope?: TrustedScope) {
  const accountId = await resolveAccountId(deps.accounts, scope);
  const st = await deps.elevenlabs.status(accountId);
  const message = st.connected
    ? `ElevenLabs siap (key ${st.keyHint}, sumber: ${st.source}).`
    : "ElevenLabs belum dikonfigurasi. Atur di Pengaturan → Plugin → ElevenLabs atau lewat variabel VIPER_ELEVENLABS_API_KEY.";
  return json({ ...st, message });
}

async function voicesHandler(deps: ElevenLabsMcpDeps, scope?: TrustedScope) {
  const accountId = await resolveAccountId(deps.accounts, scope);
  const { source, voices } = await deps.elevenlabs.listVoices(accountId);
  return json({ ok: true, source, count: voices.length, voices, message: `Ditemukan ${voices.length} suara ElevenLabs.` });
}

async function synthesizeHandler(deps: ElevenLabsMcpDeps, scope: TrustedScope | undefined, opts: ElevenLabsMcpOptions, args: ElevenLabsSynthInput) {
  const ws = opts.workspaceRoot;
  if (!ws) throw new Error("workspaceRoot tidak tersedia untuk output ElevenLabs.");
  const accountId = await resolveAccountId(deps.accounts, scope);
  const result = await deps.elevenlabs.synthesize(accountId, args);
  const outDir = path.join(ws, "output");
  await mkdir(outDir, { recursive: true });
  const name = safeOutputName(args.outputFile, Date.now());
  const abs = path.join(outDir, name);
  await writeFile(abs, result.audio);
  const rel = `output/${name}`;
  return json({ ok: true, path: rel, bytes: result.audio.length, contentType: result.contentType, voiceId: result.voiceId,
    message: `Audio TTS tersimpan di ${rel}. Publikasikan dengan artifact_publish agar bisa diunduh.` });
}

export function registerElevenLabsTools(server: McpServer, deps: ElevenLabsMcpDeps, scope?: TrustedScope, opts: ElevenLabsMcpOptions = {}) {
  server.registerTool("elevenlabs_status", {
    description: "Check whether an ElevenLabs API key is configured for this account (stored encrypted, or from env VIPER_ELEVENLABS_API_KEY).",
    inputSchema: z.object({}).strict(),
    annotations: { readOnlyHint: true },
  }, async () => {
    try { return await statusHandler(deps, scope); } catch (error) { return toolFailure(error); }
  });

  server.registerTool("elevenlabs_voices", {
    description: "List available ElevenLabs voices for the configured account (voice_id and name).",
    inputSchema: z.object({}).strict(),
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async () => {
    try { return await voicesHandler(deps, scope); } catch (error) { return toolFailure(error); }
  });

  server.registerTool("elevenlabs_synthesize", {
    description: "Synthesize text into speech audio (MP3) via ElevenLabs and save it to <workspace>/output/. Returns the relative path for artifact_publish.",
    inputSchema: z.object({
      text: z.string().trim().min(1).max(5000),
      voiceId: z.string().trim().max(100).optional(),
      modelId: z.string().trim().max(100).optional(),
      stability: z.number().min(0).max(1).optional(),
      similarityBoost: z.number().min(0).max(1).optional(),
      outputFile: z.string().trim().max(120).optional(),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, async args => {
    try { return await synthesizeHandler(deps, scope, opts, args); } catch (error) { return toolFailure(error); }
  });
}