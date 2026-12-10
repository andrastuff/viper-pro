import { describe, expect, it, vi } from "vitest";
import { canPreview, extractMessageDownloads, fileTypeLabel, formatBytes, isExpired } from "./downloads";

it("previews JSON and text by MIME type or filename, including older generic MIME values", () => {
  const base = { toolId: "t", path: "file", bytes: 0, downloadUrl: "/files/a/b/file" };
  expect(canPreview({ ...base, name: "report.JSON", mime: "application/octet-stream" })).toBe(true);
  expect(canPreview({ ...base, name: "report.txt", mime: "application/octet-stream" })).toBe(true);
  expect(canPreview({ ...base, name: "report", mime: "application/json; charset=utf-8" })).toBe(true);
  expect(canPreview({ ...base, name: "report", mime: "text/plain" })).toBe(true);
  expect(canPreview({ ...base, name: "report.bin", mime: "application/octet-stream" })).toBe(false);
});
import { DownloadError, fetchArtifact } from "@/lib/viper/download";
import type { ToolActivity } from "./types";

const URL_A = "/files/ws-1/AAAAAAAAAAAAAAAAAAAAAAAAAAA/docs/memo.pdf";
const URL_B = "/files/ws-1/BBBBBBBBBBBBBBBBBBBBBBBBBBB/docs/data.xlsx";
const entry = (downloadUrl: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ name, path: `output/docs/${name}`, mime: "application/pdf", bytes: 103637, downloadUrl, expiresAt: "2999-01-01T00:00:00.000Z", ...extra });
const tool = (id: string, resultData: unknown, status: ToolActivity["status"] = "succeeded"): ToolActivity =>
  ({ id, name: "skill_execute", title: "Skill", status, resultData });

describe("extractMessageDownloads", () => {
  it("reads downloads[] at top level and in structuredContent, dedupes by URL", () => {
    const items = extractMessageDownloads([
      tool("t1", { kind: "viper_skill_result_v1", downloads: [entry(URL_A, "memo.pdf")] }),
      tool("t2", { structuredContent: { downloads: [entry(URL_B, "data.xlsx", { mime: "application/vnd.ms-excel" }), entry(URL_A, "memo.pdf")] } }),
    ]);
    expect(items.map((item) => item.name)).toEqual(["memo.pdf", "data.xlsx"]);
    expect(items[0]!.toolId).toBe("t2");
  });

  it("ignores failed tools and entries that are not Pro /files links", () => {
    const items = extractMessageDownloads([
      tool("t1", { downloads: [entry(URL_A, "memo.pdf")] }, "failed"),
      tool("t2", { downloads: [
        entry("https://evil.example/files/x", "evil.pdf"),
        entry("/files/ws-1/short/docs/a.pdf", "a.pdf"),
        entry("/api/v1/runs", "runs.pdf"),
        { name: 1, downloadUrl: URL_B },
        "nope",
      ] }),
      tool("t3", "plain text result"),
    ]);
    expect(items).toEqual([]);
  });
});

describe("download helpers", () => {
  it("formats sizes, labels, expiry and preview support", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(103637)).toBe("101 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(fileTypeLabel("duluin-ojk-memo.pdf")).toBe("PDF");
    expect(fileTypeLabel("README")).toBe("FILE");
    const [item] = extractMessageDownloads([tool("t", { downloads: [entry(URL_A, "memo.pdf", { expiresAt: "2000-01-01T00:00:00.000Z" })] })]);
    expect(isExpired(item!)).toBe(true);
    expect(canPreview(item!)).toBe(true);
    const [md] = extractMessageDownloads([tool("tm", { downloads: [entry("/files/ws-1/AAAAAAAAAAAAAAAAAAAAAAAAAAA/docs/notes.md", "notes.md", { mime: "text/markdown; charset=utf-8" })] })]);
    expect(canPreview(md!)).toBe(true);
    expect(fileTypeLabel("notes.md")).toBe("MD");
  });
});

describe("fetchArtifact", () => {
  it("sends the token as Bearer to /viper-api and never in the URL", async () => {
    const fetchMock = vi.fn(async () => new Response("pdf-bytes", { status: 200 }));
    const blob = await fetchArtifact(URL_A, { getToken: () => "tok", fetch: fetchMock as unknown as typeof fetch });
    expect(await blob.text()).toBe("pdf-bytes");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/viper-api${URL_A}`);
    expect(url).not.toContain("tok");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer tok");
  });

  it("maps status codes and refuses foreign URLs or missing login without a request", async () => {
    const reason = async (promise: Promise<unknown>) => promise.then(() => "ok", (error: unknown) => (error as DownloadError).reason);
    const respond = (status: number) => vi.fn(async () => new Response("{}", { status })) as unknown as typeof fetch;
    expect(await reason(fetchArtifact(URL_A, { getToken: () => "t", fetch: respond(401) }))).toBe("login");
    expect(await reason(fetchArtifact(URL_A, { getToken: () => "t", fetch: respond(410) }))).toBe("expired");
    expect(await reason(fetchArtifact(URL_A, { getToken: () => "t", fetch: respond(404) }))).toBe("missing");
    expect(await reason(fetchArtifact(URL_A, { getToken: () => "t", fetch: respond(500) }))).toBe("network");
    const never = vi.fn();
    expect(await reason(fetchArtifact("https://evil.example/x", { getToken: () => "t", fetch: never as unknown as typeof fetch }))).toBe("invalid");
    expect(await reason(fetchArtifact(URL_A, { getToken: () => null, fetch: never as unknown as typeof fetch }))).toBe("login");
    expect(never).not.toHaveBeenCalled();
  });
});
