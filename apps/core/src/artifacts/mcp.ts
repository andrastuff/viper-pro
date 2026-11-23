import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { toolFailure } from "../server/tool-errors.js";
import type { PublishedArtifact } from "./links.js";

export type ArtifactPublisher = (relPath: string) => Promise<PublishedArtifact>;

/** Generic publisher for files produced outside skills (managed Python, jobs, shell). */
export function registerArtifactTools(server: McpServer, publish: ArtifactPublisher) {
  server.registerTool("artifact_publish", {
    description: "Make files inside the workspace output/ folder downloadable for the user. Returns downloadUrl per file; the chat UI shows them as download attachments under your answer (login required). In your answer just name the file and point to the attachment; do not write downloadUrl as a Markdown link and never show local paths.",
    inputSchema: z.object({ paths: z.array(z.string().min(1).max(1024)).min(1).max(20) }).strict(),
    annotations: { readOnlyHint: true },
  }, async args => {
    try {
      const downloads: PublishedArtifact[] = [], errors: { path: string; error: string }[] = [];
      for (const item of args.paths) {
        try { downloads.push(await publish(item)); }
        catch (error) { errors.push({ path: item, error: error instanceof Error ? error.message.slice(0, 160) : "not downloadable" }); }
      }
      return { isError: downloads.length === 0, structuredContent: { kind: "viper_artifacts_v1", downloads, errors },
        content: [{ type: "text" as const, text: downloads.length ? `${downloads.length} file(s) ready to download.` : "No file could be published; inspect errors." }] };
    } catch (error) { return toolFailure(error); }
  });
}
