import assert from 'node:assert/strict';
import { test } from 'node:test';
import { irCommand } from '../src/capabilities/index.js';
import { TuyaEasyPlatform } from '../src/platform.js';
import { pluginPaths, writeJson } from '../src/storage.js';
import { FakeScanner, FakeTuya, makeApi, quietLog, records, tmpDir, waitFor } from './support.js';

const fn = (type, values = {}) => ({ type, values: JSON.stringify(values) });

/** A socket with USB, its own settings, a timer, the auto-off and power readings, all on the home network. */
const socket = {
  id: 'sock0000000000000031', name: 'Office Socket', localKey: '0123456789abcdef', category: 'cz', productName: 'Wall Socket USB', sub: false,
  functions: {
    switch_1: fn('Boolean'), switch_usb1: fn('Boolean'), countdown_1: fn('Integer', { min: 0, max: 86400, scale: 0, step: 1, unit: 's' }),
    child_lock: fn('Boolean'), relay_status: fn('Enum', { range: ['power_off', 'power_on', 'last'] }), light_mode: fn('Enum', { range: ['none', 'relay', 'pos'] }),
    switch_inching: fn('String'),
  },
  statusRange: {
    cur_power: fn('Integer', { unit: 'W', scale: 1 }), cur_voltage: fn('Integer', { unit: 'V', scale: 1 }), cur_current: fn('Integer', { unit: 'mA', scale: 0 }),
  },
  dpMap: Object.fromEntries(Object.entries({ switch_1: 1, switch_usb1: 7, countdown_1: 9, cur_current: 18, cur_power: 19, cur_voltage: 20, relay_status: 38, light_mode: 40, child_lock: 41, switch_inching: 42 })
    .map(([code, dp]) => [code, { dp, local: true }])),
  status: { switch_1: false, switch_usb1: false },
};
const inching = Buffer.from([1, 0x00, 0x3c]).toString('base64'); // on, 60 s
const socketDps = { 1: true, 7: false, 9: 0, 18: 250, 19: 552, 20: 2301, 38: 'last', 40: 'relay', 41: false, 42: inching };

function boot(devices, { bridge = undefined, seen = {}, deviceOptions = {}, extra = [], ir = null } = {}) {
  const storage = tmpDir();
  const api = makeApi(storage);
  const paths = pluginPaths(storage);
  writeJson(paths.devices, { devices: Object.fromEntries([...Object.values(records), socket, ...extra].map((r) => [r.id, r])), savedAt: 1 });
  if (ir) {
    writeJson(paths.ir, { devices: ir });
  }
  const made = [];
  if (bridge === undefined) {
    delete globalThis.easyBridge;
  } else {
    globalThis.easyBridge = bridge;
  }
  const lines = [];
  const log = Object.assign(() => {}, { debug: (m) => lines.push(m), info: (m) => lines.push(m), warn: (m) => lines.push(m), error: (m) => lines.push(m), success() {} });
  const platform = new TuyaEasyPlatform(log, { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'local', devices }, api, {
    createScanner: () => new FakeScanner(seen),
    createDevice: (options) => { const d = new FakeTuya(options, deviceOptions[options.id] ?? {}); made.push(d); return d; },
    graceMs: 40,
  });
  return { api, platform, made, lines, done: () => { platform.stop(); delete globalThis.easyBridge; } };
}
const heard = (...list) => Object.fromEntries(list.map((r, i) => [r.id, { id: r.id, ip: `192.168.1.${60 + i}`, version: '3.3' }]));
const fakeBridge = () => {
  const bridge = { calls: [], register(name, provider) { bridge.calls.push([name, provider]); } };
  return bridge;
};
const feature = (device, key) => device.features.find((f) => f.key === key);

test('in Homebridge, without the Easy Bridge app, the plugin does nothing for it', async () => {
  // A command from Apple Home still goes as before (checked in platform.test.js); here: nothing is added.
  const { platform, made, done } = boot([{ id: socket.id, name: 'Office Socket' }], { seen: heard(socket), deviceOptions: { [socket.id]: { dps: socketDps } } });
  assert.equal(globalThis.easyBridge, undefined);
  await platform.start();
  await waitFor(() => made[0]?.connected);
  assert.equal(platform.host, null);
  assert.equal(globalThis.easyBridge, undefined, 'nothing is put on the global object');
  assert.equal(platform.devices.set, Map.prototype.set, 'the platform is not touched');
  const { link } = platform.devices.get(socket.id);
  // Only the plugin's own listeners: the accessory's, and the settings page's note of who is connected.
  assert.equal(link.listenerCount('state'), 1);
  assert.equal(link.listenerCount('online'), 2);
  assert.deepEqual(link.more, {}, 'the link knows only the data points of its parts, as before');
  done();
});

test('the app is given a provider under the package name, and the list carries every feature the device has', async () => {
  const bridge = fakeBridge();
  const { api, platform, made, done } = boot([{ id: socket.id, name: 'Office Socket', features: { timer_1: true } }], { bridge, seen: heard(socket), deviceOptions: { [socket.id]: { dps: socketDps } } });
  await platform.start();
  assert.equal(bridge.calls.length, 1);
  const [name, provider] = bridge.calls[0];
  assert.equal(name, 'homebridge-tuya-easy');
  assert.equal(typeof provider.list, 'function');
  assert.equal(typeof provider.set, 'function');
  await waitFor(() => made[0]?.connected);
  await waitFor(() => platform.devices.get(socket.id).link.state.cur_power === 552);
  const [device] = await provider.list();
  assert.equal(device.id, socket.id);
  assert.equal(device.name, 'Office Socket');
  assert.equal(device.uuid, api.registered[0].accessory.UUID, 'the same UUID as the accessory in the bridge');
  assert.equal(device.online, true);

  assert.deepEqual(feature(device, 'switch_1'), { key: 'switch_1', label: 'Power', type: 'bool', value: true, inHome: true, group: 'main' });
  assert.equal(feature(device, 'switch_usb1').label, 'USB');
  assert.equal(feature(device, 'switch_usb1').value, false);
  // The socket beside its USB carries the device's name in Apple Home: here it is its power.
  // The device's own settings: read from what it said on the home network, never shown in Apple Home.
  assert.equal(feature(device, 'child_lock').value, false);
  assert.equal(feature(device, 'child_lock').inHome, false);
  assert.equal(feature(device, 'relay_status').value, 'last');
  assert.deepEqual(feature(device, 'relay_status').options, [{ value: 'power_off', label: 'Off' }, { value: 'power_on', label: 'On' }, { value: 'last', label: 'Last State' }]);
  assert.equal(feature(device, 'light_mode').label, 'Indicator Light');
  // The timer: in Apple Home because it is ticked; settable in seconds.
  assert.equal(feature(device, 'countdown_1').inHome, true);
  assert.equal(feature(device, 'countdown_1').max, 86400);
  // The auto-off: the switch for it, and its time.
  assert.equal(feature(device, 'inching').value, true);
  assert.equal(feature(device, 'inching').inHome, false, 'offered in Apple Home only when ticked');
  assert.equal(feature(device, 'switch_inching.0').value, 60);
  // Readings, each in its own units.
  assert.deepEqual([feature(device, 'readings.power').value, feature(device, 'readings.voltage').value, feature(device, 'readings.current').value], [55.2, 230.1, 0.25]);
  assert.deepEqual([feature(device, 'readings.power').unit, feature(device, 'readings.voltage').unit, feature(device, 'readings.current').unit], ['W', 'V', 'A']);
  assert.ok(device.features.filter((f) => f.type === 'reading').every((f) => f.readOnly === true && f.group === 'reading'));
  // What the device does not have is not listed.
  assert.equal(device.features.some((f) => /brightness|temperature|\.mode$/.test(f.key)), false);
  assert.equal(new Set(device.features.map((f) => f.key)).size, device.features.length, 'every key once');
  done();
});

test('a command from the app goes on the open link, settings included; no connection is opened for it', async () => {
  const bridge = fakeBridge();
  const { platform, made, lines, done } = boot([{ id: socket.id, name: 'Office Socket' }], { bridge, seen: heard(socket), deviceOptions: { [socket.id]: { dps: socketDps } } });
  await platform.start();
  const provider = bridge.calls[0][1];
  await waitFor(() => made[0]?.connected && Object.keys(platform.devices.get(socket.id).link.local.state).length);
  assert.equal(await provider.set(socket.id, 'switch_usb1', true), true);
  assert.equal(await provider.set(socket.id, 'child_lock', true), true);
  assert.equal(await provider.set(socket.id, 'relay_status', 'power_on'), 'power_on');
  assert.equal(await provider.set(socket.id, 'countdown_1', 120), 120);
  assert.equal(await provider.set(socket.id, 'switch_inching.0', 90), 90);
  assert.equal(await provider.set(socket.id, 'inching', false), false);
  assert.deepEqual(made[0].sent.slice(0, 5), [{ 7: true }, { 41: true }, { 38: 'power_on' }, { 9: 120 }, { 42: Buffer.from([1, 0x00, 0x5a]).toString('base64') }]);
  assert.equal(made.length, 1, 'the same connection: none was opened');
  assert.ok(!lines.some((line) => line.includes(socket.localKey)), 'no key in the log');
  assert.ok(!lines.some((line) => /easy ?bridge|desktop app|provider/i.test(line)), 'nothing about the app in the log');
  done();
});

test('a value the device does not take is refused with a clear message, and nothing is sent', async () => {
  const bridge = fakeBridge();
  const { platform, made, done } = boot([{ id: socket.id, name: 'Office Socket' }], { bridge, seen: heard(socket), deviceOptions: { [socket.id]: { dps: socketDps } } });
  await platform.start();
  const provider = bridge.calls[0][1];
  await waitFor(() => made[0]?.connected);
  await assert.rejects(provider.set(socket.id, 'relay_status', 'sometimes'), /takes one of: power_off, power_on, last/);
  await assert.rejects(provider.set(socket.id, 'readings.power', 10), /is a reading and cannot be set/);
  await assert.rejects(provider.set(socket.id, 'countdown_1', 90000), /from 0 to 86400/);
  await assert.rejects(provider.set(socket.id, 'switch_1', 'yes'), /takes true or false/);
  await assert.rejects(provider.set(socket.id, 'nothing', true), /has no feature "nothing"/);
  await assert.rejects(provider.set('missing', 'switch_1', true), /no such device/);
  assert.deepEqual(made[0].sent, []);
  done();
});

test('the app is told when a device changes, at the device or from Apple Home', async () => {
  const bridge = fakeBridge();
  const { api, platform, made, done } = boot([{ id: socket.id, name: 'Office Socket' }], { bridge, seen: heard(socket), deviceOptions: { [socket.id]: { dps: socketDps } } });
  await platform.start();
  const provider = bridge.calls[0][1];
  const told = [];
  const stop = provider.onChange((id) => told.push(id));
  await waitFor(() => made[0]?.connected);
  await waitFor(() => told.length);
  told.length = 0;
  made[0].press({ 41: true }); // the child lock, changed at the device: no part follows it
  await waitFor(() => told.includes(socket.id));
  assert.equal(feature((await provider.list())[0], 'child_lock').value, true);
  told.length = 0;
  await api.registered[0].accessory.getServiceById(api.hap.Service.Outlet, 'switch_1').getCharacteristic(api.hap.Characteristic.On).setValue(false);
  await waitFor(() => told.includes(socket.id));
  stop();
  done();
});

test('a light: brightness, warmth and colour go as Apple Home sends them', async () => {
  const bridge = fakeBridge();
  const { platform, made, done } = boot([{ id: records.bulb.id, name: 'Desk Lamp' }], { bridge, seen: heard(records.bulb), deviceOptions: { [records.bulb.id]: { dps: { 20: true, 21: 'white', 22: 500, 23: 1000 } } } });
  await platform.start();
  const provider = bridge.calls[0][1];
  await waitFor(() => made[0]?.connected && platform.devices.get(records.bulb.id).link.state.bright_value_v2 === 500);
  const [lamp] = await provider.list();
  assert.equal(feature(lamp, 'light.brightness').value, 50);
  assert.equal(feature(lamp, 'light.temperature').value, 100);
  assert.deepEqual(feature(lamp, 'light.mode').options.map((o) => o.value), ['white', 'colour', 'scene']);
  await provider.set(records.bulb.id, 'light.brightness', 80);
  await provider.set(records.bulb.id, 'light.temperature', 0);
  await provider.set(records.bulb.id, 'light.hue', 120);
  assert.deepEqual(made[0].sent.slice(0, 2), [{ 22: 800 }, { 21: 'white', 23: 0 }]);
  assert.equal(made[0].sent[2][21], 'colour');
  assert.match(made[0].sent[2][24], /^0078/); // hue 120 first, in the newer form
  done();
});

test('an air conditioner: mode, set temperature in its own units, fan and swing', async () => {
  const bridge = fakeBridge();
  const { platform, made, done } = boot([{ id: records.ac.id, name: 'Guest AC' }], { bridge, seen: heard(records.ac), deviceOptions: { [records.ac.id]: { dps: { 1: true, 2: 240, 3: 265, 4: 'cold', 5: 'mid', 6: false } } } });
  await platform.start();
  const provider = bridge.calls[0][1];
  await waitFor(() => made[0]?.connected && platform.devices.get(records.ac.id).link.state.temp_set === 240);
  const [ac] = await provider.list();
  assert.deepEqual(feature(ac, 'climate.target'), { key: 'climate.target', label: 'Target Temperature', type: 'number', value: 24, min: 16, max: 30, step: 0.5, unit: '°C', inHome: true, group: 'main' });
  assert.equal(feature(ac, 'climate.current').value, 26.5);
  assert.equal(feature(ac, 'climate.mode').group, 'mode');
  assert.equal(feature(ac, 'climate.fan').group, 'fan');
  assert.equal(feature(ac, 'climate.swing').group, 'swing');
  await provider.set(records.ac.id, 'climate.target', 25.5);
  await provider.set(records.ac.id, 'climate.mode', 'hot');
  await provider.set(records.ac.id, 'climate.fan', 'high');
  assert.deepEqual(made[0].sent, [{ 2: 255 }, { 4: 'hot' }, { 5: 'high' }]);
  done();
});

test('an infrared remote shows the buttons it was taught; pressing one sends its signal', async () => {
  const bridge = fakeBridge();
  const remote = { ...records.remote, id: 'irhb0000000000000032' };
  const { platform, made, done } = boot([{ id: remote.id, name: 'Living IR Remote' }], {
    bridge, extra: [remote], seen: heard(remote), ir: { [remote.id]: [{ id: 'b1', name: 'TV Power', code: 'AAAA' }, { id: 'b2', name: 'TV Mute', code: 'BBBB' }] },
  });
  await platform.start();
  const provider = bridge.calls[0][1];
  await waitFor(() => made[0]?.connected);
  const [hub] = await provider.list();
  assert.deepEqual(hub.features.map((f) => [f.key, f.label, f.value]), [['ir_b1', 'TV Power', false], ['ir_b2', 'TV Mute', false]]);
  assert.equal(await provider.set(remote.id, 'ir_b2', true), false);
  assert.deepEqual(made[0].sent, [{ 201: irCommand('BBBB') }]);
  done();
});
