import { afterEach, describe, expect, it } from "vitest";
import { LIMITS, pageSnapshot, safeUrl } from "./page-snapshot";

afterEach(() => { document.body.innerHTML = ""; document.title = ""; window.getSelection()?.removeAllRanges(); });

function page(html: string, title = "Daftar Karyawan") {
  document.title = title;
  document.body.innerHTML = html;
}

describe("page snapshot (read_page)", () => {
  it("reads headings, text and tables of the main area; never input values, passwords or ignored areas", () => {
    page(`
      <nav>Menu Workin</nav>
      <main>
        <h1>Kehadiran Hari Ini</h1>
        <p>Ringkasan tim CS.</p>
        <table><thead><tr><th>Nama</th><th>Status</th></tr></thead>
          <tbody><tr><td>Ardi</td><td>Hadir</td></tr><tr><td>Agus</td><td>Terlambat</td></tr></tbody></table>
        <label for="note">Catatan</label><input id="note" value="rahasia ketikan">
        <label>Kata sandi <input type="password" value="hunter2"></label>
        <textarea>draft pribadi</textarea>
        <div data-viper-ignore><p>Gaji: Rp 12.000.000</p></div>
        <div hidden>tersembunyi</div>
        <div contenteditable="true">sedang diedit</div>
        <script>var secret = 1</script>
      </main>
      <aside id="viper-panel">Viper panel text</aside>`);
    const snapshot = pageSnapshot(document, window);
    const all = JSON.stringify(snapshot);
    expect(snapshot.title).toBe("Daftar Karyawan");
    expect(snapshot.headings).toEqual(["Kehadiran Hari Ini"]);
    expect(snapshot.text).toContain("Ringkasan tim CS.");
    expect(snapshot.text).not.toContain("Menu Workin");
    expect(snapshot.tables).toEqual([{ headers: ["Nama", "Status"], rows: [["Ardi", "Hadir"], ["Agus", "Terlambat"]], truncated: false }]);
    expect(snapshot.fields.map((field) => [field.label, field.type])).toEqual([["Catatan", "input"], ["Kata sandi", "password"], ["", "textarea"]].filter(([label]) => label));
    for (const secret of ["rahasia ketikan", "hunter2", "draft pribadi", "12.000.000", "tersembunyi", "sedang diedit", "var secret", "Viper panel text"]) {
      expect(all).not.toContain(secret);
    }
    expect(snapshot.ignoredAreas).toBe(1);
  });

  it("caps text, rows and cells; focus narrows what is sent", () => {
    const rows = Array.from({ length: 80 }, (_, i) => `<tr><td>${"x".repeat(300)}</td><td>${i}</td></tr>`).join("");
    page(`<main><p>${"kata ".repeat(5000)}</p><table><tr><th>A</th><th>B</th></tr>${rows}</table><form><label>Nama <input></label></form></main>`);
    const full = pageSnapshot(document, window);
    expect(full.text.length).toBeLessThanOrEqual(LIMITS.text);
    expect(full.truncated).toBe(true);
    const table = pageSnapshot(document, window, "table");
    expect(table.text).toBe("");
    expect(table.tables[0]?.rows.length).toBe(LIMITS.rows);
    expect(table.tables[0]?.truncated).toBe(true);
    expect(table.tables[0]?.rows[0]?.[0]?.length).toBeLessThanOrEqual(LIMITS.cell);
    const form = pageSnapshot(document, window, "form");
    expect(form.tables).toEqual([]);
    expect(form.fields.map((field) => field.label)).toEqual(["Nama"]);
  });

  it("includes the user's selection (unless inside an ignored area) and host context", () => {
    page(`<main><p id="a">Agus terlambat 3 kali minggu ini.</p><div data-viper-ignore><p id="b">NIK 3201</p></div></main>`);
    const range = document.createRange();
    range.selectNodeContents(document.getElementById("a")!);
    window.getSelection()!.addRange(range);
    expect(pageSnapshot(document, window, "selection", { page: "attendance" })).toMatchObject({
      selection: "Agus terlambat 3 kali minggu ini.", text: "", context: { page: "attendance" } });
    window.getSelection()!.removeAllRanges();
    const ignored = document.createRange();
    ignored.selectNodeContents(document.getElementById("b")!);
    window.getSelection()!.addRange(ignored);
    expect(pageSnapshot(document, window, "selection").selection).toBeUndefined();
  });

  it("removes credentials from the URL", () => {
    expect(safeUrl("https://app.duluin.com/employees?page=2&token=abc&reset_code=9#secret")).toBe("https://app.duluin.com/employees?page=2");
  });
});

describe("answerPageRead", () => {
  it("answers only when the host opted in; bad requests are ignored", async () => {
    const { answerPageRead } = await import("./page-snapshot");
    page("<main><p>Halo</p></main>");
    const sent: [string, unknown][] = [];
    const post = (type: string, payload: unknown) => { sent.push([type, payload]); };
    answerPageRead({ requestId: "r1", focus: "page" }, false, {}, post);
    answerPageRead({ requestId: 42 }, true, {}, post);
    answerPageRead({ requestId: "r2", focus: "nonsense" }, true, { page: "home" }, post);
    expect(sent[0]).toEqual(["page-snapshot", { requestId: "r1", error: "not_allowed" }]);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.[1]).toMatchObject({ requestId: "r2", snapshot: { text: "Halo", context: { page: "home" } } });
  });
});
