import { z } from "zod";
import { define, location, digest } from "./definition.js";
import { readFileChunk, writeFileAtomic, editFilePrecision } from "../filesystem.js";
import { listDirectoryCompact, grepFilesCompact } from "../files/compact.js";
import { codeOutline } from "../files/outline.js";
import { navigateCode } from "../code/language-service.js";
import { buildRepoMap } from "../code/repo-graph.js";
export const fileTools = [
  define("os_code_outline", "Inspect AST symbols/headings with line numbers and source hash via Tree-sitter & TypeScript (TS/JS, Python, Go, Rust, PHP, Java, C/C++, C#, Ruby, Kotlin, Swift, Dart, Markdown). Read exact lines before editing.",
    { path: location, query: z.string().max(128).optional(), limit: z.number().int().min(1).max(200).optional() }, true, codeOutline),
  define("os_code_navigate", "Semantic TypeScript/JavaScript navigation via persistent in-memory LanguageService: find exact definitions, all callers/references across the active project, or instant live diagnostics without spawning tsc.",
    { path: location, mode: z.enum(["definition", "references", "diagnostics"]), line: z.number().int().positive().optional(),
      column: z.number().int().positive().optional(), symbol: z.string().min(1).max(128).optional() }, true, navigateCode),
  define("os_repo_map", "Build a PageRank-ordered multi-language Repo Graph Map + connected dependency graph (TS/JS LanguageService + Tree-sitter AST for Python, Go, Rust, PHP, Java, C/C++, Ruby, etc.) scoped to the active project root containing path.",
    { path: location.optional(), query: z.string().max(200).optional(), focusFiles: z.array(location).max(12).optional(),
      maxNodes: z.number().int().min(5).max(60).optional() }, true, buildRepoMap),
  define("os_file_read", "Read bounded workspace text by line range or exact declaration name (symbol). Use symbol for a known declaration in a large source file. For truncated output, pass nextRead fields with the same path to continue. sha256 identifies the complete source for guarded edits.",
    { path: location, startLine: z.number().int().positive().optional(), endLine: z.number().int().positive().optional(),
      startColumn: z.number().int().positive().optional().describe("1-based UTF-16 column for continuing a split line; copy nextRead."),
      symbol: z.string().trim().min(1).max(200).optional().describe("Exact, case-sensitive name supported by os_code_outline. Use without a line range."),
      expectedSha256: digest, maxBytes: z.number().int().min(128).max(65536).optional().describe("Max displayed text bytes before JSON encoding (default 16384)."),
      lineNumbers: z.boolean().optional().describe("Include line numbers by default; false returns raw text.") }, true, readFileChunk),
  define("os_file_write", "Atomically create a new file, or pass overwrite: true (required even with expectedSha256) to replace an existing file; prefer os_file_edit for partial edits. Optional expectedSha256 rejects stale content. Returns sha256 of the new content: use it directly as expectedSha256 for the next edit or python_execute; no re-read needed.",
    { path: location, content: z.string().max(65536), overwrite: z.boolean().optional(), expectedSha256: digest }, false, writeFileAtomic),
  define("os_file_edit", "Edit a file preserving line endings. Exactly one mode: (a) target+replacement, unique exact text (replaceAll for multiple); (b) edits[] up to 50 text replacements applied in order and ATOMICALLY (any failure writes nothing); (c) startLine..endLine+replacement replaces whole lines (endLine=startLine-1 inserts). Returns new sha256 and numbered post-edit snippets for verification; chain sha256 into the next edit.",
    { path: location, target: z.string().min(1).max(65536).optional(), replacement: z.string().max(65536).optional(),
      edits: z.array(z.object({ target: z.string().min(1).max(65536), replacement: z.string().max(65536), replaceAll: z.boolean().optional() }).strict()).min(1).max(50).optional(),
      startLine: z.number().int().positive().optional(), endLine: z.number().int().nonnegative().optional(),
      expectedSha256: digest, replaceAll: z.boolean().optional() }, false, editFilePrecision),
  define("os_directory_list", "List bounded workspace entries. Symlinks are skipped; truncated means more may exist.",
    { path: location, recursive: z.boolean().optional(), maxDepth: z.number().int().min(1).max(10).optional(),
      limit: z.number().int().min(1).max(1000).optional() }, true, listDirectoryCompact),
  define("os_grep", "Search workspace files with bounded matches (auto-skips node_modules, .git, dist, .next, .venv and generated files such as *.tsbuildinfo, *.min.js, *.map, lockfiles; pass such a file as path to search it). Supports substring or glob filePattern (e.g. '*.ts'). Literal by default; regex has an isolated execution timeout.",
    { path: location, pattern: z.string().min(1).max(256), isRegex: z.boolean().optional(), caseSensitive: z.boolean().optional(),
      recursive: z.boolean().optional(), filePattern: z.string().max(128).optional(), limit: z.number().int().min(1).max(200).optional() }, true, grepFilesCompact),
];
