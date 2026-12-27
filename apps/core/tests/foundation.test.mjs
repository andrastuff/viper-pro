import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAppConfig } from '../src/config/env.ts';
import { createProEngineAdapters } from '../src/runtime/engine-options.ts';
import { osConnectionId, osServerId } from '../src/runtime/connection-scope.ts';
import { shellEnvironment } from '../src/tools/os/shell-environment.ts';
import { parseId } from 'viper-engine';
import { startPro } from '../src/runtime/start.ts';
import { createProInstructions } from '../src/runtime/instructions.ts';
/** Engine always passes the call context; Pro routes by connection (own OS server vs MCP hub). */
const osScope = { actorId: parseId('actor','a'), appId: parseId('app','viper-pro') };
const osTool = name => ({ definition: { ref: { name } }, context: { scope: osScope, connection: { id: osConnectionId(osScope) } } });
const env = { VIPER_DB_HOST:'127.0.0.1',VIPER_DB_USER:'fixture',VIPER_DB_NAME:'fixture', VIPER_CURSOR_SECRET:'a'.repeat(64),
  VIPER_MODEL_PROVIDER:'anthropic',ANTHROPIC_API_KEY:'fixture-not-real',VIPER_MODEL:'fixture' };
test('Pro injects current engine settings with bounded per-mode wall time and memory', async () => {
  const config = parseAppConfig(env); assert.equal(config.budgetProfiles.low.maxDurationMs,86400000); // development default: effectively unlimited (24 h)
  const configured = createProEngineAdapters({ config,osMcpUrl:'http://127.0.0.1:1/mcp',osMcpToken:'a'.repeat(64) });
  assert.equal(configured.userMemory,true); assert.equal(configured.approvalTtlMs,300000);
  assert.equal(configured.maxHistoryUserTurns, 25, 'the configured history limit reaches the Engine worker');
  const ownShell = { name: 'os_shell_exec', serverId: 'server-os', connectionId: osConnectionId(osScope) };
  const goesOn = (command, ref = ownShell) => configured.continueAfterUnknown(ref, { command });
  assert.equal(goesOn('npx tsc --noEmit; npm run -s lint | tail -5'), true, 'a cut-off ordinary command does not end the run');
  for (const command of ['rm -rf /tmp/x', 'git push origin main', 'systemctl restart nginx']) assert.equal(goesOn(command), false, command);
  assert.equal(goesOn('ls', { ...ownShell, serverId: 'server-hub', connectionId: 'hub-x-0' }), false, 'external tools stop');
  for (const autonomyLevel of ['conservative','balanced','aggressive']) {
    const adapter=createProEngineAdapters({config:{...config,autonomyLevel},osMcpUrl:'http://127.0.0.1:1/mcp',osMcpToken:'a'.repeat(64)});
    assert.equal(adapter.policy.decide(osTool('os_shell_exec')), 'requires_approval');
    assert.equal(adapter.policy.decide(osTool('os_file_write')), 'requires_approval');
    assert.equal(adapter.policy.decide(osTool('python_environment_prepare')), 'execute');
    // Without a hub, any connection that is not the caller's own OS server is rejected.
    assert.equal(adapter.policy.decide({ ...osTool('os_file_read'), context: { scope: osScope, connection: { id: 'hub-x-0' } } }), 'reject');
  }
  const scope={actorId:parseId('actor','a'),appId:parseId('app','viper-pro')};
  assert.equal((await configured.connections(scope,{}))[0].id,osConnectionId(scope));
  assert.notEqual(osServerId({...scope,tenantId:'one'}),osServerId({...scope,tenantId:'two'}));
  assert.notEqual(osConnectionId({...scope,tenantId:'one'}),osConnectionId({...scope,tenantId:'two'}));
  assert.throws(()=>configured.resolveEndpoint({transport:'streamable_http',endpointRef:'http://other/mcp'}));
});
test('configuration rejects malformed settings, explicit overrides win, child env omits host secrets', () => {
  for(const bad of [{VIPER_PRO_PORT:'4400abc'},{VIPER_CURSOR_SECRET:'0g'.repeat(32)},{VIPER_SAFE_MODE:'yes'}]) assert.throws(()=>parseAppConfig({...env,...bad}));
  assert.equal(parseAppConfig({...env,VIPER_RUN_LOW_MAX_DURATION_MS:'120000',VIPER_USER_MEMORY_ENABLED:'false'}).budgetProfiles.low.maxDurationMs,120000);
  process.env.VIPER_P0_TEST_SECRET='secret'; assert.equal(shellEnvironment().VIPER_P0_TEST_SECRET,undefined); delete process.env.VIPER_P0_TEST_SECRET;
});
test('operator isolation policy wins over safe-mode opt-out and autonomy never grants permissions',async()=>{
 const config=parseAppConfig({...env,VIPER_SAFE_MODE:'false',VIPER_SANDBOX_REQUIRE_DOCKER:'true',VIPER_AUTONOMY_LEVEL:'aggressive'});
 const adapters=createProEngineAdapters({config,osMcpUrl:'http://127.0.0.1:1/mcp',osMcpToken:'a'.repeat(64)});
 assert.equal(adapters.policy.decide(osTool('skill_execute')),'reject');
 assert.throws(()=>parseAppConfig({...env,VIPER_AUTONOMY_LEVEL:'typo'}));
 assert.match(createProInstructions('aggressive'),/policy/);assert.equal(createProInstructions().includes('127.0.0.1:4401'),false);
 await assert.rejects(startPro({...config,workspaceRoot:'Z:/viper-missing-audit-workspace'}),/workspace is unavailable/);
});
