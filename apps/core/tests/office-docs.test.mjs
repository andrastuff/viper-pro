import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve('skills/office-docs');
const read = file => fs.readFileSync(path.join(dir, file), 'utf8');

test('office-docs manifest: entry exists and schema enums match the Python block model', () => {
  const tool = JSON.parse(read('tool.json'));
  assert.equal(tool.entry, 'scripts/docs.py');
  assert.ok(fs.existsSync(path.join(dir, tool.entry)));
  const schemaTypes = tool.inputSchema.properties.blocks.items.properties.type.enum.slice().sort();
  const pyTypes = read('scripts/docmodel.py').match(/BLOCK_TYPES = \{([^}]+)\}/)[1].match(/"([a-z]+)"/g).map(s => s.slice(1, -1)).sort();
  assert.deepEqual(schemaTypes, pyTypes);
  const formats = tool.inputSchema.properties.formats.items.enum;
  assert.match(read('scripts/docs.py'), new RegExp(`FORMATS = \\(${formats.map(f => `"${f}"`).join(', ')}\\)`));
});

test('office-docs themes are valid JSON and templates expose required placeholders', () => {
  for (const file of fs.readdirSync(path.join(dir, 'themes')).filter(f => f.endsWith('.json'))) {
    const theme = JSON.parse(read(`themes/${file}`));
    assert.equal(theme.name, path.basename(file, '.json'));
  }
  for (const file of fs.readdirSync(path.join(dir, 'templates')).filter(f => f.endsWith('.html'))) {
    const html = read(`templates/${file}`);
    for (const key of ['title', 'css', 'body']) assert.ok(html.includes(`{{${key}}}`), `${file} lacks {{${key}}}`);
    assert.match(html, /Content-Security-Policy/, `${file} must block remote resources`);
  }
});

test('office-docs example content uses only known block types', () => {
  const example = JSON.parse(read('examples/duluin-memo.json'));
  const allowed = new Set(JSON.parse(read('tool.json')).inputSchema.properties.blocks.items.properties.type.enum);
  assert.ok(example.title && example.blocks.length > 5);
  for (const block of example.blocks) assert.ok(allowed.has(block.type), block.type);
});
