import { describe, it, expect, vi, afterEach } from "vitest";
import { render, waitFor, cleanup, screen } from "@testing-library/react";
import * as React from "react";
import { DocumentViewer } from "./DocumentViewer";

function serve(bytes: Uint8Array<ArrayBuffer>, type: string) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, blob: async () => new Blob([bytes], { type }) })));
  if (!URL.createObjectURL) Object.assign(URL, { createObjectURL: () => "blob:test", revokeObjectURL: () => {} });
}

describe("DocumentViewer media and binary files", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("plays an mp4 in a video element instead of dumping its bytes as text", async () => {
    serve(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), "video/mp4");
    const { container } = render(<DocumentViewer fileName="Summary.mp4" fileUrl="/api/x/Summary.mp4" />);
    await waitFor(() => expect(container.querySelector("video")).not.toBeNull());
    expect(container.querySelector("pre")).toBeNull();
  });

  it("plays audio files", async () => {
    serve(new Uint8Array([73, 68, 51, 0]), "audio/mpeg");
    const { container } = render(<DocumentViewer fileName="rapat.mp3" fileUrl="/api/x/rapat.mp3" />);
    await waitFor(() => expect(container.querySelector("audio")).not.toBeNull());
  });

  it("offers a download for an unknown binary file rather than mojibake", async () => {
    serve(new Uint8Array([80, 75, 3, 4, 0, 0, 1]), "application/octet-stream");
    const { container } = render(<DocumentViewer fileName="data.bin" fileUrl="/api/x/data.bin" />);
    await waitFor(() => expect(screen.getByText(/Pratinjau tidak tersedia/)).toBeTruthy());
    expect(container.querySelector("pre")).toBeNull();
  });
});
