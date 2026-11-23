import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatScreen } from "./ChatScreen";
import { updatePrefs } from "@/lib/prefs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({}) }));
vi.mock("@/lib/profile", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/profile")>(), useProfile: () => null,
}));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_VIPER_DRIVER", "mock");
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true,
    addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
  updatePrefs({ locale: "id" });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); localStorage.clear(); });

describe("embed layout", () => {
  it("keeps the header actions and composer, without a settings entry or dialog", () => {
    render(<ChatScreen variant="embed" />);
    expect(screen.queryByRole("button", { name: "Pengaturan" })).toBeNull();
    expect(screen.getByRole("button", { name: "Riwayat" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Obrolan baru" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tutup panel" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Tanya Viper" })).toBeTruthy();
    expect(screen.getByText("Tanya data aplikasi atau minta bantuan untuk pekerjaan Anda.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes the history overlay with its own close button and Escape", () => {
    render(<ChatScreen variant="embed" />);
    fireEvent.click(screen.getByRole("button", { name: "Riwayat" }));
    expect(screen.getByRole("dialog", { name: "Riwayat" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tutup" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Riwayat" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("preserves settings on the full chat page", () => {
    render(<ChatScreen variant="page" />);
    fireEvent.click(screen.getByRole("button", { name: "Menu akun" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Pengaturan" }));
    expect(screen.getByRole("dialog", { name: "Pengaturan" })).toBeTruthy();
  });
});
