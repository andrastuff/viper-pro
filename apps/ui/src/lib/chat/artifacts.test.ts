import { describe, expect, it } from "vitest";
import { extractConversationArtifacts } from "./artifacts";
import type { ChatMessage } from "./types";

describe("extractConversationArtifacts", () => {
  it("returns empty array for empty conversation or user messages only", () => {
    const messages: ChatMessage[] = [
      { id: "u1", role: "user", text: "hi", createdAt: 1, streaming: false, tools: [] },
    ];
    expect(extractConversationArtifacts(messages)).toEqual([]);
  });

  it("extracts and deduplicates file changes", () => {
    const messages: ChatMessage[] = [
      {
        id: "m1",
        role: "assistant",
        text: "step 1",
        createdAt: 1,
        streaming: false,
        tools: [
          { id: "t1", name: "os_file_write", title: "Write", status: "succeeded", arguments: { path: "src/a.ts", content: "const a = 1;" } },
        ],
      },
      {
        id: "m2",
        role: "assistant",
        text: "step 2",
        createdAt: 2,
        streaming: false,
        tools: [
          { id: "t2", name: "os_file_edit", title: "Edit", status: "succeeded", arguments: { path: "src/a.ts", target: "1", replacement: "2" } },
          { id: "t3", name: "os_file_write", title: "Write 2", status: "succeeded", arguments: { path: "src/b.ts", content: "const b = 1;" } },
        ],
      },
    ];

    const artifacts = extractConversationArtifacts(messages);
    const files = artifacts.filter((a) => a.kind === "file");
    expect(files).toHaveLength(2); // a.ts and b.ts (a.ts deduplicated)
    const aItem = files.find((f) => f.title === "src/a.ts");
    expect(aItem?.toolId).toBe("t2"); // latest edit wins
  });

  it("extracts charts and jobs", () => {
    const messages: ChatMessage[] = [
      {
        id: "m1",
        role: "assistant",
        text: "Here is the chart and job",
        createdAt: 1,
        streaming: false,
        charts: [
          {
            id: "c1",
            spec: {
              kind: "viper_chart_v1",
              chartType: "bar",
              title: "Monthly Sales",
              labels: ["Jan"],
              series: [{ name: "Sales", values: [100] }],
            },
          },
        ],
        tools: [
          {
            id: "j1",
            name: "job_build",
            title: "Build App",
            status: "running",
            arguments: { command: "npm run build" },
            result: "PROGRESS 50%",
          },
        ],
      },
    ];

    const artifacts = extractConversationArtifacts(messages);
    expect(artifacts.some((a) => a.kind === "chart" && a.title === "Monthly Sales")).toBe(true);
    expect(artifacts.some((a) => a.kind === "job" && a.title === "Build App")).toBe(true);
  });

  it("extracts downloadable files and screenshots", () => {
    const messages: ChatMessage[] = [
      {
        id: "m1",
        role: "assistant",
        text: "Berikut filenya",
        createdAt: 1,
        streaming: false,
        tools: [
          {
            id: "t_dl",
            name: "artifact_publish",
            title: "Publish",
            status: "succeeded",
            resultData: {
              downloads: [
                {
                  name: "berita_detik.png",
                  path: "output/berita_detik.png",
                  mime: "image/png",
                  bytes: 796672,
                  downloadUrl: "/files/dl/123456789012345678901234567/berita_detik.png",
                },
                {
                  name: "laporan.pdf",
                  path: "output/laporan.pdf",
                  mime: "application/pdf",
                  bytes: 1048576,
                  downloadUrl: "/files/dl/123456789012345678901234567/laporan.pdf",
                },
              ],
            },
          },
        ],
      },
    ];

    const artifacts = extractConversationArtifacts(messages);
    expect(artifacts.some((a) => a.title === "berita_detik.png" && a.kind === "image")).toBe(true);
    expect(artifacts.some((a) => a.title === "laporan.pdf" && a.kind === "file")).toBe(true);
  });
});
