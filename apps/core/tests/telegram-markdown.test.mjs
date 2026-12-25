import assert from "node:assert/strict";
import test from "node:test";
import { richChunks, toRich } from "../src/channels/telegram/markdown.ts";

const slice = (rich, entity) => rich.text.slice(entity.offset, entity.offset + entity.length);
const find = (rich, type) => rich.entities.filter(entity => entity.type === type).map(entity => slice(rich, entity));

test("bold, italic, code, strike and links become entities and the markers disappear", () => {
  const rich = toRich("**Tebal** dan *miring* serta `kode` ~~coret~~ [Viper](https://example.com/a?b=1) __juga__");
  assert.equal(rich.text, "Tebal dan miring serta kode coret Viper juga");
  assert.deepEqual(find(rich, "bold"), ["Tebal", "juga"]);
  assert.deepEqual(find(rich, "italic"), ["miring"]);
  assert.deepEqual(find(rich, "code"), ["kode"]);
  assert.deepEqual(find(rich, "strikethrough"), ["coret"]);
  assert.equal(rich.entities.find(e => e.type === "text_link").url, "https://example.com/a?b=1");
});

test("snake_case, math and lone asterisks are left alone", () => {
  const rich = toRich("pakai VIPER_SAFE_MODE dan file_name_x, 2*3*4 = 24, * satu");
  assert.equal(rich.text, "pakai VIPER_SAFE_MODE dan file_name_x, 2*3*4 = 24, * satu");
  assert.equal(rich.entities.length, 0);
});

/**
 * Reported from the chat on 2026-12-17: answers arrived with literal asterisks while other messages looked fine. Two
 * causes, both fixed here: padding inside markers ("** tebal **", "**tebal **") matched nothing, and a marker without a
 * partner (`**tanpa penutup`) stayed in the text. Identifiers and math must survive untouched.
 */
test("padded markers and unpaired markers never reach the reader as asterisks", () => {
  const padded = ["** tebal **", "**tebal **", "** tebal**", "***tebal miring***"];
  for (const source of padded) {
    const rich = toRich(`${source} selesai`);
    assert.doesNotMatch(rich.text, /\*/, `stray asterisk from ${JSON.stringify(source)}: ${rich.text}`);
    assert.match(rich.text, /tebal/);
    assert.ok(rich.entities.some(entity => entity.type === "bold"), `no bold entity for ${JSON.stringify(source)}`);
  }

  const unpaired = toRich("**tebal tanpa penutup");
  assert.equal(unpaired.text, "tebal tanpa penutup");
  assert.equal(unpaired.entities.length, 0);

  // Real content keeps its symbols: identifiers, arithmetic and emphasis-by-underscore in code.
  assert.equal(toRich("2*3*4 dan a*b*c").text, "2*3*4 dan a*b*c");
  assert.equal(toRich("`a**b**c`").text, "a**b**c");
});

/** A marker split by the 4000-character chunker must not leave a dangling `**` in either part. */
test("splitting a long answer never leaves a broken marker", () => {
  const parts = richChunks(("kalimat dengan **tebal** di tengah. ").repeat(200), 4000);
  assert.ok(parts.length > 1);
  for (const part of parts) {
    assert.doesNotMatch(part.text, /\*/, `broken marker in part: ${part.text.slice(0, 80)}`);
  }
});

test("nested bold with code keeps offsets right, also after emoji (UTF-16)", () => {
  const rich = toRich("😀 **tebal `kode`** akhir");
  assert.equal(rich.text, "😀 tebal kode akhir");
  assert.deepEqual(find(rich, "bold"), ["tebal kode"]);
  assert.deepEqual(find(rich, "code"), ["kode"]);
});

test("headings, bullets, numbered lists and rules", () => {
  const rich = toRich("## Judul\n\n- satu\n  - anak\n* dua\n1. pertama\n2) kedua\n\n---\nselesai");
  assert.equal(rich.text, "Judul\n\n• satu\n  ◦ anak\n• dua\n1. pertama\n2. kedua\n\n────────────\nselesai");
  assert.deepEqual(find(rich, "bold"), ["Judul"]);
});

test("code fence becomes a pre entity with language and keeps markdown characters literal", () => {
  const rich = toRich("Contoh:\n```ts\nconst a = **b**;\n\nlet c = `x`;\n```\nSelesai");
  assert.equal(rich.text, "Contoh:\nconst a = **b**;\n\nlet c = `x`;\nSelesai");
  const pre = rich.entities.find(e => e.type === "pre");
  assert.equal(pre.language, "ts");
  assert.equal(slice(rich, pre), "const a = **b**;\n\nlet c = `x`;");
});

test("an unclosed fence is rendered to the end instead of leaking backticks", () => {
  const rich = toRich("```\nbelum ditutup");
  assert.equal(rich.text, "belum ditutup");
  assert.deepEqual(find(rich, "pre"), ["belum ditutup"]);
});

test("tables turn into an aligned monospace block", () => {
  const rich = toRich("| Nama | Nilai |\n|------|-------|\n| **a** | 1 |\n| bb | 22 |\n\nSetelah");
  assert.equal(rich.text, "Nama | Nilai\n-----+------\na    | 1\nbb   | 22\n\nSetelah");
  assert.equal(find(rich, "pre").length, 1);
});

const widest = rich => Math.max(...find(rich, "pre").join("\n").split("\n").map(line => line.length));

test("a table slightly wider than a phone wraps inside its columns and stays aligned", () => {
  const rich = toRich("| Repo | Commit | Isi |\n|---|---|---|\n| viper-engine | fcdfbe2 | Perbaikan run yang berhenti |\n| viper-pro | a874a63 | Pemasangan engine baru |");
  assert.equal(find(rich, "pre").length, 1);
  assert.ok(widest(rich) <= 46, rich.text);
  const rows = rich.text.split("\n").filter(line => !line.startsWith("-"));
  assert.equal(new Set(rows.map(line => line.indexOf("|"))).size, 1, rich.text);
  assert.match(rich.text, /-\+-[-+]*\nviper-pro/, "baris yang terlipat dipisah garis");
});

test("a table too wide for a phone becomes one titled list per row, with formatting kept", () => {
  const rich = toRich("| | DS Flash: Viper | DS Flash: Hermes | Qwen4 Max: Viper | Qwen4 Max: Hermes |\n|---|---|---|---|---|\n| Panggilan ke model | **36** | 36 | 29 | 32 |\n| Waktu total | 54,5 dtk | 56,5 dtk | | 92,9 dtk |\n\nSetelah");
  assert.equal(rich.text, "Panggilan ke model\n• DS Flash Viper: 36\n• DS Flash Hermes: 36\n• Qwen4 Max Viper: 29\n• Qwen4 Max Hermes: 32\n\nWaktu total\n• DS Flash Viper: 54,5 dtk\n• DS Flash Hermes: 56,5 dtk\n• Qwen4 Max Hermes: 92,9 dtk\n\nSetelah");
  assert.deepEqual(find(rich, "bold"), ["Panggilan ke model", "36", "Waktu total"]);
  assert.equal(find(rich, "pre").length, 0);
});

test("emoji count as two columns, and a header without rows never fails", () => {
  assert.equal(toRich("| A | B |\n|---|---|\n| ✅ | x |\n| ab | y |").text, "A  | B\n---+--\n✅ | x\nab | y");
  assert.ok(toRich(`| ${"x".repeat(60)} | B |\n|---|---|`).text.includes("B"));
});

test("blockquote is one entity", () => {
  const rich = toRich("> kutipan **tebal**\n> baris dua\nbiasa");
  assert.equal(rich.text, "kutipan tebal\nbaris dua\nbiasa");
  assert.deepEqual(find(rich, "blockquote"), ["kutipan tebal\nbaris dua"]);
});

test("plain text passes through unchanged", () => {
  const rich = toRich("Halo, ini jawaban biasa.\nBaris kedua.");
  assert.equal(rich.text, "Halo, ini jawaban biasa.\nBaris kedua.");
  assert.equal(rich.entities.length, 0);
});

test("long answers split into parts that each fit and each close their own code block", () => {
  const code = Array.from({ length: 400 }, (_, i) => `line ${i} xxxxxxxxxxxxxxxxxxxxxxxx`).join("\n");
  const parts = richChunks(`Awal **tebal**\n\n\`\`\`js\n${code}\n\`\`\`\n\nAkhir`);
  assert.ok(parts.length >= 3);
  for (const part of parts) assert.ok(part.text.length <= 4096);
  assert.ok(parts.slice(0, -1).every(part => part.entities.some(e => e.type === "pre")), "setiap bagian kode jadi pre");
  assert.ok(parts[1].entities.some(e => e.type === "pre" && e.language === "js"), "bagian lanjutan membuka blok lagi");
  assert.equal(parts.at(-1).text.endsWith("Akhir"), true);
  assert.ok(parts.every(part => !part.text.includes("```")));
});

test("entities are capped at 100 per message", () => {
  const rich = toRich(Array.from({ length: 150 }, (_, i) => `**b${i}**`).join(" "));
  assert.equal(rich.entities.length, 100);
});
