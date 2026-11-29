export type TokenKind = "keyword" | "string" | "comment" | "number" | "type" | "fn" | "punct" | "text";

export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
}

const KEYWORDS = new Set([
  "import", "export", "from", "const", "let", "var", "function", "return", "if", "else", "for", "while", "do",
  "switch", "case", "break", "continue", "default", "new", "class", "extends", "implements", "interface", "type",
  "enum", "async", "await", "try", "catch", "finally", "throw", "typeof", "instanceof", "in", "of", "as", "this",
  "super", "null", "undefined", "true", "false", "void", "yield", "public", "private", "protected", "readonly",
  "static", "def", "elif", "pass", "lambda", "with", "None", "True", "False", "fn", "pub", "impl", "struct", "use",
]);

const TYPES = new Set(["string", "number", "boolean", "any", "unknown", "never", "object", "Promise", "Array", "Record"]);

/** Splits one line into tokens for a dependency-free syntax tint. Line comments and simple strings only; enough for a read-mostly editor overlay. */
export function tokenizeLine(line: string, ext: string): Token[] {
  const out: Token[] = [];
  const commentStart = ext === "py" || ext === "sh" || ext === "yaml" || ext === "yml" ? "#" : "//";
  let i = 0;
  while (i < line.length) {
    if (line.startsWith(commentStart, i)) {
      out.push({ kind: "comment", text: line.slice(i) });
      break;
    }
    const ch = line[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < line.length && line[j] !== ch) j += line[j] === "\\" ? 2 : 1;
      out.push({ kind: "string", text: line.slice(i, Math.min(j + 1, line.length)) });
      i = Math.min(j + 1, line.length);
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[0-9._xa-fA-F]/.test(line[j]!)) j++;
      out.push({ kind: "number", text: line.slice(i, j) });
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_$]/.test(line[j]!)) j++;
      const word = line.slice(i, j);
      const isCall = line[j] === "(";
      const kind: TokenKind = KEYWORDS.has(word) ? "keyword" : TYPES.has(word) ? "type" : isCall ? "fn" : "text";
      out.push({ kind, text: word });
      i = j;
      continue;
    }
    if (/[{}()[\].,;:<>=+\-*/!&|?]/.test(ch)) {
      out.push({ kind: "punct", text: ch });
      i++;
      continue;
    }
    out.push({ kind: "text", text: ch });
    i++;
  }
  return out;
}

export const TOKEN_CLASS: Record<TokenKind, string> = {
  keyword: "text-pink-400",
  string: "text-emerald-300",
  comment: "text-zinc-500 italic",
  number: "text-amber-300",
  type: "text-cyan-300",
  fn: "text-sky-300",
  punct: "text-zinc-400",
  text: "text-zinc-100",
};
