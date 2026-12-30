import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { studioArguments, studioRunner, decodeReply, encodeRequest } from "../src/analyst/studio-container.ts";
import { checkedOutput, Studio, StudioQueue } from "../src/analyst/studio.ts";

const PDF = Buffer.from("%PDF-1.7 fixture"), XLSX = Buffer.concat([Buffer.from("504b0304", "hex"), Buffer.from("xl/workbook.xml")]);
const input = extra => ({ project: "gaji", files: [], edits: [], data: [], attachments: [], deliver: [], ...extra });
const main = content => [{ name: "main.py", content }];
const reply = extra => ({ exitCode: 0, timedOut: false, log: "", problems: [], skipped: [], shown: [], files: [{ name: "gaji.pdf", content: PDF }], preview: Buffer.alloc(0), ...extra });
const rows = { columns: ["nama"], rows: [["Ani"]], truncated: false, hiddenColumns: ["pin"] };

async function studio(t, answer = () => reply()) {
  await mkdir("artifacts", { recursive: true });
  const root = await mkdtemp(path.join(path.resolve("artifacts"), "analyst-studio-")), requests = [], queries = [];
  t.after(() => rm(root, { recursive: true, force: true }));
  const service = new Studio(async request => { requests.push(request); return answer(request); });
  const query = async (sql, limits) => { queries.push({ sql, limits }); return rows; };
  return { root, requests, queries, run: extra => service.design(root, input(extra), { query, attachment: async name => { throw new Error(`no ${name}`); } }) };
}

test("the container gets no network, mount, capability, host variable or root user", () => {
  const args = studioArguments("viper-studio:1", "c1");
  for (const needed of ["--network=none", "--read-only", "--user=10001:10001", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--memory=1g", "--memory-swap=1g",
    "--cpus=1", "--pids-limit=256", "--log-driver=none", "--pull=never", "--rm"]) assert.ok(args.includes(needed), needed);
  assert.ok(!args.some(arg => /^(-v|--volume|--mount|--privileged|-e|--env|--device|--pid=|--ipc=|--cap-add)/.test(arg)));
  assert.equal(args.at(-1), "viper-studio:1", "the image's own entry point runs; no command comes from the model");
  assert.equal(studioRunner({}), undefined);
  assert.equal(studioRunner({ VIPER_ANALYST_STUDIO_IMAGE: "--privileged" }), undefined);
});

test("a run sends sources and query results; drafts are not delivered until asked", async t => {
  const f = await studio(t);
  const first = await f.run({ files: main("print(1)"), data: [{ name: "gaji", sql: "SELECT nama FROM employees" }] });
  assert.deepEqual(f.requests[0].files.map(file => file.name), ["main.py", "data/gaji.json"]);
  assert.deepEqual(JSON.parse(f.requests[0].files[1].content), { columns: ["nama"], rows: [["Ani"]], truncated: false });
  assert.deepEqual(first.datasets, [{ name: "gaji", rows: 1, truncated: false, hiddenColumns: ["pin"] }]);
  assert.deepEqual([first.outputs, first.delivered], [["gaji.pdf"], []]);
  assert.equal(existsSync(path.join(f.root, "output")), false);

  await f.run({ edits: [{ file: "main.py", find: "1", replace: "$&2" }] });
  assert.equal(f.requests[1].files[0].content.toString(), "print($&2)", "replacement text is literal; the project keeps its data");
  assert.equal(f.requests[1].files.length, 2);
  const done = await f.run({ deliver: ["gaji.pdf"] });
  assert.equal(f.requests.length, 2, "delivering does not run the code again");
  assert.match(done.delivered[0], /^output\/analyst\/gaji-\d{17}\.pdf$/);
  assert.deepEqual(await readFile(path.join(f.root, done.delivered[0])), PDF);
  await f.run({ look: { file: "gaji.pdf", pages: [2] } });
  assert.equal(f.requests[2].run, false);
  assert.ok(f.requests[2].files.some(file => file.name === "out/gaji.pdf"));
});

test("a failed run or a rejected workbook delivers nothing, not even the previous version", async t => {
  let answer = reply();
  const f = await studio(t, () => answer);
  await f.run({ files: main("1") });
  answer = reply({ exitCode: 1, log: "Traceback", files: [] });
  const failed = await f.run({ files: main("2"), deliver: ["gaji.pdf"] });
  assert.deepEqual([failed.outputs, failed.delivered], [[], []]);
  await assert.rejects(f.run({ deliver: ["gaji.pdf"] }), error => /No output named gaji.pdf/.test(error.detail));
  answer = reply({ problems: ["database text became a formula"] });
  assert.deepEqual((await f.run({ files: main("3"), deliver: ["gaji.pdf"] })).delivered, []);
});

test("unclear edits, empty calls and a missing main.py are refused before anything runs", async t => {
  const f = await studio(t);
  const detail = async promise => { try { await promise; } catch (error) { return error.detail; } return "accepted"; };
  assert.match(await detail(f.run({})), /Nothing to do/);
  assert.match(await detail(f.run({ files: [{ name: "gaya.css", content: "a" }] })), /no main\.py/);
  assert.match(await detail(f.run({ files: main("x x"), edits: [{ file: "main.py", find: "x", replace: "y" }] })), /found 2/);
  assert.match(await detail(f.run({ edits: [{ file: "lain.py", find: "x", replace: "y" }] })), /No source file/);
  assert.equal(f.requests.length, 0);
});

test("output of the untrusted code is accepted only as a known, inactive document type", () => {
  assert.equal(checkedOutput({ name: "gaji.pdf", content: PDF }).name, "gaji.pdf");
  assert.equal(checkedOutput({ name: "gaji.xlsx", content: XLSX }).name, "gaji.xlsx");
  const bad = [["../x.pdf", PDF], ["a/b.pdf", PDF], [".env.pdf", PDF], ["x.xlsm", XLSX], ["x.html", PDF], ["x.sh", PDF], ["x.pdf", XLSX], ["x.xlsx", PDF],
    ["x.xlsx", Buffer.concat([XLSX, Buffer.from("xl/vbaProject.bin")])], ["x.xlsx", Buffer.concat([XLSX, Buffer.from("xl/externalLinks/externalLink1.xml")])],
    ["x.pdf", Buffer.concat([PDF, Buffer.from("/OpenAction<</S/JavaScript")])]];
  for (const [name, content] of bad) assert.throws(() => checkedOutput({ name, content }), undefined, name);
});

test("a malformed or lying reply is an error, never a partial result", () => {
  const packed = (header, ...parts) => { const body = Buffer.from(JSON.stringify(header)), size = Buffer.alloc(4); size.writeUInt32BE(body.length); return Buffer.concat([size, body, ...parts]); };
  const good = decodeReply(packed({ exitCode: 0, files: [{ name: "a.pdf", bytes: PDF.length }], preview: 3 }, PDF, Buffer.from("jpg")));
  assert.deepEqual([good.files[0].content, good.preview.toString()], [PDF, "jpg"]);
  const lies = [Buffer.alloc(0), Buffer.from("ffffffff", "hex"), packed({ files: [{ name: "a.pdf", bytes: 999 }], preview: 0 }, PDF), packed({ files: [{ name: "a.pdf", bytes: -1 }], preview: 0 }), packed({ files: [] })];
  for (const raw of lies) assert.throws(() => decodeReply(raw), error => error.message === "Sandbox failed");
  const sent = encodeRequest({ files: [{ name: "main.py", content: Buffer.from("é") }], run: true, seconds: 9 });
  assert.deepEqual(JSON.parse(sent.subarray(4, 4 + sent.readUInt32BE(0))), { files: [{ name: "main.py", bytes: 2 }], run: true, seconds: 9, look: null });
});

test("reports are made one at a time; a waiter gives up in time and never runs later", async () => {
  const queue = new StudioQueue(40), log = [];
  let release;
  const first = queue.run(() => new Promise(resolve => { release = resolve; log.push("a"); }));
  await assert.rejects(queue.run(async () => { log.push("b"); }), error => /still being made/.test(error.detail));
  release("klaar");
  assert.equal(await first, "klaar", "work that started is not cut off by the waiting time");
  assert.equal(await queue.run(async () => "c"), "c");
  assert.deepEqual(log, ["a"]);
  const held = Array.from({ length: 3 }, () => queue.run(() => new Promise(resolve => setTimeout(resolve, 5))));
  await assert.rejects(queue.run(async () => 1), error => /Other reports/.test(error.detail));
  await Promise.all(held);
});

test("only the most recent projects keep their query results", async t => {
  const f = await studio(t);
  for (let i = 0; i < 10; i++) await f.run({ project: `p${i}`, files: main(String(i)) });
  const left = await readdir(path.join(f.root, "studio"));
  assert.equal(left.length, 8);
  assert.ok(left.includes("p9") && !left.includes("p0"));
  assert.ok((await stat(path.join(f.root, "studio/p9/src/main.py"))).isFile());
});
