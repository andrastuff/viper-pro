import { describe, expect, it, vi } from "vitest";
import { ViperApiError, type ViperClient } from "@/lib/viper/client";
import type { ApprovalView, ConversationSnapshot, DurableEvent, PublicMessage, RunSnapshot } from "@/lib/viper/types";
import { HttpChatDriver } from "./http-driver";
import { resyncRunSnapshot } from "./http-driver-helpers";

let seq = 0;
const ev = (type: string, payload: Record<string, unknown> = {}, toolCallId?: string): DurableEvent =>
  ({ eventId: `e${++seq}`, sequence: seq, runId: "r1", type, payload, ...(toolCallId ? { toolCallId } : {}) });
const assistant = (text: string, toolCalls?: PublicMessage extends never ? never : { id: string; name: string }[]): PublicMessage =>
  ({ id: `m${seq}`, role: "assistant", content: text ? [{ type: "text", text }] : [], ...(toolCalls ? { toolCalls: toolCalls.map((c) => ({ ...c, arguments: {} })) } : {}) });
const approval: ApprovalView = {
  approvalId: "ap1", revision: 1, status: "pending", expiresAt: 9e12, arguments: { employee: "Agus Setiawan", date: "2026-11-27" },
  proposal: { runId: "r1", toolCallId: "t2", argumentsDigest: "d", tool: { connectionId: "c", serverId: "s", name: "hris_attendance_create_schedule", definitionVersion: "v" } },
};

/** Fake API: each events() call replays the next scripted stream (an array of events, or an error to throw). */
function fakeApi(streams: (DurableEvent[] | Error)[], extra: Record<string, unknown> = {}) {
  const calls: { cursor: string | undefined }[] = [];
  const api = {
    createConversation: vi.fn(async () => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] })),
    deleteConversation: vi.fn(async () => ({})),
    startRun: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "queued" as const, revision: 1 })),
    run: vi.fn(async (): Promise<RunSnapshot> => ({ runId: "r1", conversationId: "c1", status: "running", revision: 5, eventCursor: "snap" })),
    conversation: vi.fn(async (): Promise<ConversationSnapshot> => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] as PublicMessage[] })),
    submitInput: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "running" as const, revision: 6 })),
    decideApproval: vi.fn(async () => ({})),
    titleConversation: vi.fn(async () => ({ conversationId: "c1", title: "Judul" })),
    cancel: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "running" as const, revision: 7 })),
    async *events(_runId: string, cursor: string | undefined) {
      calls.push({ cursor });
      const next = streams.shift() ?? [];
      if (next instanceof Error) throw next;
      for (const [i, event] of next.entries()) {
        if ("delta" in event) yield { cursor: undefined, delta: (event as unknown as { delta: unknown }).delta };
        else yield { cursor: `c${event.sequence}-${i}`, event };
      }
    },
  };
  Object.assign(api, extra);
  return { api: api as unknown as ViperClient, raw: api, calls };
}

const settle = async (driver: HttpChatDriver, done: (s: ReturnType<HttpChatDriver["getState"]>) => boolean) => {
  for (let i = 0; i < 200 && !done(driver.getState()); i += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  return driver.getState();
};
const make = (fake: ReturnType<typeof fakeApi>, streamDelayMs = 0) => new HttpChatDriver(fake.api, { reconnectDelaysMs: [0, 0], newId: () => `id${++seq}`, streamDelayMs });

describe("HttpChatDriver", () => {
  it("uses the persisted pause notice ID live and after reloading a merged turn", async () => {
    const notice = assistant("Pekerjaan dihentikan karena mencapai batas token. Ketik **lanjut** untuk melanjutkan.");
    const limitDiagnostics = vi.fn(async () => ({ cause: "token_preflight" }));
    const fake = fakeApi([[ev("message.completed", { message: notice }), ev("run.partial", { finalMessageId: notice.id })]], { limitDiagnostics });
    const driver = make(fake);
    await driver.send("Run the report");
    const state = await settle(driver, s => s.status === "partial");
    const live = state.messages.at(-1)!;
    expect(live.id).not.toBe(notice.id);
    expect([live.answerId, live.limitMessageId]).toEqual([notice.id, notice.id]);
    await driver.limitDiagnostics(live.limitMessageId!);
    expect(limitDiagnostics).toHaveBeenLastCalledWith("c1", notice.id);
    fake.raw.conversation.mockResolvedValueOnce({ conversationId: "c1", revision: 1, updatedAt: 1,
      messages: [assistant("Working", [{ id: "call", name: "os_file_read" }]), notice] });
    await driver.open("c1");
    const historical = driver.getState().messages.at(-1)!;
    expect(historical.id).not.toBe(notice.id);
    expect([historical.answerId, historical.limitMessageId]).toEqual([notice.id, notice.id]);
  });

  it("retains the provider error when reconnecting to a finished run", async () => {
    const fake = fakeApi([]);
    fake.raw.run.mockResolvedValueOnce({ runId: "r1", conversationId: "c1", status: "failed", revision: 5,
      reason: { code: "AUTHENTICATION_REQUIRED", message: "provider request failed" } });
    const finish = vi.fn();
    await resyncRunSnapshot(fake.api, "r1", { revision: 1 }, () => {}, () => {}, finish);
    expect(finish).toHaveBeenCalledWith("failed", expect.objectContaining({ message: expect.stringContaining("Hubungkan kembali") }));
  });

  it.each([
    ["AUTHENTICATION_REQUIRED", "Hubungkan kembali"], ["PERMISSION", "workspace"],
    ["RATE_LIMITED", "Kuota"], ["TIMEOUT", "terlalu lama"], ["TRANSPORT", "tidak dapat dihubungi"],
    ["INVALID_RESPONSE", "tidak dapat diproses"], ["UNSUPPORTED", "tidak didukung"],
  ])("shows an actionable provider error for %s", async (code, expected) => {
    const fake = fakeApi([[ev("run.failed", { revision: 3, reason: { code, message: "secret provider detail" } })]]);
    const driver = make(fake);
    await driver.send("Halo");
    const error = (await settle(driver, (s) => s.status === "failed")).error;
    expect(error).toMatchObject({ kind: "provider", message: expect.stringContaining(expected) });
    expect(error?.message).not.toContain("secret provider detail");
  });

  it("ignores a late 401 from a conversation the user has left", async () => {
    const old = Promise.withResolvers<ConversationSnapshot>();
    const fake = fakeApi([]);
    fake.raw.conversation.mockReturnValueOnce(old.promise);
    const driver = make(fake);
    const pending = driver.open("old");
    await driver.open("c1");
    old.reject(new ViperApiError(401, "UNAUTHORIZED", "Session expired", false));
    await pending;
    expect(driver.getState()).toMatchObject({ conversationId: "c1", error: null });
  });

  it("ignores old history after opening a new chat", async () => {
    const old = Promise.withResolvers<ConversationSnapshot>();
    const fake = fakeApi([]);
    fake.raw.conversation.mockReturnValueOnce(old.promise);
    const driver = make(fake);
    const pending = driver.open("old");
    driver.reset();
    old.resolve({ conversationId: "old", revision: 1, updatedAt: 1, messages: [assistant("old history")] });
    await pending;
    expect(driver.getState()).toMatchObject({ conversationId: null, messages: [] });
  });

  it("answer: creates the conversation, shows tool activity and the final text, ends completed", async () => {
    const fake = fakeApi([[ev("run.started", { revision: 2 }), ev("message.completed", { message: assistant("", [{ id: "t1", name: "workin__hris_employees_get_profile" }]) }),
      ev("tool.started", { tool: { name: "hris_employees_get_profile" } }, "t1"), ev("tool.completed", { outcome: "success" }, "t1"),
      ev("message.completed", { message: assistant("Ardi lahir **25 Januari 1991**.") }), ev("run.completed", { revision: 3 })]]);
    const driver = make(fake);
    await driver.send("Ardi lahir kapan?");
    const state = await settle(driver, (s) => s.status === "completed");
    expect(fake.raw.createConversation).toHaveBeenCalledWith("Ardi lahir kapan?");
    expect(state.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(state.messages[1]).toMatchObject({ text: "Ardi lahir **25 Januari 1991**.", streaming: false,
      tools: [{ id: "t1", name: "hris_employees_get_profile", title: "Profil karyawan", status: "succeeded" }] });
    expect((await driver.listConversations()).map((c) => c.id)).toEqual(["c1"]);
  });

  it("approval: waits with a readable summary, sends the exact binding, then continues on the stream", async () => {
    const fake = fakeApi([[ev("approval.required", { approval }, "t2")], [ev("tool.completed", { outcome: "success" }, "t2"),
      ev("message.completed", { message: assistant("Jadwal dibuat.") }), ev("run.completed", { revision: 4 })]]);
    fake.raw.run.mockResolvedValueOnce({ runId: "r1", conversationId: "c1", status: "waiting_for_approval",
      revision: 2, eventCursor: "snap", pendingApprovals: [approval] });
    const driver = make(fake);
    await driver.send("Buatkan jadwal");
    const waiting = await settle(driver, (s) => s.status === "waiting_for_approval");
    expect(waiting.approval).toMatchObject({ toolTitle: "Buat jadwal shift", summary: "Buat jadwal shift: employee: Agus Setiawan, date: 2026-11-27" });
    await driver.decideApproval("accept");
    expect(fake.raw.decideApproval).toHaveBeenCalledWith("ap1", 1, approval.proposal, "accept");
    const done = await settle(driver, (s) => s.status === "completed");
    expect(done.messages.at(-1)?.text).toBe("Jadwal dibuat.");
  });

  it("clarification: submits the answer with the run revision and a fresh input id", async () => {
    const fake = fakeApi([[ev("run.input_required", { question: "Ardi yang mana?", revision: 4 })],
      [ev("message.completed", { message: assistant("25 Januari.") }), ev("run.completed", { revision: 6 })]]);
    fake.raw.run.mockResolvedValueOnce({ runId: "r1", conversationId: "c1", status: "waiting_for_input" as never, revision: 4, eventCursor: "snap", inputQuestion: "Ardi yang mana?" });
    const driver = make(fake);
    await driver.send("Kapan ulang tahun Ardi?");
    expect((await settle(driver, (s) => s.status === "waiting_for_input")).input?.question).toBe("Ardi yang mana?");
    await driver.answerInput("Ardi Mahendra");
    expect(fake.raw.submitInput).toHaveBeenCalledWith("r1", expect.stringMatching(/^input-/), 4, "Ardi Mahendra");
    expect((await settle(driver, (s) => s.status === "completed")).messages.map((m) => m.text)).toContain("25 Januari.");
  });

  it("reconnects after a dropped stream from the last cursor without applying events twice", async () => {
    const started = ev("run.started", { revision: 2 });
    const fake = fakeApi([[started], new Error("socket hang up"), [started, ev("message.completed", { message: assistant("Selesai.") }), ev("run.completed", { revision: 3 })]]);
    const driver = make(fake);
    await driver.send("Halo");
    const state = await settle(driver, (s) => s.status === "completed");
    expect(state.messages.filter((m) => m.role === "assistant")).toHaveLength(1);
    expect(fake.calls[0]!.cursor).toBeUndefined();
    expect(fake.calls.at(-1)!.cursor).toBeDefined();
  });

  it("expired cursor (410): re-syncs from the snapshot and rebuilds history when the run is already over", async () => {
    const history: PublicMessage[] = [{ id: "u", role: "user", content: [{ type: "text", text: "Halo" }] }, { id: "a", role: "assistant", content: [{ type: "text", text: "Hai!" }] }];
    const fake = fakeApi([new ViperApiError(410, "EVENT_CURSOR_EXPIRED", "expired")]);
    fake.raw.run.mockResolvedValueOnce({ runId: "r1", conversationId: "c1", status: "completed" as never, revision: 9, eventCursor: "x" });
    fake.raw.conversation.mockResolvedValueOnce({ conversationId: "c1", revision: 2, updatedAt: 2, messages: history });
    const driver = make(fake);
    await driver.send("Halo");
    const state = await settle(driver, (s) => s.status === "completed");
    expect(state.messages.map((m) => m.text)).toEqual(["Halo", "Hai!"]);
  });

  it("retries an expired cursor when its snapshot request fails and restores history before advancing the cursor", async () => {
    const expired = new ViperApiError(410, "EVENT_CURSOR_EXPIRED", "expired");
    const fake = fakeApi([expired, expired, [ev("run.completed", { revision: 7 })]]);
    fake.raw.run.mockRejectedValueOnce(new ViperApiError(0, "NETWORK", "temporary outage"));
    fake.raw.conversation.mockResolvedValueOnce({ conversationId: "c1", revision: 2, updatedAt: 2,
      messages: [{ id: "u", role: "user", content: [{ type: "text", text: "Halo" }] }, assistant("Jawaban yang sempat terlewat.")] });
    const driver = make(fake);
    await driver.send("Halo");
    const state = await settle(driver, (s) => s.status === "completed");
    expect(state.messages.map((m) => m.text)).toEqual(["Halo", "Jawaban yang sempat terlewat."]);
    expect(fake.calls.map((call) => call.cursor)).toEqual([undefined, undefined, "snap"]);
  });

  it("failures: 401 becomes an auth error; a failed run shows a friendly message", async () => {
    const unauth = fakeApi([], { startRun: vi.fn(async () => { throw new ViperApiError(401, "AUTHENTICATION_REQUIRED", "x"); }) as never });
    const a = make(unauth);
    await a.send("Halo");
    expect(a.getState()).toMatchObject({ status: "failed", error: { kind: "auth" } });

    const failed = fakeApi([[ev("run.failed", { revision: 3, reason: { code: "CONNECTION_UNAVAILABLE", message: "x" } })]]);
    const b = make(failed);
    await b.send("Halo");
    expect((await settle(b, (s) => s.status === "failed")).error).toMatchObject({ kind: "network", message: expect.stringContaining("tidak dapat dihubungi") });
  });
  it("describes a rejected model response for a run that fails without an answer", async () => {
    const fake = fakeApi([[ev("run.failed", { revision: 3, reason: "invalid_model_response" })]]);
    const driver = make(fake);
    await driver.send("Lanjutkan tugas");
    expect((await settle(driver, (s) => s.status === "failed")).error).toMatchObject({
      kind: "provider",
      message: expect.stringContaining("respons model yang tidak bisa diproses"),
    });
  });

  it("history: lists the user's conversations from the host; falls back to this session when listing fails", async () => {
    const listed = fakeApi([], { conversations: vi.fn(async () => ({ items: [
      { conversationId: "c9", title: "Jadwal Agus", messageCount: 4, createdAt: 1, updatedAt: 20 },
      { conversationId: "c8", messageCount: 2, createdAt: 1, updatedAt: 10 },
    ] })) });
    expect(await make(listed).listConversations()).toEqual([
      { id: "c9", title: "Jadwal Agus", updatedAt: 20 }, { id: "c8", title: "Percakapan", updatedAt: 10 }]);

    const old = fakeApi([[ev("run.completed", { revision: 3 })]], { conversations: vi.fn(async () => { throw new ViperApiError(404, "NOT_FOUND", "x"); }) });
    const driver = make(old);
    await driver.send("Halo");
    await settle(driver, (s) => s.status === "completed");
    expect((await driver.listConversations()).map((c) => c.id)).toEqual(["c1"]);

    const expired = fakeApi([], { conversations: vi.fn(async () => { throw new ViperApiError(401, "AUTHENTICATION_REQUIRED", "x"); }) });
    await expect(make(expired).listConversations()).rejects.toMatchObject({ status: 401 });
  });

  it("typewriter: reveals every segment in full, keeps earlier text and never leaks into the next run", async () => {
    const fake = fakeApi([
      [ev("message.completed", { message: assistant("Saya cek dulu.") }), ev("message.completed", { message: assistant("Ardi lahir 1991.") }),
        ev("run.completed", { revision: 3 })],
      [ev("message.completed", { message: assistant("Jawaban kedua.") }), ev("run.completed", { revision: 5 })],
    ]);
    const driver = make(fake, 1);
    await driver.send("Ardi lahir kapan?");
    await settle(driver, (s) => s.status === "completed");
    await driver.send("Lagi"); // before the reveal ends: the first answer is completed at once
    expect(driver.getState().messages[1]).toMatchObject({ text: "Saya cek dulu.\n\nArdi lahir 1991.", streaming: false });
    const state = await settle(driver, (s) => s.status === "completed" && s.messages[3]?.streaming === false);
    expect(state.messages.map((m) => m.text)).toEqual(["Ardi lahir kapan?", "Saya cek dulu.\n\nArdi lahir 1991.", "Lagi", "Jawaban kedua."]);
  });

  it("tool failure with a final answer: shows the answer and no error banner; without an answer the banner stays", async () => {
    // Wire shape (engine public projection): reason is { code, message }; finalMessageId names the answer.
    const reason = { code: "INVALID_STATE", message: "Execution did not complete; inspect the run snapshot and messages" };
    const answered = fakeApi([[ev("message.completed", { message: assistant("Data absensi tidak ditemukan.") }),
      ev("run.failed", { status: "failed", revision: 3, reason, finalMessageId: "m-final" })]]);
    const a = make(answered);
    await a.send("Kapan terakhir absen?");
    const done = await settle(a, (s) => s.status === "failed");
    expect(done.error).toBeNull();
    expect(done.messages.at(-1)?.text).toBe("Data absensi tidak ditemukan.");

    // Screenshot case, older engine (no finalMessageId): approved write fails (ambiguous name), the model asks
    // which employee; run.partial follows the answer directly -> no banner.
    const older = fakeApi([[ev("tool.failed", { outcome: "error", resultMessageId: "t1", failure: reason }, "w1"),
      ev("step.started", { index: 3 }),
      ev("message.completed", { message: assistant("Nama \"Ardi\" cocok dengan beberapa karyawan. Siapa yang dimaksud?") }),
      ev("run.partial", { status: "partial", revision: 5, reason })]]);
    const c = make(older);
    await c.send("buatkan shift malam untuk ardi");
    expect((await settle(c, (s) => s.status === "partial")).error).toBeNull();

    // Preface text, then the run breaks before answering: the banner stays.
    const broken = fakeApi([[ev("message.completed", { message: { ...assistant("Saya cek dulu."), toolCalls: [{ id: "x1", name: "lookup", arguments: {} }] } }),
      ev("tool.failed", { outcome: "error", resultMessageId: "t2", failure: reason }, "x1"),
      ev("run.partial", { status: "partial", revision: 4, reason })]]);
    const d = make(broken);
    await d.send("Cek data");
    expect((await settle(d, (s) => s.status === "partial")).error).toMatchObject({ message: expect.stringContaining("tidak dapat menyelesaikan") });

    const silent = fakeApi([[ev("run.failed", { status: "failed", revision: 3, reason: { code: "BUDGET_EXCEEDED", message: "limit" } })]]);
    const b = make(silent);
    await b.send("Halo");
    expect((await settle(b, (s) => s.status === "failed")).error).toMatchObject({ message: expect.stringMatching(/terlalu panjang|anggaran/) });
  });
  it("delete: server first; a busy conversation stays with a non-retryable error; clear-all deletes every listed one", async () => {
    const remaining = new Set(["c1", "c2", "c3"]);
    const fake = fakeApi([[ev("run.completed", { revision: 3 })]], {
      conversations: vi.fn(async () => ({ items: [...remaining].map((id) => ({ conversationId: id, messageCount: 2, createdAt: 1, updatedAt: 1 })) })),
      deleteConversation: vi.fn(async (id: string) => {
        if (id === "c3") throw new ViperApiError(409, "INVALID_STATE", "x");
        remaining.delete(id);
        return { conversationId: id, deletedAt: 1 };
      }),
    });
    const driver = make(fake);
    await driver.send("Halo");
    await settle(driver, (s) => s.status === "completed");

    await driver.deleteConversation("c3");
    expect(driver.getState()).toMatchObject({ conversationId: "c1", error: { retryable: false, message: expect.stringContaining("masih diproses") } });

    await driver.deleteConversation("c1");
    expect(driver.getState()).toMatchObject({ conversationId: null, messages: [] });

    await driver.clearAllConversations();
    expect([...remaining]).toEqual(["c3"]);
    expect(driver.getState().error).toMatchObject({ retryable: false });
  });
  it("live deltas: text appears as it streams, then the final message replaces it (no typewriter, no duplicate)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fake = fakeApi([], {
      async *events() {
        yield { cursor: undefined, delta: { runId: "r1", modelCallId: "mc1", delta: "Ardi " } };
        yield { cursor: undefined, delta: { runId: "r1", modelCallId: "mc1", delta: "lahir" } };
        await gate;
        yield { cursor: "c1", event: ev("message.completed", { message: assistant("Ardi lahir 25 Januari 1991.") }) };
        yield { cursor: "c2", event: ev("run.completed", { revision: 3 }) };
      },
    });
    const driver = make(fake, 50);
    await driver.send("Ardi lahir kapan?");
    const live = await settle(driver, (s) => s.messages[1]?.text === "Ardi lahir");
    expect(live.messages[1]).toMatchObject({ text: "Ardi lahir", streaming: true });
    release();
    const done = await settle(driver, (s) => s.status === "completed");
    expect(done.messages.map((m) => m.text)).toEqual(["Ardi lahir kapan?", "Ardi lahir 25 Januari 1991."]);
    expect(done.messages[1]?.streaming).toBe(false);
  });
  it("titles: a new conversation gets one generated title after its first answer; rename goes to the host", async () => {
    const fake = fakeApi([[ev("run.completed", { revision: 3 })], [ev("run.completed", { revision: 5 })]]);
    const driver = make(fake);
    await driver.send("Rekap absensi November");
    await settle(driver, (s) => s.status === "completed");
    await driver.send("Lalu Desember?");
    await settle(driver, (s) => s.status === "completed" && s.messages.length === 2);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fake.raw.titleConversation).toHaveBeenCalledTimes(1);
    expect(fake.raw.titleConversation).toHaveBeenCalledWith("c1");
    await driver.renameConversation("c1", "  Absensi Q4  ");
    expect(fake.raw.titleConversation).toHaveBeenLastCalledWith("c1", "Absensi Q4");
  });

  it("multi-image: appends all attached images and forwards them in startRun", async () => {
    const fake = fakeApi([[ev("run.completed", { revision: 3 })]]);
    const driver = make(fake);
    const images = [
      { data: "AQID", mimeType: "image/png", name: "one.png" },
      { data: "BAUG", mimeType: "image/png", name: "two.png" },
    ];
    await driver.send("", { images });
    const done = await settle(driver, (s) => s.status === "completed");
    expect(done.messages[0]?.images).toHaveLength(2);
    expect(fake.raw.startRun).toHaveBeenCalledWith("c1", "", expect.any(String), {}, expect.objectContaining({ images }));
  });

  it("stop(): sets stopping immediately during startup retries and aborts before launching run", async () => {
    vi.useFakeTimers();
    try {
      const api = {
        ...fakeApi([]).raw,
        createConversation: vi.fn(async () => { throw new ViperApiError(0, "NETWORK", "offline"); }),
      } as unknown as ViperClient;
      const driver = new HttpChatDriver(api, { reconnectDelaysMs: [5_000], newId: () => "id1", streamDelayMs: 0 });
      const sending = driver.send("Halo");
      await vi.advanceTimersByTimeAsync(10);
      expect(driver.getState().status).toBe("running");

      await driver.stop();
      await sending;
      expect(driver.getState().status).toBe("cancelled");
      expect(driver.getState().stopping).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stop(): cancels active run immediately and resyncs when cancel snapshot is already cancelled", async () => {
    let releaseEvents!: () => void;
    const hold = new Promise<void>((resolve) => { releaseEvents = resolve; });
    const fake = fakeApi([], {
      cancel: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "cancelled" as const, revision: 8 })),
      run: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "cancelled" as const, revision: 8, eventCursor: "snap" })),
      async *events() { await hold; },
    });
    const driver = make(fake);
    await driver.send("Halo");
    await settle(driver, (s) => s.status === "running");

    const stoppingStates: boolean[] = [];
    driver.subscribe(() => stoppingStates.push(Boolean(driver.getState().stopping)));
    await driver.stop();
    releaseEvents();

    expect(stoppingStates).toContain(true);
    expect(fake.raw.cancel).toHaveBeenCalledWith("r1");
    expect(driver.getState().status).toBe("cancelled");
    expect(driver.getState().stopping).toBe(false);
  });
});
