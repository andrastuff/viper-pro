import { describe, expect, it } from "vitest";
import { previewSkillMarkdown } from "./frontmatter-preview";

describe("previewSkillMarkdown", () => {
  it("parses valid frontmatter correctly", () => {
    const raw = `---
name: my-skill
description: Custom tool for testing
version: 1.2.0
tags: [test, tool]
---
# Instructions
Do something.`;
    const result = previewSkillMarkdown(raw);
    expect(result.valid).toBe(true);
    expect(result.name).toBe("my-skill");
    expect(result.description).toBe("Custom tool for testing");
    expect(result.version).toBe("1.2.0");
    expect(result.tags).toEqual(["test", "tool"]);
  });

  it("detects missing frontmatter block", () => {
    const raw = `# Just markdown without frontmatter`;
    const result = previewSkillMarkdown(raw);
    expect(result.valid).toBe(false);
    expect(result.error).toContain("YAML frontmatter");
  });

  it("detects invalid skill name", () => {
    const raw = `---
name: INVALID NAME WITH SPACES
description: Test
---
# Body`;
    const result = previewSkillMarkdown(raw);
    expect(result.valid).toBe(false);
    expect(result.error).toContain("Format 'name' tidak valid");
  });
});
