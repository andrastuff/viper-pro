import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ChatProvider } from "@/lib/chat/use-chat";
import { MockChatDriver } from "@/lib/chat/mock-driver";
import { dueLabel, parseScheduledPrompt } from "@/lib/chat/followup-text";
import type { ChatState } from "@/lib/chat/types";
import type { ScheduledFollowup } from "@/lib/viper/types";
import { MessageItem } from "./MessageItem";
import { ScheduledFollowups } from "./ScheduledFollowups";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROMPT = "[Lanjutan terjadwal — catatan yang ditulis Viper sendiri pada 2026-11-26T20:37:56.760Z (rantai 1/3), BUKAN pesan pengguna. Kerjakan isinya, lalu laporkan hasilnya kepada pengguna.]\nUkur cache run ini.";

function mount(driver: MockChatDriver, node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<ChatProvider driver={driver}>{node}</ChatProvider>));
  return { host, unmount: () => act(() => root.unmount()) };
}

function withState(driver: MockChatDriver, patch: Partial<ChatState>) {
  act(() => (driver as unknown as { set(p: Partial<ChatState>): void }).set(patch));
}

const item = (over: Partial<ScheduledFollowup>): ScheduledFollowup => ({ id: "f1", conversationId: "c1", phase: "pending",
  dueAt: new Date(Date.now() + 42_000).toISOString(), chainDepth: 1, prompt: "Ukur cache run ini.\ndetail", runId: null,
  createdAt: new Date().toISOString(), startedAt: null, ...over });

describe("scheduled follow-up text", () => {
  it("recognises the core's marker and extracts the task and chain", () => {
    expect(parseScheduledPrompt(PROMPT)).toEqual({ task: "Ukur cache run ini.", createdAt: "2026-11-26T20:37:56.760Z", chain: { depth: 1, max: 3 } });
    expect(parseScheduledPrompt("Tolong jadwalkan tes")).toBeNull();
    expect(parseScheduledPrompt("Saya tulis [Lanjutan terjadwal] di tengah")).toBeNull();
  });

  it("labels the due time", () => {
    const now = Date.parse("2026-11-27T10:00:00Z");
    expect(dueLabel("2026-11-27T10:00:42Z", now)).toBe("dalam 42 dtk");
    expect(dueLabel("2026-11-27T10:03:00Z", now)).toBe("dalam 3 mnt");
    expect(dueLabel("2026-11-27T09:59:00Z", now)).toBe("menunggu giliran");
  });
});

describe("scheduled follow-ups in the chat", () => {
  it("the scheduled prompt is a Viper system card on the left, not the user's bubble", () => {
    const driver = new MockChatDriver();
    const { host, unmount } = mount(driver, <MessageItem message={{ id: "u2", role: "user", text: PROMPT, streaming: false, tools: [], createdAt: 1 }} />);
    const card = host.querySelector("[data-testid=scheduled-prompt]");
    expect(card).not.toBeNull();
    expect(card?.className).toContain("justify-start");
    expect(host.textContent).toContain("Lanjutan terjadwal dijalankan Viper");
    expect(host.textContent).toContain("1/3");
    expect(host.textContent).not.toContain("BUKAN pesan pengguna");
    expect(host.querySelector(".rounded-3xl.bg-muted"), "no user bubble").toBeNull();
    act(() => (host.querySelector("button[aria-expanded]") as HTMLButtonElement).click());
    expect(host.textContent).toContain("Ukur cache run ini.");
    unmount();
  });

  it("waiting and running follow-ups are listed with a spinner; a pending one can be cancelled", () => {
    const driver = new MockChatDriver();
    const cancel = vi.fn(async () => undefined);
    Object.assign(driver, { cancelFollowup: cancel });
    const { host, unmount } = mount(driver, <ScheduledFollowups />);
    expect(host.querySelector("[data-testid=scheduled-followups]"), "nothing scheduled: nothing shown").toBeNull();

    withState(driver, { followups: [item({ id: "run1", phase: "running", runId: "r9" }), item({ id: "wait1" })] });
    const rows = host.querySelectorAll("[data-testid=scheduled-followups] > div");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Menjalankan jadwal");
    expect(rows[1]?.textContent).toContain("Jadwal menunggu");
    expect(rows[1]?.textContent).toContain("Ukur cache run ini.");
    expect(host.querySelectorAll(".animate-spin")).toHaveLength(2);
    expect(rows[0]?.querySelector("button[aria-label='Batalkan jadwal']"), "a running one cannot be cancelled here").toBeNull();
    act(() => (rows[1]?.querySelector("button[aria-label='Batalkan jadwal']") as HTMLButtonElement).click());
    expect(cancel).toHaveBeenCalledWith("wait1");
    unmount();
  });
});
