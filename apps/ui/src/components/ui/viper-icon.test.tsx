import { readFileSync } from "node:fs";
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { ViperIcon } from "./viper-icon";

it("keeps the UI, browser tab and public Viper marks in sync", () => {
  const { container, unmount } = render(<ViperIcon size={16} fill="currentColor" />);
  const mark = container.querySelector("svg")!;
  expect(mark.getAttribute("width")).toBe("16");
  expect(mark.getAttribute("fill")).toBe("currentColor");
  const paths = (svg: Element) => Array.from(svg.querySelectorAll("path"), path => path.getAttribute("d"));
  expect(paths(mark)).toHaveLength(1);
  for (const file of ["src/app/icon.svg", "public/viper-ai.svg", "public/viper.svg", "public/icons/viper.svg"]) {
    const svg = new DOMParser().parseFromString(readFileSync(file, "utf8"), "image/svg+xml").documentElement;
    expect(svg.getAttribute("viewBox")).toBe(mark.getAttribute("viewBox"));
    expect(paths(svg)).toEqual(paths(mark));
  }
  unmount();
});
