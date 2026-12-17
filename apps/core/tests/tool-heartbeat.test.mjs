import test from 'node:test';
import assert from 'node:assert/strict';
import { startHeartbeat, HEARTBEAT_INTERVAL_MS } from '../src/server/tool-heartbeat.ts';

test('heartbeat sends before the transport idle cut, with a wide margin', () => {
  // undici cuts an idle body at 300 s (node_modules/undici/lib/dispatcher/client.js:262).
  // The interval must leave room for several beats inside that window.
  assert.ok(HEARTBEAT_INTERVAL_MS < 300_000);
  assert.ok(300_000 / HEARTBEAT_INTERVAL_MS >= 5, 'at least five beats must fit before the cut');
});

test('heartbeat emits repeatedly and stops cleanly', async () => {
  const beats = [];
  const stop = startHeartbeat({ send: (p, m) => beats.push([p, m]) }, 5);
  await new Promise(r => setTimeout(r, 40));
  stop();
  const after = beats.length;
  await new Promise(r => setTimeout(r, 30));
  assert.ok(after >= 2, `expected repeated beats, got ${after}`);
  assert.equal(beats.length, after, 'no beat may arrive after stop()');
  assert.deepEqual(beats[0][0], 1, 'progress counter starts at 1');
});

test('stop is idempotent and a throwing sink never escapes', async () => {
  const stop = startHeartbeat({ send: () => { throw new Error('socket gone'); } }, 5);
  await new Promise(r => setTimeout(r, 25));
  stop();
  stop();
  // Reaching here means the throwing sink did not produce an unhandled exception.
  assert.ok(true);
});

test('a tool that finishes quickly produces no beat at all', async () => {
  const beats = [];
  const stop = startHeartbeat({ send: p => beats.push(p) }, 1_000);
  await new Promise(r => setTimeout(r, 20));
  stop();
  assert.equal(beats.length, 0);
});
