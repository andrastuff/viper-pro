// A bare read after a program run in the same && chain is allowed; every other read bypass stays refused.
import assert from 'node:assert/strict';
import test from 'node:test';
import { findChainReadBypass } from '../src/tools/os/shell-guard.ts';

test('read after a build passes, plain reads and listings stay refused', () => {
  for (const c of ['npm run build && cat dist/bundle.json', 'cd app && npm run build && cat dist/bundle.json', 'node a.mjs && tail -n 5 out.log'])
    assert.equal(findChainReadBypass(c), undefined, c);
  for (const c of ['cat a.json', 'cd src && cat package.json', 'echo a && cat package.json', 'cat a.json && npm test',
    'npm test && Get-ChildItem -Recurse', 'ls -la && tail -c 400 a.log'])
    assert.ok(findChainReadBypass(c), c);
});
