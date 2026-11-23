import { describe, expect, it } from "vitest";
import type { ToolActivity } from "@/lib/chat/types";
import { extractScreenshotData } from "./types";

const tool = (name: string, args: Record<string, unknown>, resultData?: Record<string, unknown>) =>
  ({ id: name, name, title: name, status: "succeeded", arguments: args, resultData }) as unknown as ToolActivity;

describe("screenshot cards", () => {
  it("file tools with a path are not screenshots (they showed empty 'Preparing screenshot' cards)", () => {
    for (const name of ["os_file_write", "os_file_edit", "os_file_read", "os_directory_list"]) {
      expect(extractScreenshotData(tool(name, { path: "apps/core/src/x.ts" }, { path: "apps/core/src/x.ts" }))).toBeNull();
    }
  });
  it("browser screenshot tools still are", () => {
    expect(extractScreenshotData(tool("browser_screenshot", { url: "https://example.com" }, { path: "output/browser/a.png" }))?.path).toBe("output/browser/a.png");
    expect(extractScreenshotData(tool("browser_session_screenshot", {}))).not.toBeNull();
  });
});
