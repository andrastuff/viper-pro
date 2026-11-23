import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function run(binary, args) {
  const result = spawnSync(binary, args, { stdio: 'inherit', windowsHide: true });
  if (result.error || result.status !== 0) throw new Error('Python setup failed; check interpreter and package access');
}
// The .venv belongs to the app root (monorepo root), like src/config/app-root.ts: VIPER_PRO_WORKSPACE_ROOT, else the
// repo root when run from <repo>/apps/core, else the cwd. Requirement files stay relative to apps/core (skills/).
const monorepo = path.resolve('..', '..');
const root = process.env.VIPER_PRO_WORKSPACE_ROOT?.trim() || (fs.existsSync(path.join(monorepo, 'apps', 'core', 'package.json')) && path.resolve(monorepo, 'apps', 'core') === path.resolve('.') ? monorepo : '.');
const venv = path.resolve(root, '.venv');
const executable = path.join(venv, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
if (!fs.existsSync(executable)) run(process.env.VIPER_PYTHON_BOOTSTRAP || (process.platform === 'win32' ? 'python' : 'python3'), ['-m', 'venv', venv]);
console.log('Python venv: ' + venv);
const video = process.argv.includes('--video');
run(executable, ['-m', 'pip', 'install', '-r', video ? 'skills/narrated-slideshow/requirements.lock' : 'skills/python-data-plotter/requirements.lock']);
run(executable, ['-I', '-c', video ? 'import edge_tts,imageio_ffmpeg,PIL; print("Python video runtime ready")' : 'import numpy,pandas,matplotlib,scipy; print("Python analysis runtime ready")']);
