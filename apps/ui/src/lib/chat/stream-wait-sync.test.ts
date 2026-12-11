import { expect, it, vi } from "vitest";
import { ViperApiError, type EventStreamItem, type ViperClient } from "@/lib/viper/client";
import type { ApprovalView, PublicMessage, RunSnapshot } from "@/lib/viper/types";
import { HttpChatDriver } from "./http-driver";
import { shownAsCard } from "./ask-request";

const assistant = (id: string, text: string, data?: unknown): PublicMessage => ({
  id, role: "assistant", content: [{ type: "text", text }, ...(data ? [{ type: "json" as const, data }] : [])],
}) as PublicMessage;
const question = assistant("ask", "Format yang mana?", { kind: "viper_ask_user_v1", question: "Format yang mana?" });
const answer = { id: "telegram-answer", role: "user", content: [{ type: "text", text: "CSV dari Telegram" }] } as PublicMessage;
const event = (sequence: number, type: string, payload: Record<string, unknown>, stepId?: string): EventStreamItem => ({
  cursor: `c${sequence}`, event: { eventId: `e${sequence}`, sequence, runId: "r1", type, payload, ...(stepId ? { stepId } : {}) },
});
const delta = (stepId: string, text: string): EventStreamItem => ({
  cursor: undefined, delta: { runId: "r1", modelCallId: `m-${stepId}`, stepId, delta: text },
});
const phase = (stepId: string, runId = "r1"): EventStreamItem => ({
  cursor: undefined, progress: { runId, stepId, occurredAt: Date.now(), phase: "tool_call" },
});
const snapshot = (status: RunSnapshot["status"], revision: number, lastEventSequence = revision): RunSnapshot => ({
  runId: "r1", conversationId: "c1", status, revision, lastEventSequence,
});

function fixture(events: (signal: AbortSignal) => AsyncIterable<EventStreamItem>) {
  const raw = {
    createConversation: vi.fn(async () => ({ conversationId: "c1" })),
    startRun: vi.fn(async () => snapshot("queued", 1)),
    run: vi.fn<ViperClient["run"]>(async () => snapshot("running", 1)),
    conversation: vi.fn(async () => ({ messages: [] as PublicMessage[] })),
    titleConversation: vi.fn(async () => ({ title: "Laporan" })),
    submitInput: vi.fn(async () => snapshot("running", 4)),
    events: (_id: string, _cursor: string, signal: AbortSignal) => events(signal),
  };
  const driver = new HttpChatDriver(raw as unknown as ViperClient, { streamDelayMs: 0 });
  return { raw, driver };
}

const rendered = (driver: HttpChatDriver) => driver.getState().messages.filter(message => message.role === "assistant");

it("applies early tool progress after its step starts and clears it on Ask without overwriting text", async () => {
  const answerGate = Promise.withResolvers<void>();
  const { driver } = fixture(async function* (signal) {
    yield phase("s1", "another-run");
    yield phase("s1");
    yield event(1, "step.started", { index: 1 }, "s1");
    await answerGate.promise;
    yield delta("s1", "Saya sudah memeriksa data.");
    yield event(2, "message.completed", { message: question }, "s1");
    yield event(3, "run.input_required", { question: "Format yang mana?", revision: 3 }, "s1");
    yield phase("s1");
    await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
  });
  try {
    await driver.send("Buat laporan");
    await vi.waitFor(() => expect(rendered(driver).at(-1)?.activity?.modelPhase).toBe("tool_call"));
    expect(rendered(driver).at(-1)?.text).toBe("");
    expect(rendered(driver).at(-1)?.tools).toEqual([]);
    answerGate.resolve();
    await vi.waitFor(() => expect(driver.getState().status).toBe("waiting_for_input"));
    expect(rendered(driver).map(message => message.text)).toEqual(["Saya sudah memeriksa data.", "Format yang mana?"]);
    expect(rendered(driver).some(message => message.activity?.modelPhase)).toBe(false);
  } finally { answerGate.resolve(); driver.reset(); }
});

it("keeps the durable cursor and drops provisional progress across reconnects", async () => {
  let connections = 0;
  const resumed = Promise.withResolvers<void>();
  const { driver, raw } = fixture(async function* () {
    if (++connections === 1) {
      yield event(1, "run.started", { revision: 1 });
      yield phase("s2");
      throw new ViperApiError(0, "NETWORK", "Disconnected", true);
    }
    yield event(2, "step.started", { index: 2 }, "s2");
    await resumed.promise;
    yield event(3, "message.completed", { message: assistant("final", "Selesai.") }, "s2");
    yield event(4, "run.completed", { revision: 4 });
  });
  const sockets = vi.spyOn(raw, "events");
  try {
    await driver.send("Cek laporan");
    await vi.waitFor(() => expect(rendered(driver).at(-1)?.activity?.steps).toBe(2), { timeout: 4000 });
    expect(sockets.mock.calls[1]?.[1]).toBe("c1");
    expect(rendered(driver).at(-1)?.activity?.modelPhase).toBeNull();
    resumed.resolve();
    await vi.waitFor(() => expect(driver.getState().status).toBe("completed"));
    expect(rendered(driver).at(-1)?.text).toBe("Selesai.");
  } finally { resumed.resolve(); driver.reset(); }
});

it("reconciles the matching draft step and ignores delayed chunks after that step is finalized", async () => {
  const { driver } = fixture(async function* () {
    yield delta("s1", "Bagian satu");
    yield delta("s2", "Bagian dua");
    yield event(2, "message.completed", { message: assistant("a1", "Bagian satu.") }, "s1");
    yield delta("s1", " POTONGAN TERLAMBAT");
    yield event(3, "message.completed", { message: assistant("a2", "Bagian dua.") }, "s2");
    yield event(4, "run.completed", { revision: 4 });
  });
  await driver.send("Laporan");
  await vi.waitFor(() => expect(driver.getState().status).toBe("completed"));
  expect(rendered(driver).map(message => message.text)).toEqual(["Bagian satu.\n\nBagian dua."]);
});

it("keeps a distinct streamed passage in the timeline when the final answer changes", async () => {
  const { driver } = fixture(async function* () {
    yield delta("s1", "Saya menemukan beberapa kemungkinan.");
    yield event(2, "message.completed", { message: assistant("final", "Pilih CSV.") }, "s1");
    yield event(3, "run.completed", { revision: 3 });
  });
  await driver.send("Format yang paling cocok?");
  await vi.waitFor(() => expect(driver.getState().status).toBe("completed"));
  expect(rendered(driver)).toMatchObject([{
    text: "Pilih CSV.", streaming: false,
    timeline: [{ kind: "note", text: "Saya menemukan beberapa kemungkinan." }],
  }]);
});

it("continues streaming through completion when the waiting snapshot does not respond", async () => {
  const { driver, raw } = fixture(async function* () {
    yield event(2, "run.input_required", { question: "Format yang mana?", revision: 2 });
    yield event(3, "step.started", { index: 2 }, "s2");
    yield delta("s2", "CSV dipilih");
    yield event(4, "message.completed", { message: assistant("final", "CSV dipilih.") }, "s2");
    yield event(5, "run.completed", { revision: 5 });
  });
  let cancelled = false;
  raw.run.mockImplementation(async (_id, signal) => new Promise((_resolve, reject) => {
    signal?.addEventListener("abort", () => { cancelled = true; reject(signal.reason); }, { once: true });
  }));
  try {
    await driver.send("Format laporan?");
    await vi.waitFor(() => expect(driver.getState().status).toBe("completed"), { timeout: 1_300 });
    expect(rendered(driver).at(-1)?.text).toBe("CSV dipilih.");
    await vi.waitFor(() => expect(cancelled).toBe(true));
  } finally { driver.reset(); }
});

it("keeps the streamed explanation beside Ask and inserts the externally accepted answer before resuming", async () => {
  let resume!: () => void;
  const waiting = new Promise<void>(resolve => { resume = resolve; });
  const { driver, raw } = fixture(async function* () {
    yield delta("s1", "Saya sudah menemukan dua format.");
    yield event(2, "message.completed", { message: question }, "s1");
    yield event(3, "run.input_required", { question: "Format yang mana?", revision: 3 }, "s1");
    await waiting;
    yield event(5, "step.started", { index: 2 }, "s2");
    yield delta("s2", "Laporan selesai");
    yield event(6, "message.completed", { message: assistant("final", "Laporan selesai.") }, "s2");
    yield event(7, "run.completed", { revision: 7 });
  });
  await driver.send("Buat laporan");
  await vi.waitFor(() => expect(driver.getState().input?.request).toBeDefined());
  const prior = rendered(driver)[0]!;
  expect(prior.text).toBe("Saya sudah menemukan dua format.");
  expect(shownAsCard(driver.getState(), prior.id)).toBe(false);
  expect(shownAsCard(driver.getState(), "ask")).toBe(true);
  raw.run.mockResolvedValue(snapshot("running", 4));
  raw.conversation.mockResolvedValue({ messages: [question, answer] });
  raw.submitInput.mockRejectedValue(new ViperApiError(409, "REVISION_CONFLICT", "already answered", false));
  await driver.answerInput("Jawaban Web terlambat");
  resume();
  await vi.waitFor(() => expect(driver.getState().status).toBe("completed"));
  expect(driver.getState().input).toBeNull();
  expect(driver.getState().error).toBeNull();
  expect(driver.getState().messages.map(message => message.text))
    .toEqual(["Buat laporan", "Saya sudah menemukan dua format.", "Format yang mana?", "CSV dari Telegram", "Laporan selesai."]);
});

const approval = (approvalId: string): ApprovalView => ({
  approvalId, revision: 2, status: "pending", arguments: {}, expiresAt: null,
  proposal: { runId: "r1", toolCallId: approvalId, tool: { name: "write" } },
}) as unknown as ApprovalView;

it("refreshes pending approvals during a quiet stream and closes remotely decided cards", async () => {
  const first = approval("first"), second = approval("second");
  const { driver, raw } = fixture(async function* (signal) {
    yield event(2, "approval.required", { approval: first });
    yield event(3, "approval.required", { approval: second });
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
  });
  try {
    await driver.send("Buat dua laporan");
    await vi.waitFor(() => expect(driver.getState().approval?.approvalId).toBe("first"));
    raw.run.mockResolvedValue({ ...snapshot("waiting_for_approval", 4), pendingApprovals: [second] });
    await vi.waitFor(() => expect(driver.getState().approval?.approvalId).toBe("second"), { timeout: 3_500 });
    raw.run.mockResolvedValue(snapshot("running", 5));
    await vi.waitFor(() => expect(driver.getState().status).toBe("running"), { timeout: 3_500 });
    expect(driver.getState().approval).toBeNull();
  } finally { driver.reset(); }
});
