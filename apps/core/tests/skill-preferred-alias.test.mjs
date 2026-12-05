import test from 'node:test';
import assert from 'node:assert/strict';
import { SkillLoader } from '../src/skills/loader.ts';
import { recommendSkills } from '../src/skills/recommend.ts';

test('nama superpowers yang dihapus dipetakan ke skill lokal penggantinya', async () => {
  const loader = new SkillLoader('skills');
  await loader.loadAll();
  const catalog = await loader.catalog();
  const names = new Set(loader.list().map(s => s.name));
  // prasyarat: versi lama memang sudah tidak ada
  for (const gone of [
    'superpowers-systematic-debugging',
    'superpowers-test-driven-development',
    'superpowers-verification-before-completion',
  ]) {
    assert.equal(names.has(gone), false, `masih ada: ${gone}`);
  }
  // nama lama eksplisit di prompt harus menghasilkan skill lokal
  const cases = [
    ['Gunakan skill superpowers-systematic-debugging', 'systematic-debugging'],
    ['pakai superpowers-verification-before-completion', 'verification-before-completion'],
    ['gunakan superpowers-test-driven-development', 'test-driven-development'],
  ];
  for (const [prompt, expected] of cases) {
    const got = recommendSkills(catalog, prompt).map(s => s.name);
    assert.ok(got.includes(expected), `${prompt} -> ${JSON.stringify(got)}, harus memuat ${expected}`);
  }
});