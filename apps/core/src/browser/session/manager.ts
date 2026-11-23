import type { BrowserContext, Page } from "playwright-core";
import { randomBytes } from "node:crypto";
import { getSharedBrowserPool } from "../pool.js";
import { checkUrl } from "../guard.js";
import { redactSecrets } from "../secrets/redact.js";
import { captureSnapshot, type PageSnapshot } from "./snapshot.js";

export interface BrowserSession {
  readonly id: string;
  readonly context: BrowserContext;
  readonly page: Page;
  readonly createdAt: number;
  lastUsedAt: number;
  errors: string[];
  failedRequests: string[];
  snapshot?: PageSnapshot | undefined;
  release: () => Promise<void>;
}

export interface SessionInfo {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly createdAt: number;
  readonly lastUsedAt: number;
}

const IDLE_TTL_MS = 600_000;
const HARD_TTL_MS = 3_600_000;
const MAX_SESSIONS = 6;

class SessionRegistry {
  private readonly sessions = new Map<string, BrowserSession>();

  private pruneExpired(): void {
    const now = Date.now();
    for (const [id, s] of this.sessions) {
      if (now - s.lastUsedAt > IDLE_TTL_MS || now - s.createdAt > HARD_TTL_MS) {
        void this.closeSession(id);
      }
    }
  }

  async openSession(
    url: string,
    options: { viewport?: { width: number; height: number } | undefined; signal?: AbortSignal | undefined } = {},
  ): Promise<{ sessionId: string; snapshot: PageSnapshot }> {
    this.pruneExpired();
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldestId = Array.from(this.sessions.keys())[0];
      if (oldestId) await this.closeSession(oldestId);
    }

    const pool = getSharedBrowserPool();
    const { context, page, release } = await pool.openPersistentContext({
      ...(options.viewport ? { viewport: options.viewport } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });

    const sessionId = `bsess-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
    const errors: string[] = [];
    const failedRequests: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(redactSecrets(msg.text().slice(0, 200)));
    });
    page.on("requestfailed", (req) => {
      const err = req.failure()?.errorText || "failed";
      failedRequests.push(redactSecrets(`${req.method()} ${req.url().slice(0, 150)}: ${err}`));
    });

    if (url) {
      await checkUrl(url);
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    }

    const snapshot = await captureSnapshot(page, errors, failedRequests);
    const session: BrowserSession = {
      id: sessionId,
      context,
      page,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
      errors,
      failedRequests,
      snapshot,
      release,
    };

    this.sessions.set(sessionId, session);
    return { sessionId, snapshot };
  }

  getSession(sessionId: string): BrowserSession {
    this.pruneExpired();
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`Browser session '${sessionId}' not found or expired`);
    session.lastUsedAt = Date.now();
    return session;
  }

  async closeSession(sessionId: string): Promise<boolean> {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    this.sessions.delete(sessionId);
    await session.release();
    return true;
  }

  async listSessions(): Promise<readonly SessionInfo[]> {
    this.pruneExpired();
    const list: SessionInfo[] = [];
    for (const s of this.sessions.values()) {
      list.push({
        id: s.id,
        url: s.page.url(),
        title: await s.page.title().catch(() => ""),
        createdAt: s.createdAt,
        lastUsedAt: s.lastUsedAt,
      });
    }
    return list;
  }

  async closeAll(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    await Promise.all(ids.map((id) => this.closeSession(id)));
  }
}

export const sessionRegistry = new SessionRegistry();
