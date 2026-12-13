import { createHash } from "node:crypto";
import { z } from "zod";

const API = "https://api.github.com";
const MAX_BYTES = 16_777_216;
const MAX_FILES = 300;
const MAX_SKILLS = 100;
const excluded = new Set([".git", ".venv", "__pycache__", "node_modules", "output"]);
const commitSha = z.string().regex(/^[a-f0-9]{40}$/);
const entrySchema = z.object({ path: z.string(), mode: z.string(), type: z.string(), sha: commitSha, size: z.number().int().nonnegative().optional() });
const treeSchema = z.object({ truncated: z.boolean(), tree: z.array(entrySchema) });
const blobSchema = z.object({ content: z.string(), encoding: z.literal("base64"), size: z.number().int().nonnegative() });
type TreeEntry = z.infer<typeof entrySchema>;

export interface GitHubSource { readonly url: string; readonly commit: string; readonly directory: string }

function repository(input: string) {
  const match = /^https:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_.-]{1,100})\/?$/i.exec(input.trim());
  const repo = match?.[2]?.replace(/\.git$/i, "");
  if (!match || !repo || repo === "." || repo === "..") throw new Error("Enter a public repository URL such as https://github.com/owner/repo");
  return { apiPath: `/repos/${match[1]}/${repo}`, url: `https://github.com/${match[1]}/${repo}`, repo };
}

async function readJson(res: Response, maxBytes: number): Promise<unknown> {
  if (!res.body) throw new Error("GitHub returned no response body");
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      total += chunk.value.length;
      if (total > maxBytes) throw new Error("GitHub response exceeds import limit");
      chunks.push(Buffer.from(chunk.value));
    }
    return JSON.parse(Buffer.concat(chunks, total).toString("utf8"));
  } finally { await reader.cancel().catch(() => undefined); }
}

async function getJson(fetcher: typeof fetch, endpoint: string, maxBytes: number) {
  const response = await fetcher(`${API}${endpoint}`, {
    redirect: "error", signal: AbortSignal.timeout(12_000),
    headers: { accept: "application/vnd.github+json", "user-agent": "Viper-Pro-Skill-Import" },
  });
  if (!response.ok) {
    await response.body?.cancel();
    const limited = response.status === 429 || response.headers.get("x-ratelimit-remaining") === "0";
    throw new Error(limited ? "GitHub API rate limit reached. Try again later." : `GitHub returned HTTP ${response.status}`);
  }
  return readJson(response, maxBytes);
}

async function readTree(fetcher: typeof fetch, endpoint: string, sha: string) {
  const tree = treeSchema.parse(await getJson(fetcher, `${endpoint}/git/trees/${commitSha.parse(sha)}?recursive=1`, 8_000_000));
  if (tree.truncated) throw new Error("Repository tree is too large to import");
  return tree.tree;
}

function skillDirectories(tree: readonly TreeEntry[]) {
  return tree.filter(entry => entry.type === "blob" && /^100(?:644|755)$/.test(entry.mode) &&
    /(?:^|\/)SKILL\.md$/.test(entry.path) && !entry.path.split("/").some(part => excluded.has(part)))
    .map(entry => entry.path.replace(/(?:^|\/)SKILL\.md$/, "")).sort();
}

export async function discoverGitHubSkills(url: string, fetcher = fetch) {
  const { apiPath, url: normalized } = repository(url);
  const { sha: commit } = z.object({ sha: commitSha }).parse(await getJson(fetcher, `${apiPath}/commits/HEAD`, 2_000_000));
  const tree = await readTree(fetcher, apiPath, commit);
  const directories = skillDirectories(tree);
  if (directories.length > MAX_SKILLS) throw new Error("Repository contains more than 100 skills");
  return { url: normalized, commit, directories };
}

function validatePath(relative: string) {
  const parts = relative.split("/");
  if (parts.length > 9 || parts.some(part => !part || /[<>:"\\|?*\u0000-\u001f]/.test(part) || /[. ]$/.test(part) ||
    /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(part))) {
    throw new Error("Unsupported package filename");
  }
  return parts;
}

function regularBlob(entry: TreeEntry): number {
  if (entry.type !== "blob" || !/^100(?:644|755)$/.test(entry.mode) || entry.size === undefined) {
    throw new Error("Package contains a symlink, submodule or unsupported file");
  }
  return entry.size;
}

function packageEntries(tree: readonly TreeEntry[], directory: string) {
  const prefix = directory ? `${directory}/` : "";
  const paths = new Set<string>();
  let size = 0;
  const result: { relative: string; entry: TreeEntry }[] = [];
  for (const entry of tree) {
    if (!entry.path.startsWith(prefix) || entry.type === "tree") continue;
    const relative = entry.path.slice(prefix.length);
    if (relative.split("/").some(part => excluded.has(part))) continue;
    validatePath(relative);
    if (paths.has(relative.toLowerCase())) throw new Error("Package contains colliding filenames");
    paths.add(relative.toLowerCase());
    size += regularBlob(entry);
    if (size > MAX_BYTES || result.length >= MAX_FILES) throw new Error(`Skill package exceeds ${MAX_FILES} files or ${Math.round(MAX_BYTES / 1_048_576)} MB`);
    result.push({ relative, entry });
  }
  return result;
}

async function readBlob(fetcher: typeof fetch, endpoint: string, entry: TreeEntry) {
  const blob = blobSchema.parse(await getJson(fetcher, `${endpoint}/git/blobs/${entry.sha}`, Math.ceil(entry.size! * 1.5) + 8_192));
  const bytes = Buffer.from(blob.content, "base64");
  const actual = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  if (bytes.length !== entry.size || bytes.length !== blob.size || actual !== entry.sha) throw new Error("GitHub file does not match the pinned commit");
  return bytes;
}

export async function readGitHubSkill(source: GitHubSource, fetcher = fetch) {
  const { apiPath, repo } = repository(source.url);
  const tree = await readTree(fetcher, apiPath, source.commit);
  if (!skillDirectories(tree).includes(source.directory)) throw new Error("The chosen folder has no SKILL.md at this commit");
  const entries = packageEntries(tree, source.directory);
  const files = new Map<string, Buffer>();
  for (let start = 0; start < entries.length; start += 4) {
    const batch = entries.slice(start, start + 4);
    const blobs = await Promise.all(batch.map(item => readBlob(fetcher, apiPath, item.entry)));
    batch.forEach(({ relative }, index) => files.set(relative, blobs[index]!));
  }
  const fallback = (source.directory.split("/").at(-1) || repo).replace(/[^a-z0-9_-]/gi, "-").slice(0, 64);
  return { files, fallback };
}
