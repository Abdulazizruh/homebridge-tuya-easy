import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { describeDevice } from '../src/capabilities/index.js';
import { addButton, learnSignal, playSignal, removeButton, taughtButtons } from '../src/irRemote.js';
import { ensureDir, pluginPaths, readRecords, writeJson } from '../src/storage.js';
import { records, tmpDir } from './support.js';

/** A remote hub as it is known to behave: told to listen, it says on its "learnt" data point what it saw. */
class FakeRemote extends EventEmitter {
  constructor(options, { sees = 'QUJDREVGR0hJSktM', reachable = true } = {}) {
    super();
    this.options = options;
    this.sees = sees;
    this.reachable = reachable;
    this.sent = [];
    this.open = false;
  }

  async connect() {
    if (!this.reachable) {
      throw new Error('connection timed out');
    }
    this.open = true;
  }

  disconnect() { this.open = false; }

  async set({ data }) {
    const said = JSON.parse(data['201']);
    this.sent.push(said);
    if (said.control === 'study' && this.sees) {
      setTimeout(() => this.emit('data', { dps: { 202: this.sees } }), 10);
    }
  }
}

const hub = (device) => ({ record: records.remote, address: { ip: '192.168.1.60', version: '3.3' }, createDevice: (options) => { device.options = options; return device; } });

test('teaching a button: the remote listens, says what it saw, and stops listening', async () => {
  const dev = new FakeRemote({});
  assert.equal(await learnSignal(hub(dev)), 'QUJDREVGR0hJSktM');
  assert.deepEqual(dev.sent.map((s) => s.control), ['study_exit', 'study', 'study_exit']);
  assert.deepEqual([dev.options.ip, dev.options.version, dev.options.id, dev.open], ['192.168.1.60', '3.3', records.remote.id, false]);
});

test('teaching a button: nothing seen in time is said so, and the remote is told to stop', async () => {
  const dev = new FakeRemote({}, { sees: null });
  await assert.rejects(learnSignal(hub(dev), { waitMs: 40 }), (err) => err.code === 'nothing_seen');
  assert.equal(dev.sent.at(-1).control, 'study_exit');
  assert.equal(dev.open, false);
});

test('a remote that is not found or does not answer is said in plain words', async () => {
  await assert.rejects(learnSignal({ record: records.remote, address: {} }), (err) => err.code === 'not_found');
  await assert.rejects(learnSignal(hub(new FakeRemote({}, { reachable: false }))), (err) => err.code === 'unreachable');
  await assert.rejects(learnSignal({ record: { ...records.remote, localKey: null }, address: { ip: '1.2.3.4' } }), (err) => err.code === 'no_key');
});

test('trying a button plays its signal in the form the remote takes', async () => {
  const dev = new FakeRemote({});
  await playSignal(hub(dev), 'QUJDRA==');
  assert.deepEqual(dev.sent, [{ control: 'send_ir', head: '', key1: '1QUJDRA==', type: 0, delay: 300 }]);
});

test('taught buttons are kept in the plugin\'s own file and join the device when it is read', () => {
  const paths = pluginPaths(tmpDir());
  ensureDir(paths.credentials);
  writeJson(paths.devices, { devices: { [records.remote.id]: records.remote, [records.plug.id]: records.plug }, savedAt: 1 });
  assert.equal(describeDevice(readRecords(paths)[records.remote.id]).parts.length, 0);
  const power = addButton(paths, records.remote.id, '  TV Power  ', 'QUJDRA==');
  const mute = addButton(paths, records.remote.id, 'TV Mute', 'RUZHSA==');
  assert.notEqual(power.id, mute.id);
  assert.deepEqual(taughtButtons(paths, records.remote.id).map((b) => b.name), ['TV Power', 'TV Mute']);
  const read = readRecords(paths);
  assert.deepEqual(describeDevice(read[records.remote.id]).parts.map((p) => p.label), ['TV Power', 'TV Mute']);
  assert.equal('irButtons' in read[records.plug.id], false, 'other devices are as they were');
  assert.equal(removeButton(paths, records.remote.id, power.id), true);
  assert.equal(removeButton(paths, records.remote.id, 'nope'), false);
  assert.deepEqual(describeDevice(readRecords(paths)[records.remote.id]).parts.map((p) => p.label), ['TV Mute']);
});
