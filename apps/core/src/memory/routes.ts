import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { scopeFromAuthenticatedIdentity, type EngineHttpOptions } from "viper-engine";
import { z } from "zod";
import { bearer, fail } from "../auth/http.js";
import type { WorkspaceStore } from "../workspace/store.js";
import { ProjectMemoryStore } from "./store.js";

const path = "/api/pro/project-memory";
const filter = z.object({ query: z.string().max(200).default("") }).strict();
const params = z.object({ id: z.uuid() });
const revision = z.number().int().positive();
const edit = z.object({ revision, body: z.string().trim().min(1).max(2000), expiresAt: z.iso.datetime().nullable() }).strict();
interface Deps { store: WorkspaceStore; authenticate: EngineHttpOptions["authenticate"] }

async function context(deps: Deps, request: FastifyRequest, reply: FastifyReply, write = false) {
  reply.header("Cache-Control", "private, no-store");
  const token = bearer(request);
  const identity = token ? await deps.authenticate(token) : undefined;
  if (!identity) { fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again."); return; }
  if (write && !token?.startsWith("vps_")) { fail(reply, 403, "SESSION_REQUIRED", "Edit from a signed-in browser session."); return; }
  const scope = scopeFromAuthenticatedIdentity(identity);
  const workspace = await deps.store.personal(scope);
  return { store: new ProjectMemoryStore(deps.store.pool, workspace.id), scope };
}

export function registerProjectMemoryRoutes(app: FastifyInstance, deps: Deps) {
  app.get(path, async (request, reply) => {
    const ctx = await context(deps, request, reply); if (!ctx) return;
    const query = filter.safeParse(request.query);
    if (!query.success) return fail(reply, 400, "INVALID_INPUT", "Invalid search.");
    return ctx.store.search(query.data.query);
  });
  app.get(`${path}/:id`, async (request, reply) => {
    const ctx = await context(deps, request, reply); if (!ctx) return;
    const id = params.safeParse(request.params);
    if (!id.success) return fail(reply, 400, "INVALID_INPUT", "Invalid note.");
    return ctx.store.read(id.data.id).catch(error => {
      if (error instanceof Error && error.message === "Project memory not found in this workspace") return fail(reply, 404, "NOT_FOUND", "Note unavailable.");
      throw error;
    });
  });
  app.put(`${path}/:id`, (request, reply) => update(deps, request, reply));
  app.delete(`${path}/:id`, async (request, reply) => {
    const ctx = await context(deps, request, reply, true); if (!ctx) return;
    const id = params.safeParse(request.params), version = z.object({ revision: z.coerce.number().int().positive() }).safeParse(request.query);
    if (!id.success || !version.success) return fail(reply, 400, "INVALID_INPUT", "Invalid note revision.");
    if (!await ctx.store.removeRevision(id.data.id, version.data.revision)) return conflict(reply);
    return reply.code(204).send();
  });
}

const conflict = (reply: FastifyReply) => fail(reply, 409, "REVISION_CONFLICT", "The note changed or is unavailable. Reload it.");
async function update(deps: Deps, request: FastifyRequest, reply: FastifyReply) {
  const ctx = await context(deps, request, reply, true); if (!ctx) return;
  const id = params.safeParse(request.params), input = edit.safeParse(request.body);
  if (!id.success || !input.success) return fail(reply, 400, "INVALID_INPUT", "Invalid note or expiry.");
  const { body, expiresAt, revision } = input.data;
  try {
    return await ctx.store.edit(ctx.scope, id.data.id, revision, body, expiresAt) ?? conflict(reply);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Project memory ")) return fail(reply, 400, "INVALID_INPUT", error.message);
    throw error;
  }
}
