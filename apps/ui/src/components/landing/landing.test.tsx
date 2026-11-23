import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Landing } from "./Landing";

afterEach(cleanup);

describe("Landing", () => {
  it("renders self-hosted autonomous agent headline without vendor lock-in text", () => {
    render(<Landing />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Agen AI Otonom untuk Workspace Anda");
    expect(screen.getByText(/Platform Agen Otonom Self-Hosted/)).toBeDefined();
    expect(screen.queryByText(/Claude & Gemini/)).toBeNull();
    expect(screen.queryByText(/Engineering Lokal/)).toBeNull();
    expect(screen.queryByText(/Coba Tugas Mandiri/)).toBeNull();
  });

  it("renders core capabilities and terminal showcase", () => {
    render(<Landing />);
    expect(screen.getByText("Native OS & Diagnostics")).toBeDefined();
    expect(screen.getByText("Multi-Model Intelligence")).toBeDefined();
    expect(screen.getByText("Human-in-the-Loop Safety")).toBeDefined();
    expect(screen.getByText("Python Sandbox & Data")).toBeDefined();
    expect(screen.getByText(/viper-pro · local-runner/)).toBeDefined();
    expect(screen.getByText("Kendalikan Otomasi di Mesin Anda")).toBeDefined();
  });

  it("signed-out visitors get Masuk action button and Workspace CTAs", () => {
    render(<Landing />);
    expect(screen.getByRole("button", { name: "Masuk" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Mulai Workspace/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Buka Workspace/ })).toBeTruthy();
  });
});
