import { describe, expect, it } from "vitest";
import { MockChatDriver } from "./mock-driver";

const driver = () => new MockChatDriver({ delayMs: 0 });
const lastAssistant = (d: MockChatDriver) => [...d.getState().messages].reverse().find((m) => m.role === "assistant");

describe("mock chat driver (contract behaviour the UI relies on)", () => {
  it("answers with a tool step and streamed Markdown, ending completed", async () => {
    const d = driver();
    const updates: string[] = [];
    d.subscribe(() => updates.push(d.getState().status));
    await d.send("Ardi Mahendra lahir tanggal berapa?");
    const state = d.getState();
    expect(state.status).toBe("completed");
    expect(state.conversationId).toMatch(/^mock-conv-/);
    expect(state.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(lastAssistant(d)).toMatchObject({ streaming: false, tools: [{ name: "hris_employees_get_profile", status: "succeeded" }] });
    expect(lastAssistant(d)?.text).toContain("25 Januari 1991");
    expect(updates[0]).toBe("running");
  });

  it("approval: waits, then accept runs the write and reject declines", async () => {
    const accept = driver();
    await accept.send("Tolong buat jadwal Shift Pagi untuk Agus");
    expect(accept.getState()).toMatchObject({ status: "waiting_for_approval", approval: { toolName: "hris_attendance_create_schedule" } });
    await accept.send("ignored while waiting");
    expect(accept.getState().messages.filter((m) => m.role === "user")).toHaveLength(1);
    await accept.decideApproval("accept");
    expect(accept.getState()).toMatchObject({ status: "completed", approval: null });
    expect(lastAssistant(accept)?.text).toContain("sudah dibuat");

    const reject = driver();
    await reject.send("jadwalkan Ardi besok");
    await reject.decideApproval("reject");
    expect(lastAssistant(reject)?.text).toContain("menolak");
  });

  it("clarification: waiting_for_input, then the answer continues the run", async () => {
    const d = driver();
    await d.send("Kapan ulang tahun Ardi?");
    expect(d.getState()).toMatchObject({ status: "waiting_for_input", input: { question: expect.stringContaining("Yang mana") } });
    await d.answerInput("Ardi Mahendra");
    expect(d.getState().status).toBe("completed");
    expect(d.getState().messages.filter((m) => m.role === "user").map((m) => m.text)).toEqual(["Kapan ulang tahun Ardi?", "Ardi Mahendra"]);
  });

  it("error scenario reports a user-facing provider error", async () => {
    const d = driver();
    await d.send("tolong error");
    expect(d.getState()).toMatchObject({ status: "failed", error: { kind: "provider" } });
  });

  it("stop cancels a streaming answer; history and reopen keep the conversation", async () => {
    const d = new MockChatDriver({ delayMs: 5 });
    const running = d.send("jawaban panjang");
    await new Promise((resolve) => setTimeout(resolve, 60));
    await d.stop();
    await running;
    expect(d.getState().status).toBe("cancelled");
    expect(lastAssistant(d)?.streaming).toBe(false);

    const e = driver();
    await e.send("Ardi Mahendra lahir tanggal berapa?");
    const id = e.getState().conversationId!;
    e.reset();
    expect(e.getState().messages).toHaveLength(0);
    expect((await e.listConversations()).map((c) => c.id)).toEqual([id]);
    await e.open(id);
    expect(e.getState().messages).toHaveLength(2);
    await e.open("missing");
    expect(e.getState().error?.kind).toBe("not_found");

    await e.deleteConversation(id);
    expect(await e.listConversations()).toHaveLength(0);

    await e.send("Halo");
    expect(await e.listConversations()).toHaveLength(1);
    await e.clearAllConversations();
    expect(await e.listConversations()).toHaveLength(0);
    expect(e.getState().conversationId).toBeNull();
  });
});
