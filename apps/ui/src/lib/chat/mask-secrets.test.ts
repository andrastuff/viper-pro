import { describe, expect, it } from "vitest";
import { approvalFrom } from "./http-mapping";
import { MASK, maskSecrets } from "./mask-secrets";

describe("secrets in tool arguments", () => {
  it("masks passwords, tokens and codes for display only; other fields stay", () => {
    expect(maskSecrets({ url: "https://x.test/login", username: "ardi", password: "hunter2", otp: "123456", apiKey: "sk-1" }))
      .toEqual({ url: "https://x.test/login", username: "ardi", password: MASK, otp: MASK, apiKey: MASK });
    expect(maskSecrets({ maxTokens: 10, newPassword: "x" })).toEqual({ maxTokens: 10, newPassword: MASK });
    const plain = { path: "a.ts" };
    expect(maskSecrets(plain)).toBe(plain);
    expect(maskSecrets(undefined)).toBeUndefined();
  });

  it("the approval card never shows the password", () => {
    const approval = approvalFrom({ approvalId: "a", revision: 1, status: "pending", expiresAt: 0, arguments: { username: "ardi", password: "hunter2" },
      proposal: { runId: "r", toolCallId: "t", argumentsDigest: "d", tool: { connectionId: "c", serverId: "s", name: "browser_login", definitionVersion: "v" } } });
    expect(JSON.stringify(approval)).not.toContain("hunter2");
  });
});
