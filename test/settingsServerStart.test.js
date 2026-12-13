import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the settings server starts from a folder with a space in its name', async () => {
  // A real copy, not a link: Node would follow a link back to the folder without the space.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tuya easy '));
  const plugin = path.join(home, 'node modules', 'homebridge-tuya-easy');
  const storage = path.join(home, 'storage');
  fs.mkdirSync(plugin, { recursive: true });
  fs.mkdirSync(storage);
  for (const name of ['package.json', 'src', 'homebridge-ui']) {
    fs.cpSync(path.join(root, name), path.join(plugin, name), { recursive: true });
  }
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(plugin, 'node_modules'), 'junction');
  const child = fork(path.join(plugin, 'homebridge-ui', 'server.js'), [], {
    env: { ...process.env, HOMEBRIDGE_STORAGE_PATH: storage, HOMEBRIDGE_CONFIG_PATH: path.join(storage, 'config.json') },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let said = '';
  child.stdout.on('data', (d) => { said += d; });
  child.stderr.on('data', (d) => { said += d; });
  try {
    const started = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve('no answer in 20 s'), 20_000);
      child.on('message', (m) => { if (m?.action === 'ready') { clearTimeout(timer); resolve('ready'); } });
      child.on('exit', (code) => { clearTimeout(timer); resolve(`stopped with code ${code}`); });
    });
    assert.equal(started, 'ready', said.split('\n').find((line) => /Error|ENOENT/.test(line)) ?? said.slice(0, 300));
  } finally {
    child.kill();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
