import fs from "node:fs";
import path from "node:path";
import { ENV_FILE, paint, readEnv } from "./launch.mjs";

const PROVIDER_NAMES = {
  anthropic: "Anthropic Claude",
  gemini: "Google Gemini",
  openai: "OpenAI",
  qwen: "Qwen · DashScope",
  ollama: "Ollama (Local)",
  antigravity: "Antigravity bridge",
  chatgpt: "ChatGPT plan",
};

const PROVIDER_KEY_ENVS = {
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
  qwen: "DASHSCOPE_API_KEY",
};

const PROVIDER_MODEL_ENVS = {
  anthropic: "VIPER_MODEL",
  gemini: "VIPER_GEMINI_MODEL",
  openai: "VIPER_OPENAI_MODEL",
  qwen: "VIPER_QWEN_MODEL",
  ollama: "VIPER_OLLAMA_MODEL",
  antigravity: "VIPER_ANTIGRAVITY_MODEL",
  chatgpt: "VIPER_CHATGPT_MODEL",
};

const DEFAULT_MODELS = {
  anthropic: ["claude-opus-5-5", "claude-haiku-4-5"],
  gemini: ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
  openai: ["gpt-4o", "gpt-4o-mini", "o1"],
  qwen: ["qwen-plus", "qwen-flash", "qwen-max"],
  ollama: ["qwen3:8b"],
  antigravity: ["gemini-2.5-flash-thinking"],
  chatgpt: ["gpt-6.2-sol"],
};

export function setEnvLine(content, key, value) {
  const line = new RegExp(`^${key}=[^\\r\\n]*`, "m");
  if (line.test(content)) return content.replace(line, `${key}=${value}`);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  return content + (content === "" || content.endsWith("\n") ? "" : eol) + `${key}=${value}${eol}`;
}

export function showModelStatus(env = { ...readEnv(), ...process.env }) {
  const activeProvider = (env.VIPER_MODEL_PROVIDER || "anthropic").toLowerCase();
  const modelEnv = PROVIDER_MODEL_ENVS[activeProvider] || "VIPER_MODEL";
  const activeModel = env[modelEnv] || DEFAULT_MODELS[activeProvider]?.[0] || "unknown";
  const activeEffort = env.VIPER_MODEL_EFFORT || "medium";

  console.log(`\n${paint.bold("Active AI Model Configuration:")}`);
  console.log(`  Provider:  ${paint.cyan(PROVIDER_NAMES[activeProvider] || activeProvider)} (${activeProvider})`);
  console.log(`  Model:     ${paint.green(activeModel)}`);
  console.log(`  Effort:    ${paint.yellow(activeEffort)}`);

  console.log(`\n${paint.bold("Configured Providers:")}`);
  for (const [id, label] of Object.entries(PROVIDER_NAMES)) {
    if (id === "ollama" || id === "antigravity" || id === "chatgpt") {
      console.log(`  ${paint.dim("•")} ${label.padEnd(22)} ${paint.cyan(id === "ollama" ? "[local]" : "[connect in settings]")}`);
      continue;
    }
    const keyEnv = PROVIDER_KEY_ENVS[id];
    const isConfigured = Boolean(env[keyEnv]?.trim());
    const status = isConfigured ? paint.green("✓ API key configured") : paint.dim("✗ not configured");
    console.log(`  ${paint.dim("•")} ${label.padEnd(22)} ${status}`);
  }
  console.log(`\nRun ${paint.bold("viper model list [provider]")} to see models, or ${paint.bold("viper model set <provider> <model>")} to switch.\n`);
}

export async function listModelsCli(providerArg, env = { ...readEnv(), ...process.env }) {
  const targetProvider = (providerArg || env.VIPER_MODEL_PROVIDER || "anthropic").toLowerCase();
  console.log(`\nFetching models for ${paint.bold(PROVIDER_NAMES[targetProvider] || targetProvider)}...`);
  const models = await fetchModelsForProvider(targetProvider, env);

  if (!models || models.length === 0) {
    console.log(`${paint.yellow("Warning:")} Could not fetch live models from API (offline or key not configured).`);
    console.log(`Default fallback models:`);
    for (const m of DEFAULT_MODELS[targetProvider] || []) console.log(`  - ${m}`);
    console.log("");
    return;
  }

  console.log(`\nAvailable models (${models.length}):`);
  for (const item of models) {
    const id = typeof item === "string" ? item : item.id;
    const name = typeof item === "string" ? item : (item.name && item.name !== id ? ` (${item.name})` : "");
    console.log(`  ${paint.green("•")} ${paint.bold(id)}${paint.dim(name)}`);
  }
  console.log("");
}

export function setModelCli(args, env = { ...readEnv(), ...process.env }) {
  if (args.length === 0) {
    console.error(`\n${paint.red("Error:")} Specify provider and model. Example: viper model set qwen qwen-flash\n`);
    return;
  }

  let provider;
  let model;
  let effort;

  if (args.length === 1) {
    // If only one arg given, check if it's a provider name or model name
    const arg = args[0].toLowerCase();
    if (PROVIDER_NAMES[arg]) {
      provider = arg;
      model = DEFAULT_MODELS[arg]?.[0];
    } else {
      provider = (env.VIPER_MODEL_PROVIDER || "anthropic").toLowerCase();
      model = args[0];
    }
  } else {
    provider = args[0].toLowerCase();
    model = args[1];
    effort = args[2];
  }

  if (!Object.hasOwn(PROVIDER_NAMES, provider)) throw new Error(`Unsupported provider: ${provider}`);
  if (typeof model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(model)) throw new Error("Invalid model ID");
  if (effort && !["low", "medium", "high"].includes(effort)) throw new Error("Invalid effort: choose low, medium, or high");

  if (!fs.existsSync(ENV_FILE)) {
    console.error(`\n${paint.red("Error:")} ${ENV_FILE} not found. Run viper setup first.\n`);
    return;
  }

  let content = fs.readFileSync(ENV_FILE, "utf8");
  content = setEnvLine(content, "VIPER_MODEL_PROVIDER", provider);
  const modelEnv = PROVIDER_MODEL_ENVS[provider] || "VIPER_MODEL";
  content = setEnvLine(content, modelEnv, model);
  if (effort) {
    content = setEnvLine(content, "VIPER_MODEL_EFFORT", effort);
  }

  fs.writeFileSync(ENV_FILE, content, "utf8");
  console.log(`\n${paint.green("✓ Updated model configuration in .env:")}`);
  console.log(`  Provider: ${paint.bold(provider)}`);
  console.log(`  Model:    ${paint.bold(model)}`);
  if (effort) console.log(`  Effort:   ${paint.bold(effort)}`);
  console.log(`Restart the service to apply changes: ${paint.bold("viper gateway restart")}\n`);
}

async function fetchModelsForProvider(provider, env) {
  try {
    if (provider === "anthropic") {
      const key = env.ANTHROPIC_API_KEY?.trim();
      if (!key) return null;
      const res = await fetch("https://api.anthropic.com/v1/models?limit=100", {
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const body = await res.json();
      return Array.isArray(body?.data) ? body.data.map(m => ({ id: m.id, name: m.display_name })) : null;
    }

    if (provider === "openai") {
      const key = env.OPENAI_API_KEY?.trim();
      if (!key) return null;
      const base = (env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "");
      const res = await fetch(`${base}/models`, {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const body = await res.json();
      const excluded = /^(whisper|dall-e|tts|text-embedding|babbage|davinci|canary)/i;
      return Array.isArray(body?.data)
        ? body.data.filter(m => m?.id && !excluded.test(m.id)).map(m => ({ id: m.id }))
        : null;
    }

    if (provider === "qwen") {
      const key = env.DASHSCOPE_API_KEY?.trim();
      if (!key) return null;
      const fallback = key.startsWith("sk-sp-")
        ? (env.DASHSCOPE_TOKEN_PLAN_BASE_URL?.trim() || "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1")
        : (env.DASHSCOPE_BASE_URL?.trim() || "https://dashscope-intl.aliyuncs.com/compatible-mode/v1");
      const base = fallback.replace(/\/$/, "");
      const res = await fetch(`${base}/models`, {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const body = await res.json();
      return Array.isArray(body?.data) ? body.data.map(m => ({ id: m.id })) : null;
    }

    if (provider === "gemini") {
      const key = env.GEMINI_API_KEY?.trim();
      if (!key) return null;
      const base = (env.GEMINI_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta/openai/").replace(/\/?$/, "/");
      const res = await fetch(`${base}models`, {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const body = await res.json();
        if (Array.isArray(body?.data)) {
          return body.data.filter(m => m?.id?.toLowerCase().includes("gemini")).map(m => ({ id: m.id }));
        }
      }
      return null;
    }

    if (provider === "ollama") {
      const base = (env.OLLAMA_BASE_URL?.trim() || "http://127.0.0.1:11434/v1").replace(/\/$/, "");
      const res = await fetch(`${base}/models`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return null;
      const body = await res.json();
      return Array.isArray(body?.data) ? body.data.map(m => ({ id: m.id })) : null;
    }
  } catch {
    return null;
  }
  return null;
}
