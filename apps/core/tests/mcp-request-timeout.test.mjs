import test from 'node:test'; import assert from 'node:assert/strict';
import { parseAppConfig } from '../src/config/env.ts';
import { TOOL_TIMEOUT_MAX_MS, REQUEST_TIMEOUT_MARGIN_MS } from '../src/config/limits.ts';

// undici (dipakai SDK MCP di dalam engine) memotong body yang diam di 300.000 ms, dan tidak ada opsi
// di McpTransportConfig untuk mengubahnya. Terbukti 2026-12-16: fetch default mati di 301s pada server
// yang diam, sementara dispatcher dengan bodyTimeout lebih besar bertahan sampai 330s.
//
// Akibatnya requestTimeoutMs di atas 300.000 ms TIDAK PERNAH tercapai: engine mengira punya 10 menit,
// kenyataannya 5 menit. Data produksi: 8 dari 11 percobaan tool di jendela 290-310s berakhir 'unknown',
// dan 0 dari 7 percobaan di 200-290s.
const UNDICI_BODY_TIMEOUT_MS = 300_000;

const baseEnv = { VIPER_DB_DIR: '/tmp/viper-test-db', VIPER_WORKSPACE_ROOT: '/tmp/viper-test-ws',
  VIPER_CURSOR_SECRET: '0123456789abcdef'.repeat(4) };

test('requestTimeoutMs tidak pernah melebihi batas bodyTimeout undici yang sebenarnya berlaku', () => {
  const config = parseAppConfig({ ...baseEnv });
  assert.ok(config.requestTimeoutMs <= UNDICI_BODY_TIMEOUT_MS,
    `requestTimeoutMs ${config.requestTimeoutMs} melebihi batas efektif undici ${UNDICI_BODY_TIMEOUT_MS}`);
});

test('batas atas konfigurasi juga dijepit ke batas undici, bukan TOOL_TIMEOUT_MAX_MS + margin', () => {
  // Nilai maksimum yang diizinkan harus tetap di bawah batas undici, kalau tidak env bisa menyesatkan lagi.
  const ceiling = Math.min(TOOL_TIMEOUT_MAX_MS + REQUEST_TIMEOUT_MARGIN_MS, UNDICI_BODY_TIMEOUT_MS);
  const config = parseAppConfig({ ...baseEnv, VIPER_MCP_REQUEST_TIMEOUT_MS: String(TOOL_TIMEOUT_MAX_MS) });
  assert.equal(config.requestTimeoutMs, ceiling);
});

test('tool yang lebih lama dari batas undici tetap diakui sebagai masalah, bukan didiamkan', () => {
  // PYTHON_TIMEOUT_DEFAULT_MS 600.000 > 300.000: tool Python panjang memang akan terpotong.
  // Tes ini mengunci keputusan: kita memilih batas undici (jujur) daripada janji 10 menit yang bohong.
  const config = parseAppConfig({ ...baseEnv });
  assert.ok(config.requestTimeoutMs < 600_000,
    'requestTimeoutMs masih menjanjikan 10 menit yang tidak pernah tercapai');
});
