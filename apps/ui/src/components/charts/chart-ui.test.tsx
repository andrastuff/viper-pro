import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { parseChart } from "@/lib/charts/parse";
import { ChartCard } from "./ChartCard";
import { MarkdownRenderer } from "../chat/MarkdownRenderer";
afterEach(cleanup);
it("renders typed data as SVG, exposes a table and keyboard range without executable HTML", () => {
  const spec = parseChart({ kind: "viper_chart_v1", chartType: "line", title: "<script>bad()</script>", labels: ["A", "B"], series: [{ name: "Value", values: [1, 4] }] });
  render(<ChartCard spec={spec!} />); expect(document.querySelector("script")).toBeNull(); expect(screen.getByRole("img")).toBeTruthy();
  fireEvent.change(screen.getByRole("slider"), { target: { value: 1 } });
  fireEvent.click(screen.getByRole("button", { name: /Tabel|Table/ })); expect(screen.getByRole("table").textContent).toContain("4");
});
it("HTML previews are opt-in, sandboxed without scripts, and cannot fetch arbitrary chart URLs", () => {
  render(<MarkdownRenderer content={'```html\n<script>fetch("https://evil.invalid")</script><b>Hi</b>\n```\n![fake](http://127.0.0.1:4401/charts/fake.png)'} />);
  expect(document.querySelector("iframe")).toBeNull(); expect(document.querySelector("img")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  const frame = screen.getByTitle("Static preview"); expect(frame.getAttribute("sandbox")).toBe(""); expect(frame.getAttribute("srcdoc")).toContain("default-src 'none'");
});
