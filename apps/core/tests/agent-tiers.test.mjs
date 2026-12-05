import test from 'node:test'; import assert from 'node:assert/strict';
import { modelTier, pickTierModel } from '../src/agents/tiers.ts';
import { AGENT_PROFILES } from '../src/agents/profiles.ts';

const anthropic = { id: 'anthropic', enabled: true, models: [{ id: 'claude-opus-5-5' }, { id: 'claude-sonnet-5-5' }, { id: 'claude-haiku-5-5' }] };
const gemini = { id: 'gemini', enabled: true, models: [{ id: 'gemini-4-hydrogen' }, { id: 'gemini-3.8-flash' }] };
const parent = { provider: 'anthropic', model: 'claude-opus-5-5' };

test('model names map to tiers', () => {
  assert.deepEqual(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'gemini-3.8-flash', 'gemini-4-hydrogen', 'claude-fable-5-2'].map(modelTier),
    ['fast', 'balanced', 'deep', 'fast', 'deep', undefined]);
});

test('a tier resolves within the parent provider first (Opus parent, fast child = Haiku)', () => {
  assert.deepEqual(pickTierModel({ tier: 'fast', parent, providers: [gemini, anthropic] }),
    { provider: 'anthropic', model: 'claude-haiku-5-5', tier: 'fast', via: 'tier' });
});

test('a missing tier goes up, never down; other providers only when allowed; else the parent model', () => {
  const noFast = { ...anthropic, models: [{ id: 'claude-opus-5-5' }, { id: 'claude-sonnet-5-5' }] };
  assert.deepEqual(pickTierModel({ tier: 'fast', parent, providers: [noFast, gemini] }),
    { provider: 'anthropic', model: 'claude-sonnet-5-5', tier: 'balanced', via: 'higher_tier' });
  const onlyOpus = { ...anthropic, models: [{ id: 'claude-opus-5-5' }] };
  assert.equal(pickTierModel({ tier: 'balanced', parent, providers: [onlyOpus] }).model, 'claude-opus-5-5');
  assert.deepEqual(pickTierModel({ tier: 'fast', parent, providers: [{ ...onlyOpus, enabled: true }, gemini], allowOtherProviders: true }),
    { provider: 'gemini', model: 'gemini-3.8-flash', tier: 'fast', via: 'tier' });
  const single = { id: 'anthropic', enabled: true, models: [{ id: 'claude-fable-5-2' }] };
  assert.deepEqual(pickTierModel({ tier: 'fast', parent: { provider: 'anthropic', model: 'claude-fable-5-2' }, providers: [single] }),
    { provider: 'anthropic', model: 'claude-fable-5-2', tier: 'parent', via: 'parent' });
  assert.equal(pickTierModel({ tier: 'fast', parent, providers: [{ ...anthropic, enabled: false }] }).via, 'parent', 'a disabled provider is never used');
});

test('built-in profiles: read-only ones never get write tools; names are engine-valid', () => {
  const writes = /write|edit|rollback|checkpoint|worktree_create|docker_exec/;
  for (const profile of AGENT_PROFILES) {
    assert.match(profile.name, /^[a-z][a-z0-9_-]{0,63}$/);
    assert.ok(Array.isArray(profile.tools), `${profile.name} must have an explicit allowlist`);
    if (!profile.writes) assert.ok(!profile.tools.some(tool => writes.test(tool)), profile.name);
  }
});

test('a child run without a pinned model gets its profile tier from the parent model; roots pass through', async () => {
  const { agentRunModel, subAgentEngineOptions } = await import('../src/agents/run-model.ts');
  const rows = { 'run-child': { parent_run_id: 'run-root', agent_profile: 'explorer' }, 'run-root': { parent_run_id: null } };
  const db = { query: async (_sql, [id]) => ({ rows: rows[id] ? [rows[id]] : [] }) };
  const calls = [];
  const resolve = async (pinned, runId) => { calls.push([pinned?.model, runId]); return pinned ?? { provider: 'anthropic', model: 'claude-opus-5-5' }; };
  const pick = agentRunModel(db, resolve, () => [anthropic]);
  assert.equal((await pick(undefined, 'run-child')).model, 'claude-haiku-5-5', 'explorer = fast = Haiku under an Opus parent');
  assert.equal((await pick(undefined, 'run-root')).model, 'claude-opus-5-5');
  assert.equal((await pick({ provider: 'anthropic', model: 'claude-sonnet-5-5' }, 'run-child')).model, 'claude-sonnet-5-5', 'a pinned model is kept on resume');
  assert.deepEqual(subAgentEngineOptions().subAgents.profiles().map(p => p.name),
    ['explorer', 'tester', 'verifier', 'reviewer', 'worktree_worker', 'implementer', 'general']);
});

test('sub-agent availability ignores the obsolete environment switch', async () => {
  const { subAgentsEnabled, subAgentEngineOptions } = await import('../src/agents/run-model.ts');
  const previous = process.env.VIPER_SUB_AGENTS;
  try {
    for (const value of ['off', 'on', '']) {
      process.env.VIPER_SUB_AGENTS = value;
      assert.equal(subAgentsEnabled(), true);
      assert.ok(subAgentEngineOptions().subAgents.profiles().length > 0);
    }
  } finally {
    if (previous === undefined) delete process.env.VIPER_SUB_AGENTS;
    else process.env.VIPER_SUB_AGENTS = previous;
  }
});

test('agent_spawn tier escalates a child above its profile, never below', async () => {
  const { agentRunModel, childTier } = await import('../src/agents/run-model.ts');
  assert.equal(childTier('fast', 'deep'), 'deep');
  assert.equal(childTier('balanced', 'fast'), 'balanced', 'a request never lowers the profile tier');
  assert.equal(childTier('parent', 'fast'), 'parent');
  const rows = { 'run-up': { parent_run_id: 'run-root', agent_profile: 'explorer', metadata: '{"tier":"balanced"}' } };
  const db = { query: async (_sql, [id]) => ({ rows: rows[id] ? [rows[id]] : [] }) };
  const resolve = async (pinned) => pinned ?? { provider: 'anthropic', model: 'claude-opus-5-5' };
  assert.equal((await agentRunModel(db, resolve, () => [anthropic])(undefined, 'run-up')).model, 'claude-sonnet-5-5', 'explorer escalated to balanced');
});

test('read-only profiles never include tools that always ask for approval (git, shell, checks)', async () => {
  const { NATIVE_EXECUTION_TOOLS } = await import('../src/sandbox/policy.ts');
  for (const profile of AGENT_PROFILES.filter(p => !p.writes && p.name !== 'tester' && p.name !== 'verifier')) {
    assert.deepEqual(profile.tools.filter(tool => NATIVE_EXECUTION_TOOLS.has(tool)), [], profile.name);
  }
  const verifier = AGENT_PROFILES.find(p => p.name === 'verifier');
  assert.ok(verifier && !verifier.tools.includes('os_shell_exec'), 'verifier stays free of arbitrary shell execution');
});

test('every built-in profile carries the short report contract after its own instructions', async () => {
  const { REPORT_CONTRACT } = await import('../src/agents/profiles.ts');
  for (const profile of AGENT_PROFILES) {
    assert.ok(profile.instructions.endsWith(REPORT_CONTRACT), profile.name);
    assert.ok(profile.instructions.length > REPORT_CONTRACT.length + 20, `${profile.name} keeps its role instructions`);
    assert.equal(profile.instructions.split(REPORT_CONTRACT).length, 2, `${profile.name} contract appears once`);
  }
  assert.match(REPORT_CONTRACT, /4000 characters/);
  assert.ok(Object.isFrozen(AGENT_PROFILES));
});

test('VIPER_SUB_AGENT_MODEL=parent: sub-agents and sub-sub-agents keep the parent model, even with a tier request', async () => {
  const { agentRunModel, followParentByEnv } = await import('../src/agents/run-model.ts');
  const rows = { 'run-grandchild': { parent_run_id: 'run-child', agent_profile: 'tester', metadata: '{"tier":"deep"}' },
    'run-child': { parent_run_id: 'run-root', agent_profile: 'explorer' }, 'run-root': { parent_run_id: null } };
  const db = { query: async (_sql, [id]) => ({ rows: rows[id] ? [rows[id]] : [] }) };
  const resolve = async (pinned) => pinned ?? { provider: 'anthropic', model: 'claude-opus-5-5' };
  const pick = agentRunModel(db, resolve, () => [anthropic], false, true);
  assert.equal((await pick(undefined, 'run-child')).model, 'claude-opus-5-5');
  assert.equal((await pick(undefined, 'run-grandchild')).model, 'claude-opus-5-5');
  assert.equal(followParentByEnv({ VIPER_SUB_AGENT_MODEL: 'parent' }), true);
  assert.equal(followParentByEnv({}), false, 'tier routing is the default');
});
