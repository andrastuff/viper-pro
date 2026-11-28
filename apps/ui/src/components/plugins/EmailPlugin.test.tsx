import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { permanentAgentsApi, type AgentSchedule } from "@/lib/agents/api";
import { emailApi, type EmailStatus } from "@/lib/plugins/email-api";
import { EmailPlugin } from "./EmailPlugin";
import { AgentSchedulesPanel } from "../settings/AgentSchedulesPanel";

const disconnected: EmailStatus = {
  connected: false, source: "none", host: "", port: 587, secure: false, user: "", from: "", defaultRecipient: "", hasPassword: false,
};

const connected: EmailStatus = {
  connected: true, source: "saved", host: "smtp.gmail.com", port: 465, secure: true,
  user: "bot@gmail.com", from: "bot@gmail.com", defaultRecipient: "me@gmail.com", hasPassword: true,
};

describe("EmailPlugin", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => cleanup());

  it("saves SMTP configuration via Gmail preset and sends a test email", async () => {
    vi.spyOn(emailApi, "status").mockResolvedValue({ ok: true, data: disconnected });
    const saveSpy = vi.spyOn(emailApi, "save").mockResolvedValue({ ok: true, data: connected });
    const testSpy = vi.spyOn(emailApi, "test").mockResolvedValue({ ok: true, data: { sent: true, to: "me@gmail.com" } });

    render(<EmailPlugin />);
    fireEvent.click(await screen.findByRole("button", { name: /Email SMTP/i }));
    fireEvent.click(screen.getByRole("button", { name: "Gmail (App Password)" }));

    fireEvent.change(screen.getByLabelText("Username / Akun Email"), { target: { value: "bot@gmail.com" } });
    fireEvent.change(screen.getByLabelText("Password / App Password"), { target: { value: "abcd-efgh" } });
    fireEvent.change(screen.getByLabelText("Alamat Pengirim (From)"), { target: { value: "bot@gmail.com" } });
    fireEvent.change(screen.getByLabelText("Penerima Default Laporan (Opsional)"), { target: { value: "me@gmail.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(saveSpy).toHaveBeenCalledWith(expect.objectContaining({ host: "smtp.gmail.com", port: 465, secure: true })));
    fireEvent.click(await screen.findByRole("button", { name: /Kirim Tes/i }));
    await waitFor(() => expect(testSpy).toHaveBeenCalledWith("me@gmail.com"));
  });
});

describe("AgentSchedulesPanel", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => cleanup());

  it("creates, toggles, and deletes recurring ambient autonomy schedules", async () => {
    const sample: AgentSchedule = {
      id: "sched-1", agentId: "ag-1", name: "Laporan Harian", prompt: "Cek log",
      intervalMinutes: 60, nextRunAt: "2026-11-26T12:00:00.000Z", lastRunAt: null,
      notifyChannel: "email", notifyTarget: "owner@example.com", enabled: true,
    };
    vi.spyOn(permanentAgentsApi, "listSchedules")
      .mockResolvedValueOnce({ ok: true, data: { schedules: [] } })
      .mockResolvedValueOnce({ ok: true, data: { schedules: [sample] } });
    const createSpy = vi.spyOn(permanentAgentsApi, "createSchedule").mockResolvedValue({ ok: true, data: sample });
    const toggleSpy = vi.spyOn(permanentAgentsApi, "toggleSchedule").mockResolvedValue({ ok: true, data: { ...sample, enabled: false } });
    const delSpy = vi.spyOn(permanentAgentsApi, "deleteSchedule").mockResolvedValue({ ok: true, data: undefined });

    render(<AgentSchedulesPanel agentId="ag-1" locale="id" />);
    fireEvent.click(screen.getByRole("button", { name: /Tambah Jadwal/i }));
    fireEvent.change(screen.getByPlaceholderText(/Nama jadwal/i), { target: { value: "Laporan Harian" } });
    fireEvent.change(screen.getByPlaceholderText(/Instruksi yang dijalankan agen/i), { target: { value: "Cek log" } });
    fireEvent.change(screen.getByLabelText("Saluran notifikasi"), { target: { value: "email" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan Jadwal" }));

    await waitFor(() => expect(createSpy).toHaveBeenCalledWith("ag-1", expect.objectContaining({ name: "Laporan Harian", notifyChannel: "email" })));
    await waitFor(() => expect(screen.getByText(/Laporan Harian/i)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Jeda jadwal" }));
    await waitFor(() => expect(toggleSpy).toHaveBeenCalledWith("sched-1", false));

    fireEvent.click(screen.getByRole("button", { name: "Hapus jadwal Laporan Harian" }));
    await waitFor(() => expect(delSpy).toHaveBeenCalledWith("sched-1"));
  });
});
