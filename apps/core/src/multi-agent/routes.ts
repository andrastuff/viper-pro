import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { scopeFromAuthenticatedIdentity, type AuthenticatedIdentity, type TrustedScope } from "viper-engine";
import { z } from "zod";
import { AgentInboxError, type AgentModel, type PersistentAgentStore } from "./store.js";

const root = "/api/v1/agents/persistent";
const params = z.object({ id: z.uuid() });
const profile = z.object({ name: z.string().trim().min(2).max(80), instructions: z.string().trim().min(10).max(2000) }).strict();
const task = z.object({ requestId: z.uuid(), prompt: z.string().trim().min(1).max(6000),
  dueAt: z.iso.datetime({ offset: true }).optional(), sourceId: z.uuid().optional() }).strict();
const edit = profile.extend({ revision: z.number().int().positive() });

interface Dependencies {
  readonly store: PersistentAgentStore;
  readonly identify: (request: FastifyRequest) => Promise<AuthenticatedIdentity | undefined>;
  readonly model: (scope: TrustedScope) => Promise<AgentModel | undefined>;
  readonly queued: () => void;
}
type Handler = (scope: TrustedScope, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

function handle(deps: Dependencies, handler: Handler) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "private, no-store");
    const identity = await deps.identify(request);
    if (!identity) return reply.code(401).send({ error: { message: "Sign in to manage agents." } });
    try { return await handler(scopeFromAuthenticatedIdentity(identity), request, reply); }
    catch (error) {
      if (error instanceof z.ZodError) return reply.code(400).send({ error: { message: "Invalid agent or task fields." } });
      if (error instanceof AgentInboxError) return reply.code(error.status).send({ error: { message: error.message } });
      throw error;
    }
  };
}

export function registerPersistentAgentRoutes(app: FastifyInstance, deps: Dependencies) {
  const { store } = deps;
  app.get(root, handle(deps, async scope => ({ agents: await store.list(scope) })));
  app.post(root, handle(deps, async (scope, request, reply) =>
    reply.code(201).send(await store.create(scope, profile.parse(request.body)))));
  app.put(`${root}/:id`, handle(deps, (scope, request) =>
    store.edit(scope, params.parse(request.params).id, edit.parse(request.body))));
  app.get(`${root}/:id/tasks`, handle(deps, async (scope, request) =>
    ({ tasks: await store.tasks(scope, params.parse(request.params).id) })));
  app.post(`${root}/:id/tasks`, handle(deps, async (scope, request, reply) => {
    const agentId = params.parse(request.params).id, input = task.parse(request.body);
    const model = await deps.model(scope);
    const queued = await store.submit(scope, agentId, input, model);
    deps.queued();
    return reply.code(202).send(queued);
  }));
  app.get(`${root}/tasks/:id`, handle(deps, (scope, request) => store.result(scope, params.parse(request.params).id)));
  app.post(`${root}/tasks/:id/cancel`, handle(deps, async (scope, request, reply) => {
    await store.cancel(scope, params.parse(request.params).id);
    return reply.code(204).send();
  }));
}
