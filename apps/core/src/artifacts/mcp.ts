import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { toolFailure } from "../server/tool-errors.js";
import { OutsideOutputError, type PublishedArtifact } from "./links.js";

export type ArtifactPublisher = (relPath: string) => Promise<PublishedArtifact>;

const LEFT_IN_PLACE = "Nothing was published: the file(s) are in the workspace but outside output/. If the user named that folder, they are already delivered there. If the user wants a download, copy them to output/ and publish the copy. Do not mention an attachment.";

/** Generic publisher for files produced outside skills (managed Python, jobs, shell). */
export function registerArtifactTools(server: McpServer, publish: ArtifactPublisher) {
  server.registerTool("artifact_publish", {
    description: "Make files inside the workspace output/ folder downloadable for the user. Returns downloadUrl per file; the chat UI shows them as download attachments under your answer (login required). In your answer just name the file and point to the attachment; do not write downloadUrl as a Markdown link and never show local paths.",
    inputSchema: z.object({ paths: z.array(z.string().min(1).max(1024)).min(1).max(20) }).strict(),
    annotations: { readOnlyHint: true },
  }, async args => {
    try {
      const downloads: PublishedArtifact[] = [], errors: { path: string; error: string }[] = [];
      let outside = 0;
      for (const item of args.paths) {
        try { downloads.push(await publish(item)); }
        catch (error) { if (error instanceof OutsideOutputError) outside++; errors.push({ path: item, error: error instanceof Error ? error.message.slice(0, 160) : "not downloadable" }); }
      }
      // 2026-12-24 bench: a correct run ended partial because its last call tried to publish files the user wanted in place.
      const leftInPlace = outside === args.paths.length;
      return { isError: downloads.length === 0 && !leftInPlace, structuredContent: { kind: "viper_artifacts_v1", downloads, errors },
        content: [{ type: "text" as const, text: leftInPlace ? LEFT_IN_PLACE : downloads.length ? `${downloads.length} file(s) ready to download.` : "No file could be published; inspect errors." }] };
    } catch (error) { return toolFailure(error); }
  });
}
