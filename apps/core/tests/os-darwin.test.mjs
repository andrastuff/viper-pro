import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSwVers } from '../src/tools/os/detector.ts';
import { darwinSockets, parseDarwinService } from '../src/tools/os/diagnostic-parsers.ts';

test('parseSwVers parses macOS sw_vers output correctly', () => {
  const sample = `
ProductName:		macOS
ProductVersion:		15.1.1
BuildVersion:		24B83
`;
  const info = parseSwVers(sample);
  assert.equal(info.distro, 'macOS');
  assert.equal(info.distroVersion, '15.1.1');

  const empty = parseSwVers('');
  assert.equal(empty.distro, 'macOS');
});

test('darwinSockets parses macOS lsof output for listening and all connections', () => {
  const lsofSample = `
COMMAND     PID USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
launchd       1 root   11u  IPv6 0xbdf5267104b2c1db      0t0  TCP *:22 (LISTEN)
node      12345 user   23u  IPv4 0xbdf526710b14ef93      0t0  TCP 127.0.0.1:4400 (LISTEN)
node      12345 user   24u  IPv4 0xbdf526710b14ef93      0t0  TCP 127.0.0.1:52728->127.0.0.1:4400 (ESTABLISHED)
mDNSRespo   105 root   63u  IPv4 0xbdf526710b14ef93      0t0  UDP *:5353
`;

  const listening = darwinSockets(lsofSample, true);
  assert.equal(listening.length, 3);
  assert.equal(listening[0].protocol, 'TCP');
  assert.equal(listening[0].localPort, 22);
  assert.equal(listening[0].state, 'LISTEN');
  assert.equal(listening[0].processName, 'launchd');

  assert.equal(listening[1].protocol, 'TCP');
  assert.equal(listening[1].localAddress, '127.0.0.1');
  assert.equal(listening[1].localPort, 4400);
  assert.equal(listening[1].pid, 12345);

  const all = darwinSockets(lsofSample, false);
  assert.equal(all.length, 4);
  const established = all.find(s => s.state === 'ESTABLISHED');
  assert.ok(established);
  assert.equal(established.localAddress, '127.0.0.1');
  assert.equal(established.localPort, 52728);

  const udp = all.find(s => s.protocol === 'UDP');
  assert.ok(udp);
  assert.equal(udp.localPort, 5353);
});

test('darwinSockets parses BSD netstat fallback format', () => {
  const netstatSample = `
Active Internet connections (including servers)
Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)
tcp4       0      0  127.0.0.1.4400         *.*                    LISTEN
tcp46      0      0  *.3100                 *.*                    LISTEN
tcp4       0      0  127.0.0.1.52728        127.0.0.1.4400         ESTABLISHED
udp4       0      0  *.5353                 *.*
`;

  const listening = darwinSockets(netstatSample, true);
  assert.equal(listening.length, 3);
  assert.equal(listening[0].localAddress, '127.0.0.1');
  assert.equal(listening[0].localPort, 4400);
  assert.equal(listening[0].state, 'LISTEN');

  const all = darwinSockets(netstatSample, false);
  assert.equal(all.length, 4);
});

test('parseDarwinService identifies active, inactive, and not_found services', () => {
  const activeStdout = '{\n\t"LimitLoadToSessionType" = "Aqua";\n\t"Label" = "com.apple.Finder";\n\t"PID" = 421;\n};';
  const active = parseDarwinService('com.apple.Finder', 0, activeStdout);
  assert.equal(active.status, 'active');

  const inactiveStdout = '{\n\t"Label" = "com.apple.backupd";\n};';
  const inactive = parseDarwinService('com.apple.backupd', 0, inactiveStdout);
  assert.equal(inactive.status, 'inactive');

  const notFound = parseDarwinService('com.nonexistent.service', 1, 'Could not find service');
  assert.equal(notFound.status, 'not_found');
});
