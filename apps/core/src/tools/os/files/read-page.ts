import type { FileReadResult, FileReadWindow } from "../types.js";

export type FileReadPage = Pick<FileReadResult,
  "content" | "startLine" | "endLine" | "startColumn" | "lineNumbers" | "sha256" | "nextRead">;

function continuation(page: FileReadPage, startLine: number, startColumn?: number): FileReadWindow {
  const endLine = page.nextRead?.endLine ?? page.endLine;
  return { startLine, endLine, ...(startColumn === undefined ? {} : { startColumn }),
    ...(page.sha256 === undefined ? {} : { expectedSha256: page.sha256 }),
    ...(page.lineNumbers === false ? { lineNumbers: false } : {}) };
}

/** Prefer whole lines. If the first line alone exceeds the limit, preserve the offset into it. */
export function clipFileRead(page: FileReadPage, prefix: string) {
  const boundary = page.content[prefix.length] === "\n" ? prefix.length : prefix.lastIndexOf("\n");
  if (boundary >= 0) {
    const content = prefix.slice(0, boundary);
    const endLine = page.startLine + content.split("\n").length - 1;
    const nextStartLine = endLine + 1;
    return { content, endLine, truncated: true, nextStartLine, nextRead: continuation(page, nextStartLine) };
  }
  const labelLength = page.lineNumbers === false ? 0 : `${page.startLine}| `.length;
  const units = prefix.length - labelLength;
  if (units <= 0) return undefined;
  const endLine = page.startLine;
  const nextRead = continuation(page, endLine, (page.startColumn ?? 1) + units);
  return { content: prefix, endLine, truncated: true, nextStartLine: endLine, nextRead };
}
