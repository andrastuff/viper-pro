import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { scopeFromAuthenticatedIdentity, type AuthenticatedIdentity, type TrustedScope } from "viper-engine";
import { z } from "zod";
import { AgentInboxError } from "./store.js";
import type { ScheduleStore } from "./schedules.js";

const root = "/api/v1/agents/persistent";
const agentParam = z.object({ id: z.uuid() });
const schedParam = z.object({ scheduleId: z.uuid() });

const createBody = z.object({
  name: z.string().trim().min(2).max(80),
  prompt: z.string().trim().min(1).max(6000),
  intervalMinutes: z.number().int().min(5).max(43_200),
  notifyChannel: z.enum(["none", "telegram", "email", "both"]).optional(),
  notifyTarget: z.string().trim().max(200).optional(),
  startAt: z.iso.datetime({ offset: true }).optional(),
}).strict();

const toggleBody = z.object({
  enabled: z.boolean(),
}).strict();

interface Deps {
  readonly schedules: ScheduleStore;
  readonly identify: (request: FastifyRequest) => Promise<AuthenticatedIdentity | undefined>;
}

function handle(deps: Deps, fn: (scope: TrustedScope, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "private, no-store");
    const identity = await deps.identify(request);
    if (!identity) return reply.code(401).send({ error: { message: "Sign in to manage schedules." } });
    try { return await fn(scopeFromAuthenticatedIdentity(identity), request, reply); }
    catch (error) {
      if (error instanceof z.ZodError) return reply.code(400).send({ error: { message: "Invalid schedule fields." } });
      if (error instanceof AgentInboxError) return reply.code(error.status).send({ error: { message: error.message } });
      throw error;
    }
  };
}

export function registerPersistentScheduleRoutes(app: FastifyInstance, deps: Deps) {
  app.get(`${root}/:id/schedules`, handle(deps, async (scope, request) =>
    ({ schedules: await deps.schedules.list(scope, agentParam.parse(request.params).id) })));

  app.post(`${root}/:id/schedules`, handle(deps, async (scope, request, reply) =>
    reply.code(201).send(await deps.schedules.create(scope, agentParam.parse(request.params).id, createBody.parse(request.body)))));

  app.patch(`${root}/schedules/:scheduleId`, handle(deps, async (scope, request) =>
    deps.schedules.toggle(scope, schedParam.parse(request.params).scheduleId, toggleBody.parse(request.body).enabled)));

  app.delete(`${root}/schedules/:scheduleId`, handle(deps, async (scope, request, reply) => {
    await deps.schedules.remove(scope, schedParam.parse(request.params).scheduleId);
    return reply.code(204).send();
  }));
}
