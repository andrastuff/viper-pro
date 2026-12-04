import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { updatePrefs } from "@/lib/prefs";
import { parseChangelog } from "@/lib/changelog";
import { GET as getChangelogRoute } from "@/app/api/changelog/route";
import { ProfileMenu } from "./ProfileMenu";

beforeEach(() => {
  localStorage.clear();
  updatePrefs({ theme: "system", locale: "id", effort: "medium", approvalMode: "ask", delegation: "auto", pinned: [] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CHANGELOG and About menu modal", () => {
  it("parses Keep-a-Changelog releases starting from 1.0.0 Stable", () => {
    const releases = parseChangelog(`# Changelog
## [1.0.0] - 2026-12-03 (Stable)
### Added
- **About Modal:** Menampilkan versi dan changelog.
### Fixed
- **Python Check:** Menggunakan environment terkelola.
`);
    expect(releases).toHaveLength(1);
    expect(releases[0]?.version).toBe("1.0.0");
    expect(releases[0]?.date).toBe("2026-12-03");
    expect(releases[0]?.status).toBe("Stable");
    expect(releases[0]?.sections.map((s) => s.heading)).toEqual(["Added", "Fixed"]);
    expect(releases[0]?.sections[0]?.items[0]).toEqual({
      title: "About Modal",
      text: "Menampilkan versi dan changelog.",
    });
  });

  it("API route /api/changelog reads root CHANGELOG.md with latest 1.0.1 Stable release", async () => {
    const response = await getChangelogRoute();
    expect(response.status).toBe(200);
    const data = (await response.json()) as {
      latestVersion: string;
      latestStatus: string;
      source: string;
      releases: readonly { version: string; status?: string }[];
    };
    expect(data.source).toBe("file");
    expect(data.latestVersion).toBe("1.0.1");
    expect(data.latestStatus).toBe("Stable");
    expect(data.releases.map((release) => release.version)).toEqual(["1.0.1", "1.0.0"]);
  });

  it("opens About modal with changelog entries when clicking About in ProfileMenu dropdown", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : "";
      if (url.includes("/api/changelog")) {
        return new Response(JSON.stringify({
          latestVersion: "1.0.0",
          latestStatus: "Stable",
          source: "file",
          releases: [{
            version: "1.0.0",
            date: "2026-12-03",
            status: "Stable",
            sections: [{ heading: "Added", items: [{ title: "SQLite Default", text: "Berjalan mandiri tanpa PostgreSQL." }] }],
          }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ name: "ardia", email: "ardiandra45@gmail.com" }), { status: 200 });
    });

    render(
      <I18nProvider>
        <ProfileMenu onOpenSettings={() => undefined} />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Menu akun" }));
    const aboutItem = screen.getByRole("menuitem", { name: "About" });
    expect(aboutItem).toBeTruthy();

    fireEvent.click(aboutItem);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeTruthy();
    await waitFor(() => {
      expect(screen.getAllByText("v1.0.0").length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText("Stable").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/Berjalan mandiri tanpa PostgreSQL/)).toBeTruthy();
    });
  });
});
