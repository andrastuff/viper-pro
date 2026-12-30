import type { SecretBox } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";
import type { EmailAttachment } from "./mime.js";
import { sendSmtpEmail, validateEmailAddress, type SmtpConfig, type SmtpDeps } from "./smtp.js";

export interface SavedEmailSettings extends SmtpConfig {
  readonly defaultRecipient?: string | undefined;
  readonly updatedAt: string;
}

export interface EmailStatusView {
  readonly connected: boolean;
  readonly source: "saved" | "env" | "none";
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly user: string;
  readonly from: string;
  readonly defaultRecipient: string;
  readonly hasPassword: boolean;
}

export interface SaveEmailInput {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly user: string;
  readonly pass?: string | undefined;
  readonly from: string;
  readonly defaultRecipient?: string | undefined;
}

type Store = Pick<AuthStore, "setting" | "saveSetting" | "owner">;
const keyFor = (accountId: string) => `email.smtp.${accountId}`;

const trimmed = (v: string | undefined) => (v ?? "").trim();

function parseEnvPort(raw: string | undefined): number {
  const parsed = Number(trimmed(raw) || "587");
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 587;
}

function fromEnv(env: NodeJS.ProcessEnv): SavedEmailSettings | null {
  const host = trimmed(env.VIPER_SMTP_HOST);
  if (!host) return null;
  const user = trimmed(env.VIPER_SMTP_USER);
  const from = trimmed(env.VIPER_SMTP_FROM) || user;
  if (!from) return null;
  const port = parseEnvPort(env.VIPER_SMTP_PORT);
  const secure = trimmed(env.VIPER_SMTP_SECURE).toLowerCase() === "true" || port === 465;
  const defaultRecipient = trimmed(env.VIPER_SMTP_TO);
  return {
    host, port, secure, user, pass: env.VIPER_SMTP_PASS ?? "", from,
    ...(defaultRecipient ? { defaultRecipient } : {}),
    updatedAt: "env",
  };
}

export class EmailStore {
  constructor(
    private readonly store: Store,
    private readonly box: SecretBox,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly smtpDeps?: SmtpDeps,
  ) {}

  async readSaved(accountId: string): Promise<SavedEmailSettings | null> {
    const sealed = await this.store.setting(keyFor(accountId));
    if (!sealed) return null;
    try { return JSON.parse(this.box.open(sealed)) as SavedEmailSettings; } catch { return null; }
  }

  async resolveConfig(accountId: string): Promise<{ source: "saved" | "env"; config: SavedEmailSettings } | null> {
    const saved = await this.readSaved(accountId);
    if (saved) return { source: "saved", config: saved };
    const envCfg = fromEnv(this.env);
    return envCfg ? { source: "env", config: envCfg } : null;
  }

  async status(accountId: string): Promise<EmailStatusView> {
    const resolved = await this.resolveConfig(accountId);
    if (!resolved) {
      return { connected: false, source: "none", host: "", port: 587, secure: false, user: "", from: "", defaultRecipient: "", hasPassword: false };
    }
    const { source, config } = resolved;
    return {
      connected: true,
      source,
      host: config.host,
      port: config.port,
      secure: config.secure,
      user: config.user,
      from: config.from,
      defaultRecipient: config.defaultRecipient ?? "",
      hasPassword: Boolean(config.pass),
    };
  }

  async save(accountId: string, input: SaveEmailInput): Promise<EmailStatusView> {
    const prev = await this.readSaved(accountId);
    const pass = input.pass?.trim() ? input.pass : (prev?.pass ?? "");
    if (!pass) throw new Error("Password / App Password SMTP wajib diisi saat menghubungkan.");
    validateEmailAddress(input.from);
    if (input.defaultRecipient?.trim()) validateEmailAddress(input.defaultRecipient);
    const record: SavedEmailSettings = {
      host: input.host.trim(),
      port: input.port,
      secure: input.secure,
      user: input.user.trim(),
      pass,
      from: input.from.trim(),
      ...(input.defaultRecipient?.trim() ? { defaultRecipient: input.defaultRecipient.trim() } : {}),
      updatedAt: new Date().toISOString(),
    };
    await this.store.saveSetting(keyFor(accountId), this.box.seal(JSON.stringify(record)));
    return this.status(accountId);
  }

  async disconnect(accountId: string): Promise<EmailStatusView> {
    await this.store.saveSetting(keyFor(accountId), "");
    return this.status(accountId);
  }

  async send(accountId: string, msg: { to?: string | undefined; subject: string; body: string; replyTo?: string | undefined;
    attachments?: readonly EmailAttachment[] | undefined }) {
    const resolved = await this.resolveConfig(accountId);
    if (!resolved) throw new Error("Konfigurasi Email SMTP belum diatur (buka Pengaturan → Plugin → Email SMTP).");
    const to = msg.to?.trim() || resolved.config.defaultRecipient;
    if (!to) throw new Error("Alamat email tujuan (to) belum diisi dan penerima default belum diatur.");
    return sendSmtpEmail(resolved.config, { to, subject: msg.subject, body: msg.body, replyTo: msg.replyTo, attachments: msg.attachments }, this.smtpDeps);
  }
}
