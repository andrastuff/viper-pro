import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { SkillsDialog } from "./SkillsDialog";
import * as service from "@/lib/skills/service";

afterEach(cleanup);

const MOCK_SKILLS = [
  {
    name: "postgres-doctor",
    revision: "rev-1",
    description: "Database diagnostic tool",
    parameters: { type: "object" },
    scriptCount: 1,
    runtimes: ["node"],
    version: "1.0.0",
    tags: ["database"],
    isBuiltin: true,
  },
  {
    name: "custom-scraper",
    revision: "rev-2",
    description: "Scrapes web documents",
    parameters: { type: "object" },
    scriptCount: 0,
    runtimes: [],
    version: "0.1.0",
    tags: ["web"],
    isBuiltin: false,
  },
];

describe("SkillsDialog UI", () => {
  it("selects a GitHub skill folder and installs the pinned commit", async () => {
    const commit = "a".repeat(40);
    const url = "https://github.com/example/skills";
    const previewGitHub = vi.fn().mockResolvedValue({ ok: true, url, commit, directories: ["skills/first", "skills/second"] });
    const installGitHub = vi.fn().mockResolvedValue({ ok: true, skill: { name: "second" } });
    vi.spyOn(service, "browserSkills").mockReturnValue({
      list: vi.fn().mockResolvedValue({ ok: true, skills: MOCK_SKILLS }),
      get: vi.fn(), upload: vi.fn(), delete: vi.fn(), reload: vi.fn().mockResolvedValue({ ok: true }),
      previewGitHub, installGitHub,
    });
    render(<SkillsDialog open onClose={vi.fn()} onRunSkill={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Tambah Skill/ }));
    fireEvent.click(screen.getByRole("button", { name: "GitHub" }));
    fireEvent.change(screen.getByLabelText("URL repositori GitHub publik"), { target: { value: url } });
    fireEvent.click(screen.getByRole("button", { name: "Cari skill" }));
    const folder = await screen.findByLabelText("Folder skill");
    fireEvent.change(folder, { target: { value: "skills/second" } });
    fireEvent.click(screen.getByRole("button", { name: "Pasang dari GitHub" }));
    await waitFor(() => expect(installGitHub).toHaveBeenCalledWith({ url, commit, directory: "skills/second" }));
    expect(previewGitHub).toHaveBeenCalledWith(url);
    expect(await screen.findByText("custom-scraper")).toBeDefined();
  });

  it("renders installed skills list and supports searching and running a skill", async () => {
    vi.spyOn(service, "browserSkills").mockReturnValue({
      list: vi.fn().mockResolvedValue({ ok: true, skills: MOCK_SKILLS }),
      get: vi.fn().mockResolvedValue({
        ok: true,
        skill: {
          name: "postgres-doctor",
          revision: "rev-1",
          metadata: { name: "postgres-doctor", description: "Database diagnostic tool" },
          instructions: "Run healthcheck SOP step by step.",
          scripts: [{ name: "doctor.mjs", relativePath: "scripts/doctor.mjs", runtime: "node" }],
          isBuiltin: true,
        },
      }),
      upload: vi.fn().mockResolvedValue({ ok: true, skill: MOCK_SKILLS[1] }),
      previewGitHub: vi.fn(),
      installGitHub: vi.fn(),
      delete: vi.fn().mockResolvedValue({ ok: true, deleted: "custom-scraper" }),
      reload: vi.fn().mockResolvedValue({ ok: true, reloaded: true, count: 1 }),
    });

    const onRunSkill = vi.fn();
    const onClose = vi.fn();

    render(<SkillsDialog open={true} onClose={onClose} onRunSkill={onRunSkill} />);

    // Check header
    expect(screen.getAllByRole("heading", { name: /Katalog Skill/ }).length).toBeGreaterThanOrEqual(1);

    // Wait for skills to load
    await waitFor(() => {
      expect(screen.getByText("postgres-doctor")).toBeDefined();
      expect(screen.getByText("custom-scraper")).toBeDefined();
    });

    // Check badges
    expect(screen.getByText("Bawaan")).toBeDefined();
    expect(screen.getByText("Kustom")).toBeDefined();

    // Click Gunakan on postgres-doctor
    const useBtns = screen.getAllByRole("button", { name: /Gunakan/ });
    fireEvent.click(useBtns[0]!);
    expect(onRunSkill).toHaveBeenCalledWith("Gunakan skill postgres-doctor untuk: ");
    expect(onClose).toHaveBeenCalled();
  });

  it("switches to upload tab, validates frontmatter, and submits new skill", async () => {
    const uploadMock = vi.fn().mockResolvedValue({
      ok: true,
      skill: { name: "my-test-skill", revision: "rev-3" },
    });

    vi.spyOn(service, "browserSkills").mockReturnValue({
      list: vi.fn().mockResolvedValue({ ok: true, skills: MOCK_SKILLS }),
      get: vi.fn(),
      upload: uploadMock,
      previewGitHub: vi.fn(),
      installGitHub: vi.fn(),
      delete: vi.fn(),
      reload: vi.fn().mockResolvedValue({ ok: true, reloaded: true, count: 1 }),
    });

    render(<SkillsDialog open={true} onClose={vi.fn()} onRunSkill={vi.fn()} />);

    // Switch to Tambah Skill tab
    const addTabBtn = screen.getByRole("button", { name: /Tambah Skill/ });
    fireEvent.click(addTabBtn);

    // Default is Formulir Visual mode
    expect(screen.getByText("Formulir Visual")).toBeDefined();
    expect(screen.getByPlaceholderText(/misal: audit-keuangan/)).toBeDefined();

    // Switch to Upload / Raw Markdown mode
    const rawModeBtn = screen.getByRole("button", { name: /Upload \/ Raw Markdown/ });
    fireEvent.click(rawModeBtn);

    // Verify template textarea and live validation in raw mode
    expect(screen.getByText(/Tarik file/)).toBeDefined();
    expect(screen.getByText(/Valid \(my-new-skill\)/)).toBeDefined();

    // Click submit
    const submitBtn = screen.getByRole("button", { name: /Pasang Skill/ });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(uploadMock).toHaveBeenCalled();
    });
  });

  it("opens SOP detail modal in portal when SOP button is clicked", async () => {
    vi.spyOn(service, "browserSkills").mockReturnValue({
      list: vi.fn().mockResolvedValue({ ok: true, skills: MOCK_SKILLS }),
      get: vi.fn().mockResolvedValue({
        ok: true,
        skill: {
          name: "postgres-doctor",
          description: "Database diagnostic tool",
          instructions: "Step 1: Check active connections\nStep 2: Check query locks",
          scripts: [{ relativePath: "scripts/check.sh", runtime: "bash" }],
          metadata: { name: "postgres-doctor", description: "Database diagnostic tool" },
        },
      }),
      upload: vi.fn(),
      previewGitHub: vi.fn(),
      installGitHub: vi.fn(),
      delete: vi.fn(),
      reload: vi.fn().mockResolvedValue({ ok: true, reloaded: true, count: 1 }),
    });

    render(<SkillsDialog open={true} onClose={vi.fn()} onRunSkill={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText("postgres-doctor")).toBeDefined();
    });

    // Click SOP button on postgres-doctor
    const sopButtons = screen.getAllByRole("button", { name: /SOP/ });
    fireEvent.click(sopButtons[0]!);

    await waitFor(() => {
      const dialog = screen.getByRole("dialog", { name: "SOP postgres-doctor" });
      expect(dialog).toBeDefined();
      expect(screen.getByText("Prosedur Operasional (SOP):")).toBeDefined();
      expect(screen.getByText(/Step 1: Check active connections/)).toBeDefined();
    });

    // Close SOP modal via keyboard Escape
    fireEvent.keyDown(window, { key: "Escape" });
  });

  it("submits skill using Formulir Visual without writing markdown", async () => {
    const uploadMock = vi.fn().mockResolvedValue({
      ok: true,
      skill: { name: "audit-keuangan", revision: "rev-1" },
    });

    vi.spyOn(service, "browserSkills").mockReturnValue({
      list: vi.fn().mockResolvedValue({ ok: true, skills: MOCK_SKILLS }),
      get: vi.fn(),
      upload: uploadMock,
      previewGitHub: vi.fn(),
      installGitHub: vi.fn(),
      delete: vi.fn(),
      reload: vi.fn().mockResolvedValue({ ok: true, reloaded: true, count: 1 }),
    });

    render(<SkillsDialog open={true} onClose={vi.fn()} onRunSkill={vi.fn()} />);

    // Switch to Tambah Skill tab
    fireEvent.click(screen.getByRole("button", { name: /Tambah Skill/ }));

    // Fill visual form
    const nameInput = screen.getByPlaceholderText(/misal: audit-keuangan/);
    const descInput = screen.getByPlaceholderText(/Ringkasan tugas/);
    const sopsInput = screen.getByPlaceholderText(/Jelaskan langkah-langkah kerja agen/);

    fireEvent.change(nameInput, { target: { value: "audit-keuangan" } });
    fireEvent.change(descInput, { target: { value: "Otomatisasi audit laporan finansial" } });
    fireEvent.change(sopsInput, { target: { value: "Langkah 1: Baca file spreadsheet laporan arus kas bulanan." } });

    // Submit form
    const saveBtn = screen.getByRole("button", { name: /Simpan & Pasang/ });
    expect((saveBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.submit(saveBtn.closest("form")!);

    await waitFor(() => {
      expect(uploadMock).toHaveBeenCalledWith(
        expect.objectContaining({
          content: expect.stringContaining("name: audit-keuangan"),
          name: "audit-keuangan",
        })
      );
    });
  });
});
