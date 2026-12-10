import assert from "node:assert/strict";
import test from "node:test";
import { isQwenChatModelId } from "../src/models/qwen-catalog.ts";

test("isQwenChatModelId excludes media segments only as whole segments", () => {
  for (const id of ["qwen-mt-turbo", "qwen3-asr-flash", "qwen-vl-ocr", "qwen3-tts-flash", "wan2.2-t2i-plus", "text-embedding-v4", "qwen2-audio"]) {
    assert.equal(isQwenChatModelId(id), false, id);
  }
  for (const id of ["qwen3-max-mtp", "qwen3.7-plus", "qwen-imagery-chat", "deepseek-v4-pro", "glm-5.4"]) {
    assert.equal(isQwenChatModelId(id), true, id);
  }
});
