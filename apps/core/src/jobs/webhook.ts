import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";

export interface WebhookTriggerDeps {
  /** Resolves the HMAC secret for a given job/schedule id, or undefined if not found/disabled. */
  readonly getSecret: (jobId: string) => Promise<string | undefined> | string | undefined;
  /** Enqueues or executes the job when signature verification succeeds. */
  readonly triggerJob: (jobId: string, payload: unknown) => Promise<{ readonly ok: boolean; readonly runId?: string; readonly error?: string }>;
}

/**
 * Verifies an HMAC-SHA256 webhook signature in constant time.
 * Accepts either `"sha256=<hex>"` (GitHub/standard) or raw `"<hex>"`.
 */
export function verifyWebhookSignature(rawBody: string | Buffer, header: string | undefined, secret: string): boolean {
  if (!header || !secret) return false;
  const normalized = header.startsWith("sha256=") ? header.slice(7).trim() : header.trim();
  if (!/^[a-f0-9]{64}$/i.test(normalized)) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(normalized.toLowerCase(), "utf8");
  const b = Buffer.from(expected.toLowerCase(), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Registers `POST /api/webhooks/jobs/:id` with HMAC-SHA256 verification so external services
 * (GitHub PR/Issue webhooks, CI/CD, monitoring alerts) can trigger Viper jobs securely.
 */
export function registerWebhookRoutes(app: FastifyInstance, deps: WebhookTriggerDeps): void {
  app.post<{ Params: { id: string } }>("/api/webhooks/jobs/:id", async (request, reply) => {
    const jobId = request.params.id?.trim();
    if (!jobId || !/^[a-zA-Z0-9_-]{1,80}$/.test(jobId)) {
      return reply.code(400).send({ ok: false, error: "invalid_job_id" });
    }
    const secret = await deps.getSecret(jobId);
    if (!secret) {
      return reply.code(404).send({ ok: false, error: "webhook_not_configured" });
    }
    const rawBody = typeof request.body === "string" ? request.body : JSON.stringify(request.body ?? {});
    const sig = (request.headers["x-hub-signature-256"] ?? request.headers["x-viper-signature"]) as string | undefined;
    if (!verifyWebhookSignature(rawBody, sig, secret)) {
      return reply.code(401).send({ ok: false, error: "invalid_signature" });
    }
    const result = await deps.triggerJob(jobId, request.body);
    return reply.code(result.ok ? 202 : 500).send(result);
  });
}
