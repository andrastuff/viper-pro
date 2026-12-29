import assert from "node:assert/strict";
import test from "node:test";
import { calculationContext } from "../src/runtime/calculation-context.ts";
import { promptMessagesV2 } from "../src/runtime/instructions-v2.ts";
import { wrapSmartModel } from "../src/runtime/smart-gateway.ts";

const model = "deepseek-v4.1-flash";
const user = (id, text) => ({ id, role: "user", content: [{ type: "text", text }] });
const question = user("calc-q", "Baca rincian.txt. Hitung saldo akhir. Jawab angka saja.");
const call = name => ({ id: "calc-a", role: "assistant", content: [], toolCalls: [{ id: "c", name, arguments: {} }] });
function messages(...history) {
  const prefix = promptMessagesV2({ history, runMessageIds: history.map(m => m.id) },
    "balanced", undefined, undefined, "Status fixture.");
  return [...prefix, ...history];
}

test("only the Python topic is shortened, leaving static rules, live status and original messages intact", () => {
  const input = messages(question);
  const before = JSON.stringify(input);
  const out = calculationContext(model, input);
  assert.equal(out[0], input[0]);
  assert.equal(out[2], question);
  const dynamic = out[1].content[0].text;
  assert.match(dynamic, /^Check all operands/);
  assert.match(dynamic, /installPolicy/);
  assert.match(dynamic, /Status fixture\.$/);
  assert.equal(dynamic.slice(dynamic.indexOf("Today:")), input[1].content[0].text.slice(input[1].content[0].text.indexOf("Today:")));
  assert.equal(JSON.stringify(input), before);
  assert.equal(calculationContext(model, out), out);
});

test("other models, Python work, previous Python context and unrelated prompts retain the original guidance", () => {
  const plain = messages(question);
  assert.equal(calculationContext("other", plain), plain);
  for (const input of [
    messages(user("p", "Hitung rata-rata dengan Python.")),
    messages(user("p", "Hitung kolom CSV.")),
    messages(user("prev", "Buat skrip."), question),
    messages(question, call("os__python_execute")),
    messages(question, call("python_environment_info")),
    messages(question, user("p", "Lanjut.")),
    messages(user("p", "perhitungan ulang")),
    [question],
  ]) assert.equal(calculationContext(model, input), input);
});

test("gateway retains the initial prompt prefix and OS labels as file results arrive", () => {
  const gateway = wrapSmartModel({ gateway: {} }).gateway;
  const req = { model, modelCallId: "calc-test", runId: "calc-test", conversationId: "calc-test", tools: [] };
  const first = gateway.projectObservations(messages(question), req);
  const tool = { id: "calc-t", role: "tool", toolCallId: "c", outcome: "success",
    content: [{ type: "text", text: "OS result attached." }, { type: "json", data: { content: "saldo: 405" } }] };
  const next = gateway.projectObservations(messages(question, call("os__os_file_read"), tool), req);
  assert.deepEqual(next.slice(0, first.length), first);
  assert.match(JSON.stringify(first), /Check all operands/);
  assert.equal(next.at(-1).content[0].text, "OS result attached.");
});
