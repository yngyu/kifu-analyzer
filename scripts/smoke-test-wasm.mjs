import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const prefix = 'yaneuraou';
const engineDir = path.join(projectDir, 'packages/web/public/engine');
const evalDir = path.join(projectDir, 'packages/web/public/eval/mini');
const nnBinPath = path.join(evalDir, 'nn.bin');
const progressBinPath = path.join(evalDir, 'progress.bin');

const engineFiles = [
  `${prefix}.js`,
  `${prefix}.wasm`,
  `${prefix}.worker.js`,
];

for (const file of [
  ...engineFiles.map((f) => path.join(engineDir, f)),
  nnBinPath,
  progressBinPath,
]) {
  if (!fs.existsSync(file)) {
    throw new Error(`Missing required file: ${file}`);
  }
}

const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'yaneuraou-wasm-smoke-mini-'),
);
fs.writeFileSync(path.join(tmpDir, 'package.json'), '{"type":"commonjs"}\n');
for (const name of engineFiles) {
  fs.copyFileSync(path.join(engineDir, name), path.join(tmpDir, name));
}

try {
  const createEngine = require(path.join(tmpDir, `${prefix}.js`));
  const engine = await createEngine({
    wasmBinary: fs.readFileSync(path.join(tmpDir, `${prefix}.wasm`)),
  });

  try {
    engine.FS.mkdir('/eval');
  } catch {
    // already exists
  }
  engine.FS.writeFile('/eval/nn.bin', fs.readFileSync(nnBinPath));
  engine.FS.writeFile('/eval/progress.bin', fs.readFileSync(progressBinPath));

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Smoke test timed out'));
    }, 60_000);

    let phase = 0;
    let sawInfoScore = false;

    engine.addMessageListener((line) => {
      if (
        line.startsWith('id name ') ||
        line.startsWith('info string loading ') ||
        line.startsWith('info depth 8 ') ||
        line.startsWith('bestmove ')
      ) {
        console.log(`[mini] < ${line}`);
      }
      if (line.includes(' score cp ') || line.includes(' score mate ')) {
        sawInfoScore = true;
      }

      if (line === 'usiok' && phase === 0) {
        phase = 1;
        engine.postMessage('setoption name EvalDir value /eval');
        engine.postMessage('setoption name FV_SCALE value 24');
        engine.postMessage('setoption name Threads value 1');
        engine.postMessage('setoption name USI_Hash value 32');
        engine.postMessage('setoption name MultiPV value 2');
        engine.postMessage('isready');
      } else if (line === 'readyok' && phase === 1) {
        phase = 2;
        engine.postMessage('position startpos moves 7g7f 3c3d 2g2f');
        engine.postMessage('go depth 8');
      } else if (line.startsWith('bestmove ') && phase === 2) {
        clearTimeout(timer);
        engine.terminate();
        if (!sawInfoScore) {
          reject(new Error('Did not receive any score line'));
        } else {
          console.log('[mini] WASM smoke test PASSED!');
          resolve();
        }
      }
    });

    engine.postMessage('usi');
  });
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
process.exit(0);
