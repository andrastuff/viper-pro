import test from 'node:test';
import assert from 'node:assert/strict';
import { SkillLoader } from '../src/skills/loader.ts';
import { searchSkills } from '../src/skills/search.ts';

test('Superpowers adaptations load, can be discovered, and need no executable scripts', async () => {
  const loader = new SkillLoader('skills');
  await loader.loadAll();
  assert.deepEqual(loader.diagnostics, []);
  const skills = loader.list().filter(skill => skill.name.startsWith('superpowers-'));
  // 15 skill upstream, dikurangi 3 yang dihapus karena duplikat lemah:
  // superpowers-systematic-debugging, superpowers-test-driven-development,
  // superpowers-verification-before-completion
  assert.equal(skills.length, 12);
  for (const summary of skills) {
    const skill = await loader.get(summary.name);
    assert.equal(summary.scriptCount, 0, summary.name);
    assert.match(skill.instructions, /skill_read/, summary.name);
    assert.match(skill.instructions, /22f0b463e7a5e579904dd6211a520321035526f7/, summary.name);
  }
  // Pencarian diuji pada katalog PENUH, bukan subset superpowers-*.
  // Setelah 3 duplikat dihapus, subset itu tidak lagi memuat skill lokal yang dicari.
  const all = loader.list();
  for (const [query, expected] of [
    ['systematic debugging', 'systematic-debugging'],
    ['verification before completion', 'verification-before-completion'],
    ['writing plans', 'superpowers-writing-plans'],
  ]) {
    assert.equal(searchSkills(all, query, 1).items[0]?.name, expected, query);
  }
});
