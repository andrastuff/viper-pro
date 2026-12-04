import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { I18nProvider } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";
import { DownloadsSummary } from "./DownloadsSummary";

const download = vi.hoisted(() => ({ fetchArtifact: vi.fn(), saveBlob: vi.fn(), previewBlob: vi.fn() }));
vi.mock("@/lib/viper/download", async (importOriginal) => ({ ...(await importOriginal<object>()), ...download }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const URL_A = "/files/ws-1/AAAAAAAAAAAAAAAAAAAAAAAAAAA/docs/duluin-ojk-memo.pdf";
const message = (resultData: unknown): ChatMessage => ({
  id: "m1", role: "assistant", text: "Selesai", createdAt: 1000, streaming: false,
  tools: [{ id: "t1", name: "skill_execute", title: "Skill", status: "succeeded", resultData }],
});
const withPdf = message({ downloads: [{ name: "duluin-ojk-memo.pdf", path: "output/docs/duluin-ojk-memo.pdf",
  mime: "application/pdf", bytes: 103637, downloadUrl: URL_A, expiresAt: "2999-01-01T00:00:00.000Z" }] });

describe("DownloadsSummary", () => {
  it("renders nothing without downloads", () => {
    const { container } = render(<I18nProvider><DownloadsSummary message={message({ status: "success" })} /></I18nProvider>);
    expect(container.firstChild).toBeNull();
  });

  it("shows the file chip and downloads with the original name", async () => {
    const blob = new Blob(["%PDF"]);
    download.fetchArtifact.mockResolvedValue(blob);
    render(<I18nProvider><DownloadsSummary message={withPdf} /></I18nProvider>);
    expect(screen.getByText("File untuk diunduh (1):")).toBeDefined();
    expect(screen.getByText("101 KB")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Unduh duluin-ojk-memo.pdf" }));
    await waitFor(() => expect(download.saveBlob).toHaveBeenCalledWith(blob, "duluin-ojk-memo.pdf"));
    expect(download.fetchArtifact).toHaveBeenCalledWith(URL_A);
  });

  it("opens a lightbox preview instead of a new tab and shows a readable error when the link expired", async () => {
    const createUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview-pdf");
    const revokeUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const { DownloadError } = await import("@/lib/viper/download");
    download.fetchArtifact.mockResolvedValueOnce(new Blob(["%PDF"])).mockRejectedValueOnce(new DownloadError("expired", 410));
    render(<I18nProvider><DownloadsSummary message={withPdf} /></I18nProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Lihat duluin-ojk-memo.pdf" }));
    expect(await screen.findByRole("dialog", { name: "Preview duluin-ojk-memo.pdf" })).toBeDefined();
    expect(download.previewBlob).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Tutup preview" }));
    expect(screen.queryByRole("dialog", { name: "Preview duluin-ojk-memo.pdf" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Unduh duluin-ojk-memo.pdf" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Tautan kedaluwarsa");
    expect(download.saveBlob).not.toHaveBeenCalled();
    expect(revokeUrlSpy).toHaveBeenCalledWith("blob:preview-pdf");
    createUrlSpy.mockRestore();
    revokeUrlSpy.mockRestore();
  });

  it("opens image download thumbnails inside ArtifactLightbox without calling previewBlob", async () => {
    const createUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:thumb-png");
    const revokeUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const imgBlob = new Blob(["png"], { type: "image/png" });
    download.fetchArtifact.mockResolvedValue(imgBlob);
    const withImage = message({
      downloads: [{ name: "desktop_1795718701166.png", path: "output/desktop_1795718701166.png", mime: "image/png", bytes: 207000, downloadUrl: "/files/ws-1/DDDDDDDDDDDDDDDDDDDDDDDDDDD/desktop.png" }],
    });
    render(<I18nProvider><DownloadsSummary message={withImage} /></I18nProvider>);
    const thumbBtn = await screen.findByTitle("Lihat desktop_1795718701166.png");
    fireEvent.click(thumbBtn);
    const dialog = await screen.findByRole("dialog", { name: "Preview desktop_1795718701166.png" });
    expect(dialog).toBeDefined();
    expect(download.previewBlob).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Perbesar" }));
    createUrlSpy.mockRestore();
    revokeUrlSpy.mockRestore();
  });

  it("renders distinct category badges for spreadsheet and image artifacts", async () => {
    const multiArtifacts = message({
      downloads: [
        { name: "laporan-keuangan.xlsx", path: "output/laporan-keuangan.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes: 245000, downloadUrl: "/files/ws-1/BBBBBBBBBBBBBBBBBBBBBBBBBBB/laporan-keuangan.xlsx" },
        { name: "chart-analisis.png", path: "output/chart-analisis.png", mime: "image/png", bytes: 54000, downloadUrl: "/files/ws-1/CCCCCCCCCCCCCCCCCCCCCCCCCCC/chart-analisis.png" },
      ],
    });
    render(<I18nProvider><DownloadsSummary message={multiArtifacts} /></I18nProvider>);
    expect(screen.getByText("File untuk diunduh (2):")).toBeDefined();
    expect(screen.getByText("XLSX")).toBeDefined();
    expect(screen.getByText("PNG")).toBeDefined();
    expect(screen.getByText("laporan-keuangan.xlsx")).toBeDefined();
    expect(screen.getByText("chart-analisis.png")).toBeDefined();
  });

  it("opens .md downloads in ArtifactLightbox with rendered Markdown and Raw toggle", async () => {
    const createUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview-md");
    const revokeUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const mdSource = "# Laporan Audit\n\nRingkasan **penting** untuk ditinjau.";
    download.fetchArtifact.mockResolvedValue(new Blob([mdSource], { type: "text/markdown; charset=utf-8" }));
    const fetchSpy = vi.stubGlobal("fetch", vi.fn(async () => new Response(mdSource, { status: 200 })));
    const withMd = message({
      downloads: [{
        name: "audit-report.md",
        path: "output/audit-report.md",
        mime: "text/markdown; charset=utf-8",
        bytes: 64,
        downloadUrl: "/files/ws-1/EEEEEEEEEEEEEEEEEEEEEEEEEEE/audit-report.md",
      }],
    });
    try {
      render(<I18nProvider><DownloadsSummary message={withMd} /></I18nProvider>);
      fireEvent.click(screen.getByRole("button", { name: "Lihat audit-report.md" }));
      expect(await screen.findByRole("dialog", { name: "Preview audit-report.md" })).toBeDefined();
      expect(await screen.findByRole("heading", { name: "Laporan Audit" })).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Raw" }));
      expect((await screen.findByText(/# Laporan Audit/)).textContent).toContain("Ringkasan **penting**");
      expect(download.previewBlob).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      void fetchSpy;
      createUrlSpy.mockRestore();
      revokeUrlSpy.mockRestore();
    }
  });
});
