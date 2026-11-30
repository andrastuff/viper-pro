import { randomUUID } from "node:crypto";
import type { TrustedScope } from "viper-engine";
import type { AuthStore } from "../../auth/store.js";
import { SecretBox } from "../../auth/crypto.js";
import { ChatGptPlanGateway } from "./gateway.js";
import { startChatGptLogin } from "./listener.js";
import { ChatGptCredentialStore } from "./token-store.js";
import { ChatGptTokens } from "./tokens.js";
import { ChatGptReplayStore } from "./replay.js";

const scopeKey = (scope: TrustedScope) => JSON.stringify([scope.actorId, scope.appId, scope.tenantId ?? null]);
type Login = Awaited<ReturnType<typeof startChatGptLogin>>;

export class ChatGptService {
  readonly tokens: ChatGptTokens;
  readonly gateway: ChatGptPlanGateway;
  private readonly store: ChatGptCredentialStore;
  private readonly attempts = new Map<string, Login>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private hostId: Promise<string> | undefined;

  constructor(private readonly settings: AuthStore, secret: string | Uint8Array,
    private readonly login: typeof startChatGptLogin = startChatGptLogin) {
    const box = new SecretBox(secret);
    this.store = new ChatGptCredentialStore(settings, box);
    this.tokens = new ChatGptTokens(this.store);
    this.gateway = new ChatGptPlanGateway(scope => this.tokens.access(scope), new ChatGptReplayStore(settings, box));
  }

  private host() {
    return this.hostId ??= this.loadHost().catch(error => { this.hostId = undefined; throw error; });
  }

  private async loadHost() {
    const saved = await this.settings.setting("cgpt.host");
    if (saved && /^urn:uuid:[0-9a-f-]{36}$/i.test(saved)) return saved;
    if (saved) throw new Error("Invalid ChatGPT host identity");
    const id = `urn:uuid:${randomUUID()}`;
    await this.settings.saveSetting("cgpt.host", id);
    return id;
  }

  async start(scope: TrustedScope, add = false, label?: string) {
    return this.serial(scope, () => this.startLocked(scope, add, label));
  }

  private async startLocked(scope: TrustedScope, add: boolean, label?: string) {
    const key = scopeKey(scope);
    if (this.attempts.get(key)?.status() === "waiting") throw new Error("ChatGPT sign-in already in progress");
    const host = await this.host();
    const index = await this.store.index(scope);
    if (add && index.entries.length >= 50) throw new Error("Too many ChatGPT connections");
    const slot = add ? randomUUID() : index.active;
    const registration = add ? null : await this.store.registration(scope, slot);
    let attempt: Login;
    attempt = await this.login(host, result => this.serial(scope, async () => {
      if (this.attempts.get(key) !== attempt) throw new Error("ChatGPT sign-in cancelled");
      if (registration && registration.subject !== result.subject) throw new Error("ChatGPT identity changed");
      await this.tokens.exclusive(scope, async () => {
        await this.store.save(scope, { ...result, expiresAt: Date.now() + result.expiresIn * 1000 }, slot);
        const current = await this.store.index(scope);
        if (!current.entries.some(entry => entry.id === slot)) {
          await this.store.setIndex(scope, { active: slot, entries: [...current.entries, { id: slot, label: label?.trim() || `Workspace ${current.entries.length + 1}` }] });
        } else if (add) await this.store.setIndex(scope, { ...current, active: slot });
      });
    }), registration?.clientId);
    this.attempts.set(key, attempt);
    return attempt.url;
  }

  async status(scope: TrustedScope) {
    const credential = await this.store.load(scope);
    const index = await this.store.index(scope);
    const connections = await Promise.all(index.entries.map(async entry => ({ ...entry,
      connected: Boolean(await this.store.load(scope, entry.id)) })));
    return { connected: Boolean(credential), ...(credential?.email ? { email: credential.email } : {}),
      activeConnection: index.active, connections,
      welcomePending: credential ? await this.store.needsWelcome(scope) : false,
      attempt: this.attempts.get(scopeKey(scope))?.status() ?? "idle" };
  }

  async select(scope: TrustedScope, id: string) {
    return this.serial(scope, () => this.tokens.exclusive(scope, async () => {
      const index = await this.store.index(scope);
      if (!index.entries.some(entry => entry.id === id)) throw new Error("Unknown ChatGPT connection");
      await this.store.setIndex(scope, { ...index, active: id });
    }));
  }

  async cancel(scope: TrustedScope) {
    return this.serial(scope, async () => {
      const key = scopeKey(scope), attempt = this.attempts.get(key);
      if (attempt?.status() !== "waiting") return false;
      this.attempts.delete(key);
      attempt.close();
      return true;
    });
  }

  async acknowledgeWelcome(scope: TrustedScope) {
    if (!await this.store.load(scope)) throw new Error("ChatGPT plan not connected");
    await this.store.acknowledgeWelcome(scope);
  }

  close() {
    for (const attempt of this.attempts.values()) attempt.close();
    this.attempts.clear();
  }

  async disconnect(scope: TrustedScope) {
    return this.serial(scope, () => this.disconnectLocked(scope));
  }

  private async disconnectLocked(scope: TrustedScope) {
    const key = scopeKey(scope);
    this.attempts.get(key)?.close(); this.attempts.delete(key);
    return this.tokens.disconnect(scope);
  }

  private async serial<T>(scope: TrustedScope, action: () => Promise<T>): Promise<T> {
    const key = scopeKey(scope), previous = this.queues.get(key) ?? Promise.resolve();
    const operation = previous.catch(() => undefined).then(action);
    this.queues.set(key, operation);
    try { return await operation; }
    finally { if (this.queues.get(key) === operation) this.queues.delete(key); }
  }

  async models(scope: TrustedScope) {
    const token = await this.tokens.access(scope);
    if (!token) return [];
    const response = await fetch("https://api.openai.com/v1/models", { headers: { authorization: `Bearer ${token}` },
      redirect: "error", signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`ChatGPT model list failed (HTTP ${response.status})`);
    const value: unknown = await response.json();
    const models = value && typeof value === "object" ? Reflect.get(value, "models") : undefined;
    if (!Array.isArray(models)) throw new Error("Invalid ChatGPT model list");
    return models.filter(item => item?.visibility === "list" && typeof item.slug === "string" && /^[\w.-]{1,128}$/.test(item.slug))
      .slice(0, 200).map(item => ({ id: item.slug as string, name: typeof item.display_name === "string" ? item.display_name : item.slug as string }));
  }
}
