import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SkillLoader } from "../src/skills/loader.ts";
import { SkillDiscovery } from "../src/skills/discovery.ts";
import { findSkills, recommendSkills } from "../src/skills/recommend.ts";
import { commitSkillProposal, patchSkill } from "../src/skills/toolmaker.ts";
import { buildProactiveContext } from "../src/runtime/proactive-context.ts";

test("a new toolmaker skill is searchable from its original metadata; execution reads the current package revision", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-skill-index-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const loader = new SkillLoader(root);
  assert.equal((await loader.catalog()).size, 0);
  const proposal = { name: "ocean-ledger", description: "Reconcile maritime shipping invoices", instructions: "Read the invoice and compare amounts." };
  await commitSkillProposal(root, proposal, loader);
  const catalog = await loader.catalog();
  assert.equal(catalog, await loader.catalog());
  assert.equal(findSkills(catalog, "maritime shipping invoices")[0]?.name, proposal.name);
  assert.equal(recommendSkills(catalog, "Reconcile maritime shipping invoices")[0]?.name, proposal.name);
  const before = await loader.loadSelected(proposal.name);
  await patchSkill(root, { skill: proposal.name, explanation: "Add review guidance", rule: "Verify the subtotal" }, loader);
  const after = await loader.loadSelected(proposal.name);
  assert.notEqual(after.revision, before.revision);
  assert.match(after.instructions, /Verify the subtotal/);
  await fs.writeFile(path.join(root, proposal.name, "reference.txt"), "Latest reference");
  assert.notEqual((await loader.loadSelected(proposal.name)).revision, after.revision);
});

test("manual folder changes are visible on expiry and invalid metadata is diagnosed", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-skill-expiry-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let now = 0;
  const discovery = new SkillDiscovery(root, () => now);
  const first = discovery.get();
  assert.equal(discovery.get(), first);
  await first;
  await fs.mkdir(path.join(root, "courier"));
  await fs.mkdir(path.join(root, "broken"));
  await fs.writeFile(path.join(root, "courier", "SKILL.md"), "---\nname: courier\ndescription: Check parcel delivery status\n---\n# Courier");
  assert.equal((await discovery.get()).size, 0);
  now += 2_001;
  const next = await discovery.get();
  assert.equal(findSkills(next, "courier")[0]?.name, "courier");
  assert.match(next.diagnostics[0], /broken/);
  assert.equal(recommendSkills(next, "Gunakan skill courier")[0]?.name, "courier");
});

test("proactive context uses the latest long prompt and can suggest an explicit skill plus a second skill", async () => {
  const loader = new SkillLoader(path.resolve("skills"));
  const catalog = await loader.catalog();
  const history = ["Previous unrelated topic. ".repeat(20), "Pakai office-docs untuk laporan PDF, kemudian kirim melalui email."]
    .map(text => ({ role: "user", content: [{ type: "text", text }] }));
  const context = await buildProactiveContext({ recommendSkills: async (...query) => recommendSkills(catalog, ...query) }, {}, history);
  assert.match(context, /skill_read\("office-docs"\)/);
  assert.match(context, /skill_read\("email-smtp"\)/);
  assert.deepEqual(recommendSkills(catalog, "Apa itu email?"), []);
});
