import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { I18nProvider } from "@/lib/i18n";
import type { ToolActivity } from "@/lib/chat/types";
import { BrowserScreenshotView } from "./BrowserScreenshotView";
import { BrowserHandoverCard } from "./BrowserHandoverCard";

const download = vi.hoisted(() => ({
  fetchArtifact: vi.fn().mockResolvedValue(new Blob(["fake-image"], { type: "image/png" })),
  saveBlob: vi.fn(),
}));
vi.mock("@/lib/viper/download", async (importOriginal) => ({ ...(await importOriginal<object>()), ...download }));

const mockChat = vi.hoisted(() => ({
  useChat: vi.fn(() => ({
    driver: { send: vi.fn() },
    state: { messages: [], status: "idle" },
  })),
}));
vi.mock("@/lib/chat/use-chat", () => mockChat);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  download.fetchArtifact.mockResolvedValue(new Blob(["fake-image"], { type: "image/png" }));
});

const screenshotTool: ToolActivity = {
  id: "tool-shot-1",
  name: "browser_screenshot",
  title: "Screenshot",
  status: "succeeded",
  arguments: { url: "https://example.com/dashboard", fullPage: true },
  resultData: {
    path: "output/browser/shot-1.png",
    downloadUrl: "/files/ws-1/AAAAAAAAAAAAAAAAAAAAAAAAAAA/browser/shot-1.png",
    vision: "Dashboard memuat grafik pertumbuhan pengguna dan tombol navigasi.",
  },
};

const handoverTool: ToolActivity = {
  id: "tool-handover-1",
  name: "browser_login_handover",
  title: "Login Handover",
  status: "succeeded",
  resultData: {
    handoverRequired: true,
    url: "https://example.com/login",
    reason: "captcha_detected",
    message: "Silakan selesaikan Cloudflare Turnstile di browser.",
  },
};

describe("BrowserScreenshotView", () => {
  it("renders browser address bar and url", () => {
    render(<I18nProvider><BrowserScreenshotView tool={screenshotTool} /></I18nProvider>);
    expect(screen.getByText("https://example.com/dashboard")).toBeDefined();
    expect(screen.getByText("FullPage")).toBeDefined();
    expect(screen.getByText("Analisis Visual Halaman")).toBeDefined();
  });

  it("expands vision analysis on click", () => {
    render(<I18nProvider><BrowserScreenshotView tool={screenshotTool} /></I18nProvider>);
    const button = screen.getByRole("button", { name: /Analisis Visual Halaman/i });
    fireEvent.click(button);
    expect(screen.getByText(/Dashboard memuat grafik pertumbuhan pengguna/)).toBeDefined();
  });

  it("opens inspection modal when clicking inspect button", async () => {
    const blob = new Blob(["fake-image"], { type: "image/png" });
    download.fetchArtifact.mockResolvedValue(blob);
    render(<I18nProvider><BrowserScreenshotView tool={screenshotTool} /></I18nProvider>);

    await screen.findByRole("img"); // the image is fetched with the user token first
    const inspectBtn = screen.getByRole("button", { name: /Inspeksi visual screenshot/i });
    fireEvent.click(inspectBtn);

    expect(screen.getByRole("dialog", { name: "Inspeksi Visual Screenshot" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Perbesar" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Tutup inspeksi" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Tutup inspeksi" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("BrowserHandoverCard", () => {
  it("asks for the login details in the chat (Viper logs in itself; no browser link, no confirm button)", () => {
    render(<I18nProvider><BrowserHandoverCard tool={handoverTool} /></I18nProvider>);
    expect(screen.getByText("Viper perlu bantuan login")).toBeDefined();
    expect(screen.getByText("Balas di chat")).toBeDefined();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows as answered once the user replied after it", () => {
    mockChat.useChat.mockReturnValue({ driver: {}, state: { status: "running", messages: [
      { id: "a1", role: "assistant", text: "", streaming: false, createdAt: 1, tools: [handoverTool] },
      { id: "u1", role: "user", text: "user: ardi pass: ****", streaming: false, createdAt: 2, tools: [] },
    ] } } as never);
    render(<I18nProvider><BrowserHandoverCard tool={handoverTool} /></I18nProvider>);
    expect(screen.getByText("Sudah dibalas")).toBeDefined();
  });
});
