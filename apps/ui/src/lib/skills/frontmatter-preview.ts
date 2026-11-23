export interface FrontmatterPreview {
  readonly valid: boolean;
  readonly name?: string;
  readonly version?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly error?: string;
}

function extractYamlBlock(content: string): { yaml?: string; error?: string } {
  const normalized = content.replace(/^\ufeff/, "").replace(/\r\n/g, "\n").trim();
  if (!normalized.startsWith("---")) {
    return { error: "Harus diawali blok YAML frontmatter (---)" };
  }
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(normalized);
  if (!match || !match[1]) {
    return { error: "Penutup YAML frontmatter (---) tidak ditemukan" };
  }
  return { yaml: match[1] };
}

function parseName(yamlBlock: string): { name?: string; error?: string } {
  const match = /^name:\s*([^\n#]+)/m.exec(yamlBlock);
  if (!match || !match[1]?.trim()) {
    return { error: "Field 'name' wajib ada dalam frontmatter" };
  }
  const name = match[1].trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) {
    return { error: "Format 'name' tidak valid (gunakan huruf kecil, angka, _, atau -)" };
  }
  return { name };
}

function parseTags(yamlBlock: string): readonly string[] | undefined {
  const match = /^tags:\s*\[(.*?)\]/m.exec(yamlBlock);
  if (!match?.[1]) return undefined;
  return match[1].split(",").map((t) => t.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
}

export function previewSkillMarkdown(content: string): FrontmatterPreview {
  const extracted = extractYamlBlock(content);
  if (extracted.error || !extracted.yaml) return { valid: false, error: extracted.error };

  const nameResult = parseName(extracted.yaml);
  if (nameResult.error || !nameResult.name) return { valid: false, error: nameResult.error };

  const descMatch = /^description:\s*([^\n#]+)/m.exec(extracted.yaml);
  const versionMatch = /^version:\s*([^\n#]+)/m.exec(extracted.yaml);

  return {
    valid: true,
    name: nameResult.name,
    version: versionMatch?.[1]?.trim(),
    description: descMatch?.[1]?.trim(),
    tags: parseTags(extracted.yaml),
  };
}

export function buildSkillMarkdown(data: {
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
  readonly tags?: readonly string[];
}): string {
  const safeName = data.name.trim().toLowerCase().replace(/\s+/g, "-");
  const safeDesc = data.description.trim() || "Skill kustom untuk agen Viper Pro.";
  const tagList = (data.tags ?? []).map((t) => t.trim()).filter(Boolean);
  const tagsStr = tagList.length > 0 ? `[${tagList.join(", ")}]` : "[custom]";

  return `---
name: ${safeName}
description: ${safeDesc}
version: 1.0.0
tags: ${tagsStr}
---

# Prosedur Operasional (SOP)

${data.instructions.trim() || "Jelaskan instruksi SOP untuk agen di sini."}
`;
}
