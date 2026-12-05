import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { ViaNote } from '../src/viaNote.js';

test('a short hop to the cloud and back is not written', async () => {
  const lines = [];
  const note = new ViaNote((text) => lines.push(text), 60);
  for (let i = 0; i < 5; i += 1) {
    note.heard('cloud');
    await sleep(10);
    note.heard('local');
    await sleep(10);
  }
  await sleep(100);
  assert.deepEqual(lines, []);
});

test('a move to the cloud that lasts is written once, and so is the return', async () => {
  const lines = [];
  const note = new ViaNote((text) => lines.push(text), 30);
  note.heard('cloud');
  await sleep(80);
  note.heard('cloud');
  await sleep(60);
  assert.deepEqual(lines, ['now reached through the cloud.']);
  note.heard('local');
  note.heard('local');
  assert.deepEqual(lines, ['now reached through the cloud.', 'now reached on the home network.']);
});

test('nothing is written after it is stopped', async () => {
  const lines = [];
  const note = new ViaNote((text) => lines.push(text), 20);
  note.heard('cloud');
  note.stop();
  await sleep(60);
  assert.deepEqual(lines, []);
});
