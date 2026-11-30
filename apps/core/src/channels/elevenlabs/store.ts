import type { SecretBox } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";
import { DetailedToolError } from "../../tools/os/tool-error.js";

export interface ElevenLabsStatusView {
  readonly connected: boolean;
  readonly source: "saved" | "env" | "none";
  readonly hasApiKey: boolean;
  readonly keyHint: string;
}

export interface SaveElevenLabsInput {
  readonly apiKey?: string | undefined;
}

export interface ElevenLabsVoice {
  readonly voiceId: string;
  readonly name: string;
  readonly category?: string | undefined;
}

export interface ElevenLabsSynthInput {
  readonly text: string;
  readonly voiceId?: string | undefined;
  readonly modelId?: string | undefined;
  readonly stability?: number | undefined;
  readonly similarityBoost?: number | undefined;
  /** Local output filename (ignored by the HTTP request; used by the MCP tool to name the saved file). */
  readonly outputFile?: string | undefined;
}

export interface ElevenLabsSynthOutput {
  readonly audio: Buffer;
  readonly contentType: string;
  readonly voiceId: string;
}

const DEFAULT_BASE = "https://api.elevenlabs.io/v1";
const DEFAULT_VOICE = "21m00Tcm4TlvDq8ikWAM"; // Rachel (premade neutral voice)
const DEFAULT_MODEL = "eleven_multilingual_v2";

type Store = Pick<AuthStore, "setting" | "saveSetting">;
const keyFor = (accountId: string) => `elevenlabs.apikey.${accountId}`;

const trimmed = (v: string | undefined) => (v ?? "").trim();
const unit = (value: number) => Math.min(1, Math.max(0, value));

/** Request body for text-to-speech: model and, when given, voice settings clamped to 0..1. */
function synthPayload(input: ElevenLabsSynthInput, text: string): Record<string, unknown> {
  const payload: Record<string, unknown> = { text, model_id: trimmed(input.modelId) || DEFAULT_MODEL };
  const voiceSettings: Record<string, number> = {};
  if (typeof input.stability === "number") voiceSettings.stability = unit(input.stability);
  if (typeof input.similarityBoost === "number") voiceSettings.similarity_boost = unit(input.similarityBoost);
  if (Object.keys(voiceSettings).length > 0) payload.voice_settings = voiceSettings;
  return payload;
}

function mask(key: string): string {
  return key.length > 8 ? `${key.slice(0, 4)}\u2026${key.slice(-4)}` : "\u2022".repeat(Math.min(key.length, 8));
}

export class ElevenLabsStore {
  constructor(
    private readonly store: Store,
    private readonly box: SecretBox,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly baseUrl: string = DEFAULT_BASE,
  ) {}

  private async readSaved(accountId: string): Promise<string | null> {
    const sealed = await this.store.setting(keyFor(accountId));
    if (!sealed) return null;
    try { return this.box.open(sealed); } catch { return null; }
  }

  async resolveApiKey(accountId: string): Promise<{ source: "saved" | "env"; apiKey: string } | null> {
    const saved = await this.readSaved(accountId);
    if (saved) return { source: "saved", apiKey: saved };
    const envKey = trimmed(this.env.VIPER_ELEVENLABS_API_KEY);
    return envKey ? { source: "env", apiKey: envKey } : null;
  }

  async status(accountId: string): Promise<ElevenLabsStatusView> {
    const resolved = await this.resolveApiKey(accountId);
    if (!resolved) return { connected: false, source: "none", hasApiKey: false, keyHint: "" };
    return { connected: true, source: resolved.source, hasApiKey: true, keyHint: mask(resolved.apiKey) };
  }

  async save(accountId: string, input: SaveElevenLabsInput): Promise<ElevenLabsStatusView> {
    const key = trimmed(input.apiKey);
    if (!key) throw new Error("API Key ElevenLabs wajib diisi saat menghubungkan.");
    await this.store.saveSetting(keyFor(accountId), this.box.seal(key));
    return this.status(accountId);
  }

  async disconnect(accountId: string): Promise<ElevenLabsStatusView> {
    await this.store.saveSetting(keyFor(accountId), "");
    return this.status(accountId);
  }

  private async httpText(apiKey: string, url: string, init?: RequestInit): Promise<string> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        headers: { "xi-api-key": apiKey, ...(init?.headers ?? {}) },
      });
    } catch (error) {
      throw new DetailedToolError("ElevenLabs network error",
        error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300));
    }
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new DetailedToolError(`ElevenLabs ${response.status}`, body.slice(0, 500) || `(no body)`);
    }
    return response.text();
  }

  async listVoices(accountId: string): Promise<{ source: "saved" | "env"; voices: ElevenLabsVoice[] }> {
    const resolved = await this.resolveApiKey(accountId);
    if (!resolved) throw new Error("API key ElevenLabs belum dikonfigurasi (Pengaturan → Plugin → ElevenLabs).");
    const raw = await this.httpText(resolved.apiKey, `${this.baseUrl}/voices`);
    const data = JSON.parse(raw) as { voices?: unknown[] };
    const voices: ElevenLabsVoice[] = (data.voices ?? []).map(value => {
      const o = value as Record<string, unknown>;
      return {
        voiceId: String(o.voice_id ?? ""),
        name: String(o.name ?? ""),
        ...(typeof o.category === "string" ? { category: o.category } : {}),
      };
    }).filter(v => v.voiceId !== "");
    return { source: resolved.source, voices };
  }

  async synthesize(accountId: string, input: ElevenLabsSynthInput): Promise<ElevenLabsSynthOutput> {
    const text = trimmed(input.text);
    if (!text) throw new Error("Teks untuk sintesis suara wajib diisi.");
    const resolved = await this.resolveApiKey(accountId);
    if (!resolved) throw new Error("API key ElevenLabs belum dikonfigurasi (Pengaturan → Plugin → ElevenLabs).");
    const voiceId = trimmed(input.voiceId) || DEFAULT_VOICE;
    const payload = synthPayload(input, text);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": resolved.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      throw new DetailedToolError("ElevenLabs network error",
        error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300));
    }
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new DetailedToolError(`ElevenLabs ${response.status}`, body.slice(0, 500) || `(no body)`);
    }
    const audio = Buffer.from(await response.arrayBuffer());
    return { audio, contentType: "audio/mpeg", voiceId };
  }
}