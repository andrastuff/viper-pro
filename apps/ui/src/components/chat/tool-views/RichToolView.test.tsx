import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import * as React from "react";
import { isRichTool, RichToolView } from "./RichToolView";
import { parseSearchMatches } from "@/lib/chat/search-matches";
import { I18nProvider } from "@/lib/i18n";
import type { ToolActivity } from "@/lib/chat/types";

afterEach(() => {
  cleanup();
});

function renderWithI18n(ui: React.ReactNode) {
  return render(<I18nProvider>{ui}</I18nProvider>);
}

describe("isRichTool", () => {
  it("classifies rich tools properly based on tool and structured data", () => {
    expect(isRichTool({ id: "1", name: "os_file_read", title: "Read", status: "succeeded", resultData: { content: "text" } })).toBe(true);
    expect(isRichTool({ id: "2", name: "os_file_read", title: "Read", status: "succeeded" })).toBe(false);
    expect(isRichTool({ id: "3", name: "os_grep", title: "Search", status: "succeeded", resultData: { matches: [] } })).toBe(true);
    expect(isRichTool({ id: "4", name: "os_system_stats", title: "Stats", status: "succeeded", resultData: {} })).toBe(true);
    expect(isRichTool({ id: "5", name: "python_execute", title: "Py", status: "succeeded", arguments: { code: "1+1" } })).toBe(true);
    // shown once under the answer (MessageItem), not again in the step
    expect(isRichTool({ id: "6", name: "browser_screenshot", title: "Screenshot", status: "succeeded" })).toBe(false);
    // shown once under the answer (MessageItem), not again in the step
    expect(isRichTool({ id: "7", name: "browser_login_handover", title: "Handover", status: "succeeded" })).toBe(false);
    expect(isRichTool({ id: "8", name: "os_shell_exec", title: "Shell", status: "succeeded" })).toBe(false);
    expect(isRichTool({ id: "9", name: "os_file_write", title: "Write", status: "succeeded" })).toBe(false);
  });
});

describe("RichToolView components", () => {
  it("renders file-read view with line numbers and copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    const tool: ToolActivity = {
      id: "t1",
      name: "os_file_read",
      title: "Read File",
      status: "succeeded",
      arguments: { path: "src/main.ts", startLine: 10 },
      resultData: { content: "const a = 1;\nconst b = 2;" },
    };

    renderWithI18n(<RichToolView tool={tool} />);
    expect(screen.getByText("src/main.ts:10-11")).toBeDefined();
    expect(screen.getByText("2 baris")).toBeDefined();
    expect(screen.getByText("const a = 1;")).toBeDefined();
    expect(screen.getByText("const b = 2;")).toBeDefined();

    const copyBtn = screen.getByRole("button", { name: "Salin" });
    fireEvent.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith("const a = 1;\nconst b = 2;");
  });

  it("renders search view with grouped files", () => {
    const tool: ToolActivity = {
      id: "t2",
      name: "os_grep",
      title: "Search Files",
      status: "succeeded",
      arguments: { pattern: "TODO" },
      resultData: {
        matches: [
          { file: "src/auth.ts", line: 12, text: "// TODO: implement refresh" },
          { file: "src/auth.ts", line: 45, text: "// TODO: validate token" },
          { file: "src/api.ts", line: 5, text: "// TODO: add timeout" },
        ],
      },
    };

    renderWithI18n(<RichToolView tool={tool} />);
    expect(screen.getByText("/ TODO /")).toBeDefined();
    expect(screen.getByText("3 kecocokan")).toBeDefined();
    expect(screen.getByText("src/auth.ts")).toBeDefined();
    expect(screen.getByText("src/api.ts")).toBeDefined();
    expect(screen.getByText("// TODO: implement refresh")).toBeDefined();
  });

  it("renders the grouped text layout of os_grep, for many files and for one", () => {
    const grouped = parseSearchMatches({ matches: "src/auth.ts\n12:  // TODO: a:b\n45:\n\nsrc/api.ts\n5:// TODO: c" });
    expect(grouped).toEqual([
      { file: "src/auth.ts", line: 12, text: "  // TODO: a:b" },
      { file: "src/auth.ts", line: 45, text: "" },
      { file: "src/api.ts", line: 5, text: "// TODO: c" },
    ]);
    expect(parseSearchMatches({ file: "/w/a.ts", matches: "3:x" })).toEqual([{ file: "/w/a.ts", line: 3, text: "x" }]);
    expect(parseSearchMatches({ matches: "" })).toEqual([]);

    const tool: ToolActivity = { id: "t2b", name: "os_grep", title: "Search Files", status: "succeeded",
      arguments: { pattern: "TODO" }, resultData: { matches: "src/api.ts\n5:// TODO: c" } };
    renderWithI18n(<RichToolView tool={tool} />);
    expect(screen.getByText("src/api.ts")).toBeDefined();
    expect(screen.getByText("// TODO: c")).toBeDefined();
  });

  it("renders system stats with memory and cpu", () => {
    const tool: ToolActivity = {
      id: "t3",
      name: "os_system_stats",
      title: "System Stats",
      status: "succeeded",
      resultData: {
        platform: "Windows 11 (26100)",
        memoryUsagePercent: 68,
        cpuCores: 8,
      },
    };

    renderWithI18n(<RichToolView tool={tool} />);
    expect(screen.getByText("Windows 11 (26100)")).toBeDefined();
    expect(screen.getByText("68%")).toBeDefined();
    expect(screen.getByText("8 core")).toBeDefined();
  });

  it("renders python view with code snippet", () => {
    const tool: ToolActivity = {
      id: "t4",
      name: "python_execute",
      title: "Execute Python",
      status: "succeeded",
      arguments: {
        code: "import pandas as pd\ndf = pd.read_csv('data.csv')\nprint(df.head())",
      },
    };

    renderWithI18n(<RichToolView tool={tool} />);
    expect(screen.getByText("Kode Python")).toBeDefined();
    expect(screen.getByText(/import pandas as pd/)).toBeDefined();
  });
});
