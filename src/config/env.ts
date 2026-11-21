export interface DatabaseConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password?: string | undefined;
  readonly ssl?: boolean | undefined;
  readonly poolMax?: number | undefined;
}

export interface ModelConfig {
  readonly provider: "anthropic" | "openai";
  readonly apiKey?: string | undefined;
  readonly model: string;
  readonly effort?: ("low" | "medium" | "high") | undefined;
  readonly baseUrl?: string | undefined;
}

export interface AppConfig {
  readonly appId: string;
  readonly listen: {
    readonly host: string;
    readonly port: number;
  };
  readonly database: DatabaseConfig;
  readonly model: ModelConfig;
  readonly cursorSecret: Uint8Array;
  readonly safeMode: boolean;
}

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) throw new Error("VIPER_CURSOR_SECRET must have an even length");
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) throw new Error("VIPER_CURSOR_SECRET contains invalid hex");
    bytes[i] = byte;
  }
  return bytes;
}

export function parseAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const host = env.VIPER_PRO_LISTEN_HOST ?? "0.0.0.0";
  const port = Number.parseInt(env.VIPER_PRO_PORT ?? "4400", 10);
  if (Number.isNaN(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid VIPER_PRO_PORT: ${env.VIPER_PRO_PORT}`);
  }

  const dbHost = env.VIPER_DB_HOST ?? "localhost";
  const dbPort = Number.parseInt(env.VIPER_DB_PORT ?? "5434", 10);
  const dbName = env.VIPER_DB_NAME ?? "viper_pro";
  const dbUser = env.VIPER_DB_USER ?? "viper_pro";
  const dbPassword = env.VIPER_DB_PASSWORD ?? "viper_pro_secret";
  const dbSsl = env.VIPER_DB_SSL === "true";
  const dbPoolMax = Number.parseInt(env.VIPER_DB_POOL_MAX ?? "10", 10);

  const provider = (env.VIPER_MODEL_PROVIDER ?? "anthropic").toLowerCase() === "openai" ? "openai" : "anthropic";
  const apiKey = provider === "openai" ? env.OPENAI_API_KEY : env.ANTHROPIC_API_KEY;
  const model = env.VIPER_MODEL ?? (provider === "openai" ? "gpt-4o" : "claude-3-7-sonnet-20250219");
  const effort = (env.VIPER_MODEL_EFFORT as "low" | "medium" | "high") ?? "high";
  const baseUrl = env.OPENAI_BASE_URL;

  const rawSecret = env.VIPER_CURSOR_SECRET ?? "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const cursorSecret = hexToBytes(rawSecret);

  const safeMode = env.VIPER_SAFE_MODE !== "false";

  return {
    appId: "viper-pro",
    listen: { host, port },
    database: {
      host: dbHost,
      port: dbPort,
      database: dbName,
      user: dbUser,
      password: dbPassword,
      ssl: dbSsl,
      poolMax: dbPoolMax,
    },
    model: {
      provider,
      apiKey,
      model,
      effort,
      baseUrl,
    },
    cursorSecret,
    safeMode,
  };
}
