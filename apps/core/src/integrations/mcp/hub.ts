import { createHash } from "node:crypto";
import { parseId, type TrustedScope, type ViperEngineOptions } from "viper-engine";
import type { AuthStore } from "../../auth/store.js";
import { ensureOsConnectionForActor, ensureOsMcpServer, type QueryableDb } from "../../runtime/provisioning.js";
import type { GoogleCredentials } from "../google/credentials.js";
import { servicesIn } from "../google/oauth.js";
import { allowsMcpTool, runsWithoutApproval, type ExternalMcpServer } from "./config.js";
import type { McpOAuth } from "./oauth.js";

type CredentialPort = ViperEngineOptions["credentials"];
type CredentialArgs = Parameters<CredentialPort["resolve"]>;
type Policy = ViperEngineOptions["policy"];
type Connection = CredentialArgs[1];

function digest(parts: readonly string[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 40);
}
function endpointRef(server: ExternalMcpServer) {
  return `hub:${server.id}:${digest([server.url, JSON.stringify(server.auth)])}`;
}
function bindingIds(scope: TrustedScope, server: ExternalMcpServer) {
  const parts = [scope.appId, scope.tenantId ?? "", endpointRef(server)];
  return { serverId: `hub-${server.id}-${digest(parts)}`, connectionId: `hub-${server.id}-${digest([...parts, scope.actorId])}` };
}

export class McpHub {
  private servers: readonly ExternalMcpServer[];
  constructor(servers: readonly ExternalMcpServer[], private readonly db: QueryableDb,
    private readonly operator: (scope: TrustedScope) => boolean, private readonly accounts: Pick<AuthStore, "byActor">,
    private readonly google: Pick<GoogleCredentials, "connection" | "accessToken">,
    /** Standard MCP OAuth logins (servers with auth.kind "oauth"). */
    private readonly oauth?: Pick<McpOAuth, "connected" | "accessToken">) {
    this.servers = servers.filter(server => server.enabled);
  }
  public reload(servers: readonly ExternalMcpServer[]) {
    this.servers = servers.filter(server => server.enabled);
  }
  public async readinessForAccount(accountId: string, server: ExternalMcpServer): Promise<boolean> {
    if (server.auth.kind === "none") return true;
    if (server.auth.kind === "oauth") return (await this.oauth?.connected(accountId, server)) ?? false;
    const connection = await this.google.connection(accountId);
    const granted = connection ? servicesIn(connection.scopes) : [];
    return connection !== null && server.auth.services.every(service => granted.includes(service));
  }
  /** Bearer token for an owner-side request to this server (tool listing), or undefined without auth. Throws when login is needed. */
  public async bearerForAccount(accountId: string, server: ExternalMcpServer): Promise<string | undefined> {
    return this.tokenFor(accountId, server);
  }
  /** The bearer a request to this server carries: none, the Google token for its services, or its own MCP OAuth token. */
  private async tokenFor(accountId: string, server: ExternalMcpServer, rejected?: string): Promise<string | undefined> {
    if (server.auth.kind === "none") return undefined;
    if (server.auth.kind === "google") return this.google.accessToken(accountId, server.auth.services, rejected);
    if (!this.oauth) throw new Error("MCP OAuth is not configured");
    return this.oauth.accessToken(accountId, server, rejected);
  }
  private visible(scope: TrustedScope, server: ExternalMcpServer) {
    return server.roles.includes(this.operator(scope) ? "owner" : "user");
  }
  private forConnection(scope: TrustedScope, connection: Connection) {
    return this.servers.find(server => {
      const ids = bindingIds(scope, server);
      return this.visible(scope, server) && ids.serverId === connection.serverId && ids.connectionId === connection.id;
    });
  }
  private async account(scope: TrustedScope) {
    if (scope.tenantId) return null;
    const account = await this.accounts.byActor(scope.actorId);
    return account?.onboarded ? account.id : null;
  }
  private async readyServers(scope: TrustedScope) {
    const visible = this.servers.filter(server => this.visible(scope, server));
    const account = visible.some(server => server.auth.kind !== "none") ? await this.account(scope) : null;
    // The Google connection is read once per call, however many Google servers there are.
    const google = account && visible.some(server => server.auth.kind === "google") ? await this.google.connection(account) : null;
    const granted = google ? servicesIn(google.scopes) : [];
    return Promise.all(visible.map(async server => {
      if (server.auth.kind === "none") return { server, authorizationReady: true };
      if (server.auth.kind === "google") return { server, authorizationReady: google !== null && server.auth.services.every(service => granted.includes(service)) };
      return { server, authorizationReady: account !== null && ((await this.oauth?.connected(account, server)) ?? false) };
    }));
  }
  async status(scope: TrustedScope) {
    return (await this.readyServers(scope)).map(({ server, authorizationReady }) => ({
      id: server.id, authorizationReady,
    }));
  }
  async connections(scope: TrustedScope) {
    const active = await this.readyServers(scope);
    const connections = await Promise.all(active.filter(item => item.authorizationReady).map(async ({ server }) => {
      if (!this.servers.includes(server)) return undefined;
      const ids = bindingIds(scope, server);
      await ensureOsMcpServer(this.db, scope.appId, endpointRef(server), scope.tenantId, ids.serverId);
      await ensureOsConnectionForActor(this.db, scope.actorId, scope.appId, scope.tenantId, ids);
      if (!this.servers.includes(server)) return undefined;
      return { id: parseId("mcp_connection", ids.connectionId), namespace: `ext${server.id}`,
        allowTool: (name: string) => allowsMcpTool(server, name), optionalTimeoutMs: 2000, untrustedOutput: true };
    }));
    return connections.filter(connection => connection !== undefined);
  }
  endpoint(reference: string) {
    return this.servers.find(server => endpointRef(server) === reference)?.url;
  }
  async credential(scope: TrustedScope, connection: Connection, rejected?: string): ReturnType<CredentialPort["resolve"]> {
    const server = this.forConnection(scope, connection);
    if (!server) return { ok: false, code: "revoked" };
    if (server.auth.kind === "none") return { ok: true, credential: { kind: "none" } };
    const id = await this.account(scope);
    if (!id) return { ok: false, code: "authentication_required" };
    try {
      const token = await this.tokenFor(id, server, rejected);
      return token ? { ok: true, credential: { kind: "bearer", token } } : { ok: false, code: "authentication_required" };
    } catch { return { ok: false, code: "authentication_required" }; }
  }
  decide(tool: Parameters<Policy["decide"]>[0]): ReturnType<Policy["decide"]> {
    const server = this.forConnection(tool.context.scope, tool.context.connection);
    const name = tool.definition.ref.name;
    if (!server || !allowsMcpTool(server, name)) return "reject";
    return runsWithoutApproval(server, name, tool.definition.annotations) ? "execute" : "requires_approval";
  }
}
