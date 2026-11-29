import type { FastifyReply, FastifyRequest } from "fastify";
import { bearer, fail } from "../../auth/http.js";
import type { Account, AuthStore } from "../../auth/store.js";
import type { SecretBox } from "../../auth/crypto.js";
import type { GitHubCredentials } from "./credentials.js";
import { GitHubClient } from "./client.js";
import type { GitHubOAuth } from "./oauth.js";

export interface GitHubRouteDeps {
  readonly store: Pick<AuthStore, "identify" | "setting" | "saveSetting">;
  readonly box: SecretBox;
  readonly github?: GitHubCredentials;
  readonly oauth?: GitHubOAuth;
}

type Handler<P = unknown> = (
  account: Account,
  request: FastifyRequest<{ Params: P }>,
  reply: FastifyReply,
) => Promise<unknown>;

export function withAuth<P = unknown>(deps: GitHubRouteDeps, handler: Handler<P>, sessionOnly = true) {
  return async (request: FastifyRequest<{ Params: P }>, reply: FastifyReply) => {
    const token = bearer(request) ?? "";
    const account = await deps.store.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (sessionOnly && !token.startsWith("vps_")) return fail(reply, 403, "SESSION_REQUIRED", "Only a signed-in browser session can do this.");
    try {
      return await handler(account, request, reply);
    } catch (error) {
      const message = (error as Error).message || "Unknown error";
      return fail(reply, 400, "GITHUB_ERROR", message);
    }
  };
}

/** A client for the connected GitHub account (stored token, else GITHUB_TOKEN / GH_TOKEN); fails with a clear message when none is. */
export function activeClientOf(github: GitHubCredentials): () => Promise<GitHubClient> {
  return async () => {
    const token = await github.getToken();
    if (!token) throw new Error("GitHub belum terhubung. Silakan hubungkan token akun GitHub terlebih dahulu.");
    return new GitHubClient(token);
  };
}
