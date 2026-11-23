import { z } from "zod";
import path from "node:path";
import fs from "node:fs/promises";
import { define } from "./definition.js";
import { sessionRegistry, type BrowserSession } from "../../../browser/session/manager.js";
import { captureSnapshot, type SnapshotElement, type PageSnapshot } from "../../../browser/session/snapshot.js";
import { executeStep, type BrowserActionStep } from "../../../browser/session/actions.js";
import { describeScreenshot } from "../../../browser/vision/describe.js";
import { registerRedactedSecret, maskPassword } from "../../../browser/secrets/redact.js";
import { storeSecret, getSecretValue } from "../../../browser/secrets/vault.js";
import type { Page } from "playwright-core";
import { appPath, appRoot } from "../../../config/app-root.js";
import { previewPath } from "../../../server/image-result.js";
import { settlePage } from "../../../browser/screenshot.js";

const actionStepSchema = z.object({
  type: z.enum(["goto", "click", "fill", "type", "select", "check", "press", "hover", "scroll", "wait", "back", "forward", "reload"]),
  ref: z.string().optional(),
  selector: z.string().optional(),
  value: z.string().optional(),
  secretRef: z.string().optional(),
  key: z.string().optional(),
  dy: z.number().optional(),
  url: z.string().optional(),
  timeoutMs: z.number().int().optional(),
  confirmed: z.boolean().optional(),
});

function resolveLoginRefs(
  elements: readonly SnapshotElement[],
  overrides: { usernameRef?: string | undefined; passwordRef?: string | undefined; submitRef?: string | undefined },
) {
  const uRef = overrides.usernameRef || elements.find((e) => /user|email|login|username|nama/i.test(e.name || e.selector))?.ref;
  const pRef = overrides.passwordRef || elements.find((e) => /pass|password|sandi|pin/i.test(e.name || e.selector))?.ref;
  const sRef = overrides.submitRef || elements.find((e) => e.role === "button" && /log|masuk|sign|submit/i.test(e.name || e.selector))?.ref;
  return { uRef, pRef, sRef };
}

async function performLoginSteps(
  page: Page,
  snapshot: PageSnapshot,
  refs: { uRef?: string | undefined; pRef?: string | undefined; sRef?: string | undefined },
  creds: { username?: string | undefined; password?: string | undefined },
) {
  if (refs.uRef && creds.username) await executeStep(page, { type: "fill", ref: refs.uRef, value: creds.username }, snapshot);
  if (refs.pRef && creds.password) await executeStep(page, { type: "fill", ref: refs.pRef, value: creds.password }, snapshot);
  if (refs.sRef) {
    await executeStep(page, { type: "click", ref: refs.sRef }, snapshot);
    await page.waitForLoadState("domcontentloaded").catch(() => undefined);
  }
}

function resolveLoginCredentials(
  args: { password?: string | undefined; secretRef?: string | undefined },
  pageUrl: string,
): string | undefined {
  if (args.secretRef) {
    const fromVault = getSecretValue(args.secretRef, pageUrl);
    if (fromVault) return fromVault;
  }
  if (args.password) {
    registerRedactedSecret(args.password);
    storeSecret(`login-${Date.now()}`, args.password, [pageUrl]);
    return args.password;
  }
  return undefined;
}

async function obtainLoginSession(sessionId?: string | undefined, url?: string | undefined): Promise<BrowserSession> {
  if (sessionId) return sessionRegistry.getSession(sessionId);
  if (!url) throw new Error("Either sessionId or url is required for browser_login");
  const opened = await sessionRegistry.openSession(url);
  return sessionRegistry.getSession(opened.sessionId);
}

export const browserSessionTools = [
  define(
    "browser_session_open",
    "Open a persistent interactive browser session with SSRF protection, returning a numbered element snapshot (e1, e2...).",
    {
      url: z.string().url().max(2048),
      viewportWidth: z.number().int().min(320).max(3840).optional(),
      viewportHeight: z.number().int().min(240).max(2160).optional(),
    },
    false,
    async (args) => {
      const opts = args.viewportWidth && args.viewportHeight ? { viewport: { width: args.viewportWidth, height: args.viewportHeight } } : {};
      return sessionRegistry.openSession(args.url, opts);
    },
  ),

  define(
    "browser_snapshot",
    "Inspect the current interactive page state, numbered interactive elements (role, name, ref, value), and text excerpt.",
    {
      sessionId: z.string().min(1),
    },
    true,
    async (args) => {
      const session = sessionRegistry.getSession(args.sessionId);
      const snapshot = await captureSnapshot(session.page, session.errors, session.failedRequests);
      session.snapshot = snapshot;
      return { sessionId: session.id, snapshot };
    },
  ),

  define(
    "browser_action",
    "Execute sequential browser actions (click, fill, type, select, scroll, wait, press) using numbered snapshot refs (e1, e2...).",
    {
      sessionId: z.string().min(1),
      actions: z.array(actionStepSchema).min(1).max(20),
    },
    false,
    async (args) => {
      const session = sessionRegistry.getSession(args.sessionId);
      const results = [];
      for (let i = 0; i < args.actions.length; i++) {
        const step = args.actions[i] as BrowserActionStep;
        try {
          await executeStep(session.page, step, session.snapshot);
          results.push({ step: i + 1, type: step.type, status: "success" });
        } catch (err) {
          results.push({ step: i + 1, type: step.type, status: "error", error: err instanceof Error ? err.message : String(err) });
          break;
        }
      }
      const snapshot = await captureSnapshot(session.page, session.errors, session.failedRequests);
      session.snapshot = snapshot;
      return { sessionId: session.id, results, snapshot };
    },
  ),

  define(
    "browser_session_screenshot",
    "Capture a screenshot of the interactive session, analyze it with multimodal vision, and return description and image path.",
    {
      sessionId: z.string().min(1),
      name: z.string().max(100).optional(),
      fullPage: z.boolean().optional(),
    },
    true,
    async (args) => {
      const session = sessionRegistry.getSession(args.sessionId);
      const dir = appPath("output", "browser");
      await fs.mkdir(dir, { recursive: true });
      const filename = `${args.name || "session-shot"}-${Date.now()}.png`;
      const filePath = path.join(dir, filename);
      await settlePage(session.page);
      await session.page.screenshot({ path: filePath, fullPage: args.fullPage ?? false });
      await session.page.screenshot({ path: previewPath(filePath), type: "jpeg", quality: 55, scale: "css" }); // for the model
      const snapshot = session.snapshot || (await captureSnapshot(session.page, session.errors, session.failedRequests));
      const vision = await describeScreenshot(filePath, snapshot);
      const relPath = path.relative(appRoot(), filePath).replace(/\\/g, "/");
      return { sessionId: session.id, path: relPath, vision, snapshot };
    },
  ),

  define(
    "browser_login",
    "Log in to a web application in your own browser session, with the username and password the user sent in the chat (or a secretRef). Never repeat the password in your messages. If the page then asks for an OTP/2FA code or a CAPTCHA, call browser_login_handover again and wait for the user.",
    {
      sessionId: z.string().optional(),
      url: z.string().url().optional(),
      username: z.string().optional(),
      password: z.string().optional(),
      secretRef: z.string().optional(),
      usernameRef: z.string().optional(),
      passwordRef: z.string().optional(),
      submitRef: z.string().optional(),
    },
    false,
    async (args) => {
      const session = await obtainLoginSession(args.sessionId, args.url);
      const effectivePassword = resolveLoginCredentials(args, session.page.url());
      const snapshot = session.snapshot || (await captureSnapshot(session.page));
      const refs = resolveLoginRefs(snapshot.elements, args);
      await performLoginSteps(session.page, snapshot, refs, { username: args.username, password: effectivePassword });
      const postSnapshot = await captureSnapshot(session.page, session.errors, session.failedRequests);
      session.snapshot = postSnapshot;
      const hasError = /invalid|gagal|salah|incorrect|unauthorized|denied/i.test(postSnapshot.textExcerpt);
      return {
        sessionId: session.id,
        status: hasError ? "failed" : "logged_in",
        account: args.username || "user",
        maskedPassword: effectivePassword ? maskPassword(effectivePassword) : undefined,
        snapshot: postSnapshot,
      };
    },
  ),

  define(
    "browser_session_close",
    "Close an active browser session and release its context and resources.",
    {
      sessionId: z.string().min(1),
    },
    true,
    async (args) => {
      const closed = await sessionRegistry.closeSession(args.sessionId);
      return { sessionId: args.sessionId, closed };
    },
  ),

  define(
    "browser_login_handover",
    "Ask the user in the chat for what a login needs: username and password, an OTP/2FA code, or a CAPTCHA answer (shows a login card). The user cannot act in your browser session, so you do the login yourself: end your turn after calling this, and when the user replies with the details call browser_login (or type the code with browser_action), then check the page before continuing.",
    {
      url: z.string().url().max(2048).optional(),
      reason: z.enum(["login_required", "captcha_detected", "mfa_required", "bot_verification"]).default("login_required"),
      message: z.string().max(500).optional(),
      sessionId: z.string().optional(),
    },
    false,
    async (args) => {
      let targetUrl = args.url;
      let session: BrowserSession | undefined;
      if (args.sessionId) {
        try {
          session = sessionRegistry.getSession(args.sessionId);
          targetUrl = targetUrl || session.page.url();
        } catch {
          // session might not exist yet
        }
      }
      return {
        handoverRequired: true,
        url: targetUrl || "",
        reason: args.reason,
        message: args.message ?? "Silakan lakukan login atau selesaikan verifikasi di jendela browser, lalu konfirmasi selesai.",
        sessionId: session?.id,
        status: "waiting_for_user",
      };
    },
  ),

  define(
    "browser_session_list",
    "List all currently active browser sessions, their current URLs, titles, and creation timestamps.",
    {},
    true,
    async () => {
      const sessions = await sessionRegistry.listSessions();
      return { sessions };
    },
  ),
];
