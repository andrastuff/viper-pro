import type { IncomingMessage } from "node:http";
import { createGunzip, createInflate, createBrotliDecompress } from "node:zlib";
export function readBody(response: IncomingMessage, limit: number): Promise<Buffer> {
  const encoding = String(response.headers['content-encoding'] ?? "identity").toLowerCase();
  const decoder = decoderFor(encoding);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let raw = 0, decoded = 0;
    const fail = (error: Error) => { reject(error); decoder?.destroy(); response.destroy(); };
    response.on("data", (chunk: Buffer) => { raw += chunk.length; if (raw > limit) fail(new Error("HTTP response exceeds size limit")); });
    response.once("error", fail); response.once("aborted", () => fail(new Error("HTTP response was aborted")));
    const stream = decoder ? response.pipe(decoder) : response;
    if (decoder) decoder.once("error", fail);
    stream.on("data", (chunk: Buffer) => {
      decoded += chunk.length;
      if (decoded > limit) fail(new Error("HTTP response exceeds size limit")); else chunks.push(chunk);
    });
    stream.once("end", () => resolve(Buffer.concat(chunks)));
  });
}
function decoderFor(encoding: string) {
  if (encoding === "gzip") return createGunzip();
  if (encoding === "deflate") return createInflate();
  if (encoding === "br") return createBrotliDecompress();
  if (encoding !== "identity") throw new Error("Unsupported HTTP content encoding");
  return undefined;
}
