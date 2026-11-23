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
});

describe("links", () => {
  it("only HTTPS Duluin links are clickable; other addresses stay plain text", () => {
    const { container } = render(<MarkdownRenderer content={"[Workin](https://launch.workin.duluin.com) [Daftar](https://workin.id/daftar) [Lama](http://duluin.com)"} />);
    const links = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(["https://launch.workin.duluin.com"]);
    expect(container.textContent).toContain("Daftar (https://workin.id/daftar)");
  });
});
