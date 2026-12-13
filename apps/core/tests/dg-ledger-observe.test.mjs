import test from 'node:test';
import assert from 'node:assert/strict';
import { compactionSummary, factVisibility } from '../scripts/eval/dg-ledger-observe.mjs';

const values = new Map([['ledger-app/modules/m01.txt', 'value: 84'], ['ledger-app/modules/m02.txt', 'value: 8']]);
const tool = (id, text) => ({ id: 'msg-' + id, role: 'tool', toolCallId: id, outcome: 'success', content: [{ type: 'text', text }] });
const request = messages => ({ messages, tools: [] });

test('a value counts as visible only in the tool output that delivered it', () => {
  const proposed = new Map([['ledger-app/modules/m01.txt', ['c1']], ['ledger-app/modules/m02.txt', ['c2']]]);
  const full = factVisibility(request([tool('c1', 'value: 84\nnext: m02'), tool('c2', 'value: 8\nnext: END')]), proposed, values);
  assert.deepEqual(full, { read: 2, visible: 2, compactedTools: 0, compactedAssistants: 0, summary: false });
  const compacted = factVisibility(request([tool('c1', '[Tool output compacted (120 bytes omitted)]'), tool('c2', 'value: 8\nnext: END')]),
    proposed, values);
  assert.deepEqual(compacted, { read: 2, visible: 1, compactedTools: 1, compactedAssistants: 0, summary: false });
});

test('a proposed read whose result is not in the request yet is not counted', () => {
  const proposed = new Map([['ledger-app/modules/m01.txt', ['c1']], ['ledger-app/modules/m02.txt', ['c2']]]);
  assert.equal(factVisibility(request([tool('c1', 'value: 84')]), proposed, values).read, 1);
});

test('compaction events count growth of the compacted set and the first summary', () => {
  const point = (read, visible, compactedTools, compactedAssistants = 0, summary = false) =>
    ({ read, visible, compactedTools, compactedAssistants, summary });
  const series = [point(1, 1, 0), point(2, 2, 0), point(3, 1, 2), point(4, 2, 2), point(5, 1, 4, 1), point(5, 1, 4, 1, true)];
  assert.deepEqual(compactionSummary(series), { compactionEvents: 3, maxValuesHidden: 4, finalValuesHidden: 4 });
  assert.deepEqual(compactionSummary([]), { compactionEvents: 0, maxValuesHidden: 0, finalValuesHidden: 0 });
});
