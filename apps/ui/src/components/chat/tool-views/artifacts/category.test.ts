import { describe, expect, it } from "vitest";
import { getArtifactCategory } from "./types";

describe("artifact category", () => {
  it("uses the file extension, then the MIME type", () => {
    const of = (name: string, mime: string) => getArtifactCategory(mime, name).category;
    expect(of("chart.png", "image/png")).toBe("image");
    expect(of("clip.mp4", "video/mp4")).toBe("video");
    expect(of("song.mp3", "audio/mpeg")).toBe("audio");
    expect(of("report.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe("sheet");
    expect(of("memo.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe("doc");
    expect(of("targz-notes.txt", "text/plain")).toBe("code");
    expect(of("bundle", "application/zip")).toBe("archive");
    expect(of("data.bin", "application/octet-stream")).toBe("generic");
  });
});
