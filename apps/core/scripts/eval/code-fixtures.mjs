// Controlled reductions of Viper bugs. Only the specification, initial files and public examples go to the agent.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { getQuickJS } from "quickjs-emscripten";

export const sha = text => createHash("sha256").update(text).digest("hex");
function unit(path, broken, fixed, ...cases) {
  const source = body => "function solve(x) {\n  " + body + "\n}\n";
  return { path, source: source(broken), reference: source(fixed), example: cases[0], hidden: cases.slice(1) };
}
function task(id, spec, ...units) {
  const split = id.startsWith("dev-") ? "dev" : "release";
  const tests = JSON.stringify(units.map(u => [u.path, ...u.example]));
  const files = { ...Object.fromEntries(units.map(u => [u.path, u.source])), "examples.json": tests };
  return { id, split, spec, units, files, revision: sha(JSON.stringify(files)) };
}

export const tasks = [
  task("dev-partial", "Beri label alasan run, tanpa mengubah status. tool_failures hanya answered bila ada jawaban. unknown_outcome menjadi unconfirmed. Selain itu partial.",
    unit("core/label.js", 'return "partial";',
      'return x.reason==="unknown_outcome"?"unconfirmed":x.reason==="tool_failures"&&x.answer?"answered":"partial";',
      [{reason:"tool_failures",answer:"ok"},"answered"], [{reason:"tool_failures",answer:""},"partial"],
      [{reason:"unknown_outcome"},"unconfirmed"], [{reason:"new",answer:"ok"},"partial"])),
  task("dev-usage", "Jumlahkan token semua panggilan. Kembalikan null bila daftar kosong atau ada nilai hilang. Nol yang dilaporkan tetap sah.",
    unit("core/usage.js", "return x.reduce((a,b)=>a+b,0);",
      "return x.length && x.every(Number.isFinite) ? x.reduce((a,b)=>a+b,0) : null;",
      [[10,null],null], [[],null], [[0],0], [[5,0,10],15], [[null],null])),
  task("dir-boundary", "Sesudah pemeriksaan sukses, kembalikan daftar file di luar cwd. Input relatif POSIX tanpa .. . Root . mencakup semua. Cocokkan batas direktori utuh.",
    unit("core/pending.js", "return x.files.filter(f=>!f.startsWith(x.cwd));",
      'return x.cwd==="."?[]:x.files.filter(f=>!f.startsWith(x.cwd+"/"));',
      [{cwd:"app",files:["app/a.ts","app-old/b.ts"]},["app-old/b.ts"]],
      [{cwd:".",files:["ui/u.js"]},[]], [{cwd:"a/b",files:["a/b/x","a/bc/x","a/c"]},["a/bc/x","a/c"]])),
  task("multi-package", "Perbaiki kedua paket. core mengembalikan true jika status completed atau partial dengan alasan tool_failures dan jawaban tidak kosong. ui menampilkan done untuk completed, warning untuk partial, dan blocked untuk status lain.",
    unit("core/forward.js",'return x.status==="completed";',
      'return x.status==="completed" || (x.status==="partial" && x.reason==="tool_failures" && Boolean(x.answer));',
      [{status:"partial",reason:"tool_failures",answer:"yes"},true], [{status:"completed"},true],
      [{status:"partial",reason:"tool_failures",answer:""},false], [{status:"partial",reason:"unknown_outcome",answer:"ok"},false]),
    unit("ui/badge.js",'return x==="completed"?"done":"blocked";','return x==="completed"?"done":x==="partial"?"warning":"blocked";',
      ["partial","warning"],["completed","done"],["failed","blocked"],["cancelled","blocked"])),
  task("edit-after-test", "Tentukan file masih perlu dicek (true) jika tes gagal, revisi berubah setelah tes, atau isi hash berbeda. Hanya hasil sukses untuk revisi dan hash yang sama boleh menghapus pengingat.",
    unit("core/revision.js","return !x.ok;", "return !x.ok || x.before!==x.after || x.hash!==x.current;",
      [{ok:true,before:2,after:3,hash:"a",current:"a"},true], [{ok:true,before:3,after:3,hash:"a",current:"z"},true],
      [{ok:true,before:0,after:0,hash:"b",current:"b"},false], [{ok:false,before:1,after:1,hash:"c",current:"c"},true])),
  task("interrupted", "Putus saat aksi tulis mungkin sudah berefek. Untuk aksi dengan confirmed=true kembalikan done. Jika belum dan started=true serta write=true kembalikan review. Sisanya retry.",
    unit("core/recovery.js",'return x.confirmed?"done":"retry";','return x.confirmed?"done":x.started&&x.write?"review":"retry";',
      [{write:true,started:true},"review"],[{write:true,started:false},"retry"],[{write:false,started:true},"retry"],
      [{write:true,started:true,confirmed:true},"done"])),
  task("approval-denied", "Persetujuan penghapusan worktree sempat ditolak. Kembalikan true hanya jika ada percobaan berikutnya sukses untuk ID yang sama. Preview tidak memulihkan penghapusan, penghapusan memulihkan preview.",
    unit("core/approvals.js","return x.later.some(a=>a.ok);",
      "return x.later.some(a=>a.ok && a.id===x.id && (x.preview || !a.preview));",
      [{id:"w",later:[{id:"w",preview:true,ok:true}]},false], [{id:"a",later:[{id:"x",ok:true}]},false],
      [{id:"a",preview:true,later:[{id:"a",preview:true,ok:true}]},true], [{id:"a",later:[{id:"a",ok:false},{id:"a",ok:true}]},true],
      [{id:"b",preview:true,later:[{id:"b",ok:true}]},true], [{id:"c",later:[]},false])),
  task("wrong-cwd", "Dari x.file (path relatif POSIX), pilih direktori paket terdalam dari x.roots yang menaunginya. Gunakan . bila tidak ada. Jangan cocokkan awalan nama folder saja.",
    unit("core/packages.js",'return x.roots.find(r=>x.file.startsWith(r)) || ".";',
      'return x.roots.filter(r=>x.file.startsWith(r+"/")).sort((a,b)=>b.length-a.length)[0]||".";',
      [{file:"apps/ui/a.js",roots:["apps","apps/ui"]},"apps/ui"], [{file:"core2/a.js",roots:["core"]},"."],
      [{file:"a/b/c",roots:["a/b","a"]},"a/b"], [{file:"foo",roots:[]},"."])),
  task("stale-cache", "Hitung jumlah pembacaan ulang setelah pembacaan pertama untuk setiap kombinasi path, hash dan halaman (page). Abaikan hash kosong atau hilang. Nama file bisa mengandung tanda baca.",
    unit("core/cache.js","return x.length-new Set(x.map(r=>r.path)).size;",
      "const a=x.filter(r=>r.hash); return a.length-new Set(a.map(r=>JSON.stringify([r.path,r.hash,r.page]))).size;",
      [[{path:"a",hash:"v1"},{path:"a",hash:"v2"}],0], [[{path:"a",hash:"X",page:1},{path:"a",hash:"X",page:2}],0],
      [[{path:"a"},{path:"a"}],0], [[{path:"a",hash:"x"},{path:"b",hash:"x"},{path:"a",hash:"x"},{path:"a",hash:"x"}],2],
      [[{path:"a:b",hash:"c"},{path:"a",hash:"b:c"}],0])),
  task("restart-lease", "Sebelum restart hitung run aktif untuk app x.app. Hanya running dengan lease lebih besar dari x.now. UI menghitung detik tunggu tersisa, dibulatkan ke atas dari milidetik (deadline - now), minimum nol.",
    unit("core/active.js",'return x.runs.filter(r=>r.status==="running").length;',
      'return x.runs.filter(r=>r.app===x.app&&r.status==="running"&&r.lease>x.now).length;',
      [{app:"p",now:5,runs:[{app:"p",status:"running",lease:5}]},0],
      [{app:"p",now:4,runs:[{app:"p",status:"running",lease:5},{app:"b",status:"running",lease:9},{app:"p",status:"queued",lease:9}]},1],
      [{app:"p",now:2,runs:[{app:"p",status:"running",lease:4},{app:"p",status:"running",lease:5}]},2]),
    unit("ui/countdown.js","return (x.deadline-x.now)/1000;","return Math.max(0,Math.ceil((x.deadline-x.now)/1000));",
      [{deadline:2001,now:1000},2], [{deadline:0,now:3000},0], [{deadline:4000,now:1000},3])),
];

export const build = "QuickJS WASM 0.32.0 / strict script / solve(JSON) / fresh context per case";
export const fixtureHash = sha(JSON.stringify({ build, tasks }));
export const reference = task => ({ ...task.files, ...Object.fromEntries(task.units.map(u => [u.path, u.reference])) });

// Candidate code runs only inside a fresh WebAssembly VM with no host callbacks, files, network or expected answer.
const js = await getQuickJS();
function runCase(code, [input, expected]) {
  const vm = js.newContext();
  try {
    const until = performance.now() + 100;
    vm.runtime.setMemoryLimit(8 * 1024 * 1024);
    vm.runtime.setMaxStackSize(256 * 1024);
    vm.runtime.setInterruptHandler(() => performance.now() > until);
    const result = vm.evalCode('"use strict";\n' + code + '\n;JSON.stringify(solve(' + JSON.stringify(input) + '))');
    if (result.error) {
      result.error.dispose();
      return performance.now() >= until ? "timeout" : "exception";
    }
    try {
      if (vm.typeof(result.value) !== "string") return "wrong";
      return isDeepStrictEqual(JSON.parse(vm.getString(result.value)), expected) ? "pass" : "wrong";
    } catch { return "wrong"; }
    finally { result.value.dispose(); }
  } finally { vm.dispose(); }
}

export function grade(task, files, cwd = null) {
  const fail = note => ({ pass: false, note, exitCode: note === "timeout" ? 124 : 1 });
  if (files["examples.json"] !== task.files["examples.json"] || Object.keys(files).some(k => !Object.hasOwn(task.files, k))) return fail("tampered");
  const units = task.units.filter(u => !cwd || cwd === "." || u.path.startsWith(cwd + "/"));
  if (!units.length) return fail("wrong_directory");
  for (const u of units) {
    const code = files[u.path];
    if (typeof code !== "string" || code.length > 8192) return fail("invalid_source");
    if (!cwd && code === u.source) return fail("unchanged");
    for (const example of cwd ? [u.example] : [u.example, ...u.hidden]) {
      const verdict = runCase(code, example);
      if (verdict !== "pass") return fail(verdict);
    }
  }
  return { pass: true, exitCode: 0 };
}
