import assert from "node:assert/strict";
import test from "node:test";
import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { cleanQuestionForTitle, createProConversationTitler } from "../src/runtime/conversation-title.js";

function fakeModel(provider, model, replyText, seen) {
  return {
    model: { provider, model },
    gateway: {
      async generate(req) {
        seen.push({ provider, model, messages: req.messages });
        return {
          ok: true,
          decision: {
            kind: "final",
            content: [{ type: "text", text: replyText }],
          },
        };
      },
    },
  };
}

test("cleanQuestionForTitle strips [KONTEKS LANJUTAN] wrapper and keeps user prompt", () => {
  assert.equal(cleanQuestionForTitle("  apalagi ?  "), "apalagi ?");
  assert.equal(
    cleanQuestionForTitle("[KONTEKS LANJUTAN]\nSesi sebelumnya: c1\n[/KONTEKS LANJUTAN]\n\napalagi ?"),
    "apalagi ?",
  );
  assert.equal(
    cleanQuestionForTitle("[KONTEKS LANJUTAN]\nTopik final: Audit reload\n[/KONTEKS LANJUTAN]"),
    "Topik final: Audit reload",
  );
});

test("createProConversationTitler uses user-selected model and strips handoff wrapper", async () => {
  const seen = [];
  const defaultModel = fakeModel("google", "gemini-default", "Judul Default", seen);
  const selectedModel = fakeModel("google", "gemini-4-hydrogen", "Sisa Pekerjaan Workspace", seen);
  const scope = scopeFromAuthenticatedIdentity({
    appId: parseId("app", "viper-pro"),
    actorId: parseId("actor", "owner"),
  });

  const titler = createProConversationTitler({
    defaultModel,
    currentSelection: async () => ({ provider: "google", model: "gemini-4-hydrogen" }),
    resolveRunModel: async (pinned) => (pinned?.model === "gemini-4-hydrogen" ? selectedModel : defaultModel),
  });

  const title = await titler(scope, {
    question: "[KONTEKS LANJUTAN]\nSesi sebelumnya: c1\n[/KONTEKS LANJUTAN]\n\napalagi ?",
    answer: "Yang masih tersisa: commit apps/core dan push ke origin/main.",
  });

  assert.equal(title, "Sisa Pekerjaan Workspace");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].model, "gemini-4-hydrogen");
  const userPrompt = seen[0].messages[1].content[0].text;
  assert.match(userPrompt, /Pertanyaan pengguna:\napalagi \?/);
  assert.doesNotMatch(userPrompt, /\[KONTEKS LANJUTAN\]/);
});

test("createProConversationTitler falls back to defaultModel when resolveRunModel rejects", async () => {
  const seen = [];
  const defaultModel = fakeModel("google", "gemini-default", "Ringkasan Pertanyaan", seen);
  const scope = scopeFromAuthenticatedIdentity({
    appId: parseId("app", "viper-pro"),
    actorId: parseId("actor", "owner"),
  });

  const titler = createProConversationTitler({
    defaultModel,
    currentSelection: async () => ({ provider: "broken", model: "missing" }),
    resolveRunModel: async () => { throw new Error("unavailable"); },
  });

  const title = await titler(scope, {
    question: "apalagi ?",
    answer: "Berikut daftar tugas yang tersisa.",
  });

  assert.equal(title, "Ringkasan Pertanyaan");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].model, "gemini-default");
});
