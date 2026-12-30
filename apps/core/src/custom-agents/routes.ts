import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { EngineClientFailure } from "viper-engine";
import { z } from "zod";
import { bearer, fail, issues } from "../auth/http.js";
import type { AuthStore } from "../auth/store.js";
import { BOT_TOKEN, TelegramApiError } from "../channels/telegram/api.js";
import { TelegramConnectionError } from "../channels/telegram/connections.js";
import { telegramMessage } from "../channels/telegram/routes.js";
import { agentInput } from "./definition.js";
import type { AgentChat } from "./chat.js";
import { AgentError, type AgentService } from "./service.js";

export const CUSTOM_AGENTS_BASE = "/api/pro/custom-agents";
const connectBody = z.object({ botToken: z.string().trim().regex(BOT_TOKEN, "Token bot tidak valid (format 123456:ABC...)") }).strict();
const usersBody = z.object({ userIds: z.array(z.number().int().positive()).max(100) }).strict();
const messageBody = z.object({ text: z.string().trim().min(1).max(8000), conversationId: z.string().min(1).max(128).optional() }).strict();
const answerBody = messageBody.pick({ text: true }).strict();
const memoryBody = z.object({ text: z.string().trim().min(1).max(1024) }).strict();
const fileQuery = z.object({ link: z.string().min(1).max(4096) }).strict();
const decisionBody = z.object({ decision: z.enum(["accept", "reject"]) }).strict();

interface Deps { readonly store: Pick<AuthStore, "identify">; readonly service: AgentService; readonly chat: AgentChat }
type Params = { id: string; runId: string; approvalId: string; noteId: string };
type Handler = (params: Params, body: unknown, reply: FastifyReply, query: unknown) => Promise<unknown>;
class InvalidBody extends Error {}

/** Only the administrator (owner account), and only from a signed-in browser. */
function ownerOnly(deps: Deps, handler: Handler) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = bearer(request) ?? "", account = await deps.store.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (account.role !== "owner") return fail(reply, 403, "OWNER_REQUIRED", "Hanya administrator yang bisa mengelola agen.");
    if (!token.startsWith("vps_")) return fail(reply, 403, "SESSION_REQUIRED", "Only a signed-in browser session can do this.");
    try { return await handler(request.params as Params, request.body, reply, request.query) ?? { ok: true }; }
    catch (error) { return refused(reply, error); }
  };
}

function refused(reply: FastifyReply, error: unknown) {
  if (error instanceof InvalidBody) return fail(reply, 400, "INVALID_INPUT", error.message);
  if (error instanceof AgentError) return fail(reply, error.status, error.code, error.message);
  if (error instanceof TelegramConnectionError) return fail(reply, 400, error.code, error.message);
  if (error instanceof TelegramApiError) return fail(reply, 400, "TELEGRAM_REJECTED", telegramMessage(error));
  if (error instanceof EngineClientFailure) return fail(reply, 502, "AGENT_RUN_FAILED", error.message.slice(0, 300));
  throw error;
}

function parse<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new InvalidBody(issues(parsed.error));
  return parsed.data;
}

export function registerCustomAgentRoutes(app: FastifyInstance, deps: Deps) {
  const { service, chat } = deps, one = `${CUSTOM_AGENTS_BASE}/:id`;
  app.get(CUSTOM_AGENTS_BASE, ownerOnly(deps, async () => ({ agents: await service.list(), ...await service.options() })));
  app.post(CUSTOM_AGENTS_BASE, ownerOnly(deps, (_params, body) => service.create(parse(agentInput, body))));
  app.put(one, ownerOnly(deps, ({ id }, body) => service.update(id, parse(agentInput, body))));
  app.delete(one, ownerOnly(deps, ({ id }) => service.remove(id)));
  app.put(`${one}/telegram`, ownerOnly(deps, ({ id }, body) => service.connect(id, parse(connectBody, body).botToken)));
  app.post(`${one}/telegram/pair`, ownerOnly(deps, async ({ id }) => service.pair(id)));
  app.put(`${one}/telegram/users`, ownerOnly(deps, ({ id }, body) => service.allow(id, parse(usersBody, body).userIds)));
  app.delete(`${one}/telegram`, ownerOnly(deps, ({ id }) => service.disconnect(id)));
  app.post(`${one}/messages`, ownerOnly(deps, async ({ id }, body) => {
    const { text, conversationId } = parse(messageBody, body);
    return chat.send(service.find(id), text, conversationId);
  }));
  app.get(`${one}/runs/:runId`, ownerOnly(deps, async ({ id, runId }) => chat.run(service.find(id), runId)));
  app.get(`${one}/memories`, ownerOnly(deps, async ({ id }) => ({ memories: await chat.memories(service.find(id)) })));
  app.post(`${one}/memories`, ownerOnly(deps, async ({ id }, body) => chat.remember(service.find(id), parse(memoryBody, body).text)));
  app.delete(`${one}/memories/:noteId`, ownerOnly(deps, async ({ id, noteId }) => chat.forget(service.find(id), noteId)));
  app.get(`${one}/file`, ownerOnly(deps, async ({ id }, _body, reply, query) => {
    const { name, file } = await chat.file(service.find(id), parse(fileQuery, query).link);
    void reply.headers({ "content-type": "application/octet-stream", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "x-content-type-options": "nosniff", "cache-control": "no-store" });
    return Buffer.from(await file.arrayBuffer());
  }));
  app.post(`${one}/runs/:runId/answer`, ownerOnly(deps, async ({ id, runId }, body) => chat.answer(service.find(id), runId, parse(answerBody, body).text)));
  app.post(`${one}/runs/:runId/cancel`, ownerOnly(deps, async ({ id, runId }) => chat.cancel(service.find(id), runId)));
  app.post(`${one}/runs/:runId/approvals/:approvalId`, ownerOnly(deps, async ({ id, runId, approvalId }, body) =>
    chat.decide(service.find(id), runId, approvalId, parse(decisionBody, body).decision)));
}
