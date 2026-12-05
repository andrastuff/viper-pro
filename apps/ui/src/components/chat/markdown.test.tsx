import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MarkdownRenderer } from "./MarkdownRenderer";

afterEach(cleanup);

describe("MarkdownRenderer", () => {
  it("keeps a numbered list together across blank lines and renders --- as a rule", () => {
    const { container } = render(<MarkdownRenderer content={"Manfaat:\n\n1. **Produktif**\n\n2. Seimbang\n\n3. Lancar\n\n---\n\nSelesai"} />);
    const lists = container.querySelectorAll("ol");
    expect(lists.length).toBe(1);
    expect(lists[0]!.querySelectorAll("li").length).toBe(3);
    expect(container.querySelector("strong")?.textContent).toBe("Produktif");
    expect(container.querySelector("hr")).not.toBeNull();
  });

  it("continues numbering when a list is interrupted by text", () => {
    const { container } = render(<MarkdownRenderer content={"1. Satu\n\nCatatan\n\n2. Dua"} />);
    expect([...container.querySelectorAll("ol")].map((list) => list.getAttribute("start"))).toEqual(["1", "2"]);
  });

  it("renders code blocks with language header, copy button, and highlighted tokens", () => {
    const { getByRole, container } = render(
      <MarkdownRenderer content={"```ts\nconst ok = true;\n```"} />,
    );
    expect(container.textContent).toContain("ts");
    expect(getByRole("button", { name: "Salin kode" })).toBeTruthy();
    expect(container.querySelector("pre code span")?.textContent).toBe("const");
  });

  it("renders callouts, blockquotes, task checklists, details, and status/file pills", () => {
    const md = [
      "> [!WARNING]",
      "> Hati-hati saat migrasi.",
      "",
      "> Kutipan biasa",
      "",
      "- [x] Selesai",
      "- [ ] Belum",
      "",
      "Status `PASSED` pada `src/app/page.tsx`.",
      "",
      "<details>",
      "<summary>Log Lengkap</summary>",
      "Baris detail",
      "</details>",
    ].join("\n");
    const { container, getByLabelText } = render(<MarkdownRenderer content={md} />);
    expect(container.textContent).toContain("Peringatan");
    expect(container.textContent).toContain("Hati-hati saat migrasi.");
    expect(container.querySelector("blockquote")?.textContent).toContain("Kutipan biasa");
    expect(getByLabelText("Selesai")).toBeTruthy();
    expect(getByLabelText("Belum selesai")).toBeTruthy();
    expect(container.querySelector("details summary")?.textContent).toContain("Log Lengkap");
    expect(container.querySelectorAll("code").length).toBe(2);
  });

  it("renders valid ```chart blocks as interactive ChartCard and falls back cleanly on invalid JSON", () => {
    const validChart = [
      "```chart",
      JSON.stringify({
        chartType: "bar",
        title: "Performa Qwen vs Opus",
        labels: ["Qwen", "Opus"],
        series: [{ name: "Skor", values: [88, 96] }],
      }),
      "```",
    ].join("\n");
    const { container, getByRole } = render(<MarkdownRenderer content={validChart} />);
    expect(getByRole("region", { name: "Performa Qwen vs Opus" })).toBeTruthy();
    expect(container.querySelector("svg")).not.toBeNull();

    const invalidChart = "```chart\n{incomplete\n```";
    const fallback = render(<MarkdownRenderer content={invalidChart} />);
    expect(fallback.container.textContent).toContain("{incomplete");
    expect(fallback.container.querySelector("pre")).not.toBeNull();
  });

  it("renders ```mermaid blocks gracefully", () => {
    const { container } = render(<MarkdownRenderer content={"```mermaid\nflowchart LR\nA-->B\n```"} />);
    expect(container.textContent).toContain("mermaid");
    expect(container.textContent).toContain("A-->B");
  });
});

describe("links", () => {
  it("only HTTPS Duluin links are clickable; other addresses stay plain text", () => {
    const { container } = render(<MarkdownRenderer content={"[Workin](https://launch.workin.duluin.com) [Daftar](https://workin.id/daftar) [Lama](http://duluin.com)"} />);
    const links = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(["https://launch.workin.duluin.com"]);
    expect(container.textContent).toContain("Daftar (https://workin.id/daftar)");
  });
});
