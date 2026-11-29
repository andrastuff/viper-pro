// Narration: Gemini TTS for every scene from ONE model (one video, one narrator), next model on quota, then Edge neural, then macOS.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const API = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
export const FALLBACK_MODELS = ["gemini-3.8-flash-lite-tts"];
const RETRY = new Set([429, 500, 502, 503, 504]);

/** Director's-notes layout: Gemini TTS follows it as direction. A plain "Say warmly: ..." prefix is READ ALOUD. */
export function promptFor(text, style) {
  const direction = String(style ?? "").split(/\s+/).join(" ").trim();
  return direction ? `### DIRECTOR'S NOTES\nStyle: ${direction}\n\n#### TRANSCRIPT\n${text.trim()}` : text.trim();
}

const cacheName = (engine, text, voice, style, model) =>
  `${engine}-${crypto.createHash("sha256").update(JSON.stringify([2, text, voice, style, model])).digest("hex").slice(0, 24)}.wav`;

function writeWav(data, mime, target) {
  if (data.subarray(0, 4).toString() === "RIFF") return fs.writeFileSync(target, data);
  const rate = Number(/rate=(\d+)/.exec(mime ?? "")?.[1] ?? 24000);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4); header.write("WAVEfmt ", 8); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(target, Buffer.concat([header, data]));
}

async function gemini(text, voice, style, model, target) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new Error("GEMINI_API_KEY is not available to skills (add it to VIPER_SKILL_ENV_ALLOWLIST)");
  const body = { contents: [{ parts: [{ text: promptFor(text, style) }] }],
    generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } };
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(API(model), { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body), signal: AbortSignal.timeout(180000) });
    if (response.ok) {
      const part = (await response.json()).candidates[0].content.parts[0].inlineData;
      return writeWav(Buffer.from(part.data, "base64"), part.mimeType, target);
    }
    const detail = await response.text();
    const quota = response.status === 429 && /quota/i.test(detail);
    if (!RETRY.has(response.status) || quota || attempt >= 3) {
      const message = /"message":\s*"([^"]+)"/.exec(detail)?.[1] ?? detail.slice(0, 160);
      throw new Error(`HTTP ${response.status}: ${message.slice(0, 160)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000 * 2 ** attempt));
  }
}

const MALE = new Set(["Charon", "Puck", "Fenrir", "Orus", "Iapetus", "Enceladus", "Umbriel", "Algieba", "Algenib", "Rasalgethi", "Alnilam",
  "Schedar", "Achird", "Zubenelgenubi", "Sadachbara", "Sadaltager"]);

/** edge-tts CLI: the project .venv first (installed with Viper), then PATH. */
function edgeBinary() {
  const venv = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../../../.venv/bin/edge-tts");
  return fs.existsSync(venv) ? venv : "edge-tts";
}

/** Microsoft Edge neural voices: far more natural Indonesian than the macOS voice; same gender as the chosen Gemini voice. */
function edge(text, voice, target) {
  const edgeVoice = MALE.has(voice) ? "id-ID-ArdiNeural" : "id-ID-GadisNeural";
  const mp3 = target.replace(/\.wav$/, ".mp3");
  execFileSync(edgeBinary(), ["--voice", edgeVoice, "--rate=+5%", "--text", text, "--write-media", mp3], { timeout: 180000, stdio: "pipe" });
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", mp3, "-ar", "24000", "-ac", "1", target]);
  fs.rmSync(mp3, { force: true });
}

function say(text, target) {
  const aiff = target.replace(/\.wav$/, ".aiff");
  execFileSync("say", ["-v", "Damayanti", "-o", aiff, text], { timeout: 300000 });
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", aiff, "-ar", "24000", "-ac", "1", target]);
  fs.rmSync(aiff, { force: true });
}

async function oneEngine(jobs, engine, model, cfg, cacheDir) {
  const out = {};
  await Promise.all(Object.entries(jobs).map(async ([index, text]) => {
    const target = path.join(cacheDir, cacheName(engine, text, cfg.voice, cfg.style, model));
    if (!(fs.existsSync(target) && fs.statSync(target).size > 1000)) {
      if (engine === "gemini") await gemini(text, cfg.voice, cfg.style, model, target);
      else if (engine === "edge") edge(text, cfg.voice, target);
      else say(text, target);
    }
    out[index] = target;
  }));
  return out;
}

/** {sceneIndex: wavPath} plus the engine/model used and any warning for the user. */
export async function narrateAll(scenes, cfg, cacheDir) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const jobs = Object.fromEntries(scenes.map((s, i) => [i, String(s.narration ?? "").trim()]).filter(([, text]) => text));
  if (Object.keys(jobs).length === 0) return { files: {}, model: null, warnings: [] };
  const errors = [];
  for (const model of [...new Set([cfg.model, ...FALLBACK_MODELS])]) {
    try {
      const files = await oneEngine(jobs, "gemini", model, cfg, cacheDir);
      return { files, model, warnings: model === cfg.model ? [] : [`${cfg.model} gagal (${errors[0]}); narasi memakai ${model}.`] };
    } catch (error) { errors.push(String(error.message ?? error)); }
  }
  if (cfg.fallback === false) throw new Error(`Gemini TTS failed: ${errors.join("; ")}`);
  try {
    const files = await oneEngine(jobs, "edge", "edge", cfg, cacheDir);
    return { files, model: "edge-neural", warnings: [`Gemini TTS gagal (${errors.at(-1)}); seluruh narasi memakai suara Edge neural Indonesia.`] };
  } catch (error) { errors.push(String(error.message ?? error).slice(0, 160)); }
  const files = await oneEngine(jobs, "say", "say", cfg, cacheDir);
  return { files, model: "macos-say", warnings: [`Gemini dan Edge TTS gagal (${errors.at(-1)}); seluruh narasi memakai suara offline macOS.`] };
}
