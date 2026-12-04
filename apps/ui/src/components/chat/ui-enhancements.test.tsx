import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatStore } from "@/lib/chat/store";
import { ChatProvider } from "@/lib/chat/use-chat";
import { EMPTY_CHAT, type ChatDriver, type ChatState, type ConversationSummary } from "@/lib/chat/types";
import { resetModelConfigStore } from "@/lib/chat/use-model-config";
import { updatePrefs } from "@/lib/prefs";
import { ChatDivider } from "./ChatDivider";
import { Composer } from "./Composer";
import { ModelPicker } from "./ModelPicker";
import { PageFileDropOverlay } from "./PageFileDropOverlay";
import { DROP_FILES_EVENT } from "./use-image-attachment";

class TestDriver extends ChatStore implements ChatDriver {
  send = vi.fn<ChatDriver["send"]>(async () => undefined);
  retry = vi.fn(async () => undefined);
  decideApproval = vi.fn(async () => undefined);
  answerInput = vi.fn(async () => undefined);
  steer = vi.fn(async () => undefined);
  removeQueued = vi.fn();
  stop = vi.fn(async () => undefined);
  open = vi.fn(async () => undefined);
  reset = vi.fn(() => this.replace(EMPTY_CHAT));
  listConversations = vi.fn(async (): Promise<ConversationSummary[]> => []);
  renameConversation = vi.fn(async () => undefined);
  deleteConversation = vi.fn(async () => undefined);
  clearAllConversations = vi.fn(async () => undefined);
  setState(patch: Partial<ChatState>) { this.set(patch); }
}

beforeEach(() => {
  localStorage.clear();
  resetModelConfigStore();
  updatePrefs({ theme: "system", locale: "id", effort: "medium", approvalMode: "ask", delegation: "auto", pinned: [] });
});

afterEach(() => {
  cleanup();
  resetModelConfigStore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Viper UI enhancements", () => {
  it("ModelPicker displays loading label while uncached models load on page reload", async () => {
    let resolveFetch!: (res: Response) => void;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(() => new Promise<Response>((r) => { resolveFetch = r; })));

    render(<ModelPicker />);
    await waitFor(() => expect(screen.getByRole("button").textContent).toContain("Memuat model"));

    resolveFetch(Response.json({
      current: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" },
      providers: [{ id: "anthropic", name: "Anthropic", enabled: true, models: [{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", description: "" }] }],
      efforts: [],
    }));
    await waitFor(() => expect(screen.getByRole("button").textContent).toContain("Claude Sonnet 5.5"));
  });

  it("ChatDivider danger tone uses neutral theme-safe styling without destructive red background washes", () => {
    const { container } = render(<ChatDivider tone="danger" label="Viper terhenti" detail="Koneksi putus" />);
    const label = screen.getByText("Viper terhenti");
    const detail = screen.getByText(/Koneksi putus/);
    const html = container.innerHTML;
    expect(label).toBeTruthy();
    expect(detail).toBeTruthy();
    expect(html).not.toContain("bg-destructive");
    expect(html).not.toContain("text-destructive");
  });

  it("accepts multiple dropped images via global page drop event and disables Stop while stopping", async () => {
    const driver = new TestDriver();
    render(
      <ChatProvider driver={driver} onAuthRequired={() => undefined}>
        <PageFileDropOverlay />
        <Composer />
      </ChatProvider>,
    );

    const pngA = new File(["png-a"], "layar-1.png", { type: "image/png" });
    const pngB = new File(["png-b"], "layar-2.png", { type: "image/png" });
    act(() => {
      window.dispatchEvent(new CustomEvent(DROP_FILES_EVENT, { detail: [pngA, pngB] }));
    });

    await waitFor(() => {
      expect(screen.getByText("layar-1.png")).toBeTruthy();
      expect(screen.getByText("layar-2.png")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Kirim" }));
    await waitFor(() => expect(driver.send).toHaveBeenCalledTimes(1));
    const options = driver.send.mock.calls[0]?.[1];
    expect(options?.images).toHaveLength(2);

    act(() => driver.setState({ status: "running", stopping: false }));
    const stopBtn = screen.getByRole("button", { name: "Hentikan" }) as HTMLButtonElement;
    expect(stopBtn.disabled).toBe(false);

    act(() => driver.setState({ status: "running", stopping: true }));
    expect((screen.getByRole("button", { name: "Hentikan" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
