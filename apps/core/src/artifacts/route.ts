import fs from "node:fs";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { AuthenticatedIdentity, TrustedScope } from "viper-engine";
import { byteRange } from "../server/media-files.js";
import { INLINE_TYPES, resolveArtifact, type ArtifactFile, type ArtifactSigner } from "./links.js";

export interface ArtifactRouteDeps {
  readonly signer: ArtifactSigner;
  readonly authenticate: (token: string) => Promise<AuthenticatedIdentity | undefined>;
  /** Must throw when the caller is not owner/member of the workspace. */
  readonly rootFor: (scope: TrustedScope, workspaceId: string) => Promise<string>;
  readonly log?: (event: Record<string, unknown>) => void;
}

type AuthResult =
  | { readonly ok: false; readonly status: number; readonly error: string }
  | { readonly ok: true; readonly claim: { w: string; p: string }; readonly identity: AuthenticatedIdentity };

function buildHeaders(file: ArtifactFile, inline: boolean, range: ReturnType<typeof byteRange>) {
  const safeName = file.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return {
    "Content-Type": file.mime,
    "Content-Length": String(range ? range.end - range.start + 1 : file.bytes),
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
    "Accept-Ranges": "bytes",
    ...(range ? { "Content-Range": `bytes ${range.start}-${range.end}/${file.bytes}` } : {}),
  };
}

function sendArtifactFile(reply: FastifyReply, file: ArtifactFile, inline: boolean, range: ReturnType<typeof byteRange>, isHead: boolean) {
  reply.code(range ? 206 : 200).headers(buildHeaders(file, inline, range));
  if (isHead || file.bytes === 0) return reply.send();
  return reply.send(fs.createReadStream(file.absolute, range ?? {}));
}

async function verifyClaimAndIdentity(
  params: { workspace: string; token: string; "*": string },
  authHeader: string | undefined,
  deps: ArtifactRouteDeps,
): Promise<AuthResult> {
  const claim = { w: params.workspace, p: `output/${params["*"] ?? ""}` };
  const expiresAt = /^[A-Za-z0-9_.-]{1,64}$/.test(claim.w) ? deps.signer.verify(claim, params.token) : undefined;
  if (expiresAt === undefined) return { ok: false, error: "not_found", status: 404 };
  const bearer = /^Bearer\s+(.+)$/i.exec(authHeader ?? "")?.[1];
  const identity = bearer ? await deps.authenticate(bearer).catch(() => undefined) : undefined;
  if (!identity) return { ok: false, error: "login_required", status: 401 };
  if (expiresAt < deps.signer.now()) return { ok: false, error: "link_expired", status: 410 };
  return { ok: true, claim, identity };
}

/** GET|HEAD /files/:workspace/:token/<path under output/> - login required (Bearer, normally added by the UI proxy),
 *  workspace membership rechecked per request, signature binds workspace + path + expiry. */
export function registerArtifactRoute(app: FastifyInstance, deps: ArtifactRouteDeps) {
  app.route({ method: ["GET", "HEAD"], url: "/files/:workspace/:token/*", handler: async (request, reply) => {
    const params = request.params as { workspace: string; token: string; "*": string };
    const auth = await verifyClaimAndIdentity(params, request.headers.authorization, deps);
    if (!auth.ok) {
      if (auth.status === 401) reply.header("WWW-Authenticate", "Bearer");
      return reply.code(auth.status).header("Cache-Control", "no-store").send({ error: auth.error });
    }
    const { claim, identity } = auth;
    const scope = { actorId: identity.actorId, appId: identity.appId, ...(identity.tenantId ? { tenantId: identity.tenantId } : {}) } as TrustedScope;
    let file;
    try { file = await resolveArtifact(await deps.rootFor(scope, claim.w), claim.p); }
    catch { return reply.code(404).header("Cache-Control", "no-store").send({ error: "not_found" }); }
    const inline = (request.query as { inline?: string } | undefined)?.inline === "1" && INLINE_TYPES.has(file.ext);
    const range = byteRange(request.headers.range, file.bytes);
    if (range === null) return reply.code(416).header("Content-Range", `bytes */${file.bytes}`).send();
    deps.log?.({ event: "viper_pro_artifact_download", actor: identity.actorId, workspace: claim.w, file: file.relPath, bytes: file.bytes, range: Boolean(range) });
    return sendArtifactFile(reply, file, inline, range, request.method === "HEAD");
  } });
}
