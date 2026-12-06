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

test('a device first said to be connected through the cloud: its return is written, once', async () => {
  const lines = [];
  const note = new ViaNote((text) => lines.push(text), 60);
  note.heard('cloud');
  note.said('cloud');
  await sleep(10);
  note.heard('local');
  note.heard('local');
  assert.deepEqual(lines, ['now reached on the home network.']);
  note.heard('cloud');
  await sleep(10);
  note.heard('local');
  assert.deepEqual(lines, ['now reached on the home network.']);
});

test('a device said to be connected on the home network: nothing more is written', async () => {
  const lines = [];
  const note = new ViaNote((text) => lines.push(text), 60);
  note.heard('cloud');
  note.heard('local');
  note.said('local');
  note.heard('local');
  await sleep(100);
  assert.deepEqual(lines, []);
});

test('a device that stays on the cloud after starting there: said once, with what keeps it off the home network', async () => {
  const lines = [];
  const note = new ViaNote((text) => lines.push(text), 30, () => 'found at 10.0.0.5 (protocol 3.4) but the connection failed: the device did not answer in time');
  note.said('cloud');
  await sleep(120);
  assert.deepEqual(lines, ['still reached through the cloud. On the home network: found at 10.0.0.5 (protocol 3.4) but the connection failed: the device did not answer in time.']);
  note.heard('local');
  assert.equal(lines.at(-1), 'now reached on the home network.');
  assert.equal(lines.length, 2);
});

test('a move to the cloud that lasts carries the reason', async () => {
  const lines = [];
  const note = new ViaNote((text) => lines.push(text), 20, () => 'the connection at 10.0.0.5 (protocol 3.3) was closed by the device');
  note.heard('cloud');
  await sleep(60);
  assert.deepEqual(lines, ['now reached through the cloud. On the home network: the connection at 10.0.0.5 (protocol 3.3) was closed by the device.']);
});
