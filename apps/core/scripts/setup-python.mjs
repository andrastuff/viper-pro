import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function run(binary, args) {
  const result = spawnSync(binary, args, { stdio: 'inherit', windowsHide: true });
  if (result.error || result.status !== 0) throw new Error('Python setup failed; check interpreter and package access');
}
const executable = path.resolve('.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
if (!fs.existsSync(executable)) run(process.env.VIPER_PYTHON_BOOTSTRAP || (process.platform === 'win32' ? 'python' : 'python3'), ['-m', 'venv', '.venv']);
const video = process.argv.includes('--video');
run(executable, ['-m', 'pip', 'install', '-r', video ? 'skills/narrated-slideshow/requirements.lock' : 'skills/python-data-plotter/requirements.lock']);
run(executable, ['-I', '-c', video ? 'import edge_tts,imageio_ffmpeg,PIL; print("Python video runtime ready")' : 'import numpy,pandas,matplotlib,scipy; print("Python analysis runtime ready")']);
