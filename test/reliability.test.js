import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { DeviceChannel } from '../src/channel.js';
import { CloudHub } from '../src/cloudHub.js';
import { TuyaEasyPlatform } from '../src/platform.js';
import { pluginPaths, readJson, writeJson } from '../src/storage.js';
import { FakeHub, FakeScanner, FakeTuya, makeApi, quietLog, records, tmpDir, waitFor } from './support.js';

class FakeMqtt extends EventEmitter {
  constructor(refuse = false) { super(); this.refuse = refuse; this.ended = false; }
  subscribe(topics, options, done) { done?.(null, topics.map(() => ({ qos: this.refuse ? 128 : 0 }))); }
  end() { this.ended = true; }
}
const cloudOf = (extra = {}) => ({
  async status(ids) { return ids.map((id) => ({ id, online: true, status: { switch_1: false } })); },
  async commands() {},
  async homes() { return [{ id: '77' }]; },
  async messageConfig() { return { url: 'ssl://m:8883', clientId: 'c', username: 'u', password: 'p', expireTime: 7200, ownerTopic: 'o/{ownerId}', deviceTopic: 'd/{devId}' }; },
  ...extra,
});

test('a bridge started without internet reaches the cloud by itself when it is back', async () => {
  let up = false;
  let asked = 0;
  const cloud = cloudOf({ async status(ids) { asked += 1; if (!up) { throw new Error('no internet'); } return ids.map((id) => ({ id, online: true, status: {} })); } });
  const hub = new CloudHub({ cloud, devices: [{ id: 'd1', local: true }], connect: () => new FakeMqtt(), pollMs: 20 });
  await assert.rejects(hub.start(), /no internet/);
  assert.equal(hub.ready, false);
  await waitFor(() => asked >= 3);
  up = true;
  await waitFor(() => hub.ready && hub.isOnline('d1'));
  hub.stop();
});

test('changes are counted on only when every subscription was accepted; a refused one is tried again', async () => {
  const clients = [];
  const hub = new CloudHub({ cloud: cloudOf(), devices: [{ id: 'd1', local: true }], connect: () => { const c = new FakeMqtt(clients.length === 0); clients.push(c); return c; } });
  await hub.start();
  await waitFor(() => clients.length === 1);
  clients[0].emit('connect');
  assert.equal(hub.live, false);
  assert.equal(clients[0].ended, true);
  await waitFor(() => clients.length === 2, 6000);
  clients[1].emit('connect');
  assert.equal(hub.live, true);
  assert.equal(hub.timers.size, 1, 'only the asking timer is left; one renewal is kept apart');
  hub.stop();
});

test('what the cloud says late does not undo what the home network said', () => {
  const local = Object.assign(new EventEmitter(), { online: true, start() {}, stop() {} });
  const hub = new FakeHub({ dev1: true });
  hub.up();
  const channel = new DeviceChannel({ id: 'dev1', mode: 'hybrid', dps: { switch_1: 1, countdown_1: null }, local, hub, holdMs: 0 });
  const counted = [];
  channel.on('report', (codes, via) => counted.push(via));
  channel.start();
  local.emit('state', { 1: true }, { 1: true });
  assert.equal(channel.state.switch_1, true);
  hub.report('dev1', [{ code: 'switch_1', value: false }, { code: 'countdown_1', value: 30 }]);
  assert.equal(channel.state.switch_1, true, 'the older value from the cloud is not taken');
  assert.equal(channel.state.countdown_1, 30, 'what only the cloud knows still is');
  assert.deepEqual(counted, [], 'and it is not counted as the device\'s own report');
  // With the home link down the cloud is the only word there is.
  local.online = false; local.emit('online', false);
  hub.report('dev1', [{ code: 'switch_1', value: false }]);
  assert.equal(channel.state.switch_1, false);
  assert.deepEqual(counted, ['cloud']);
  channel.stop();
});

function boot(devices, { mode = 'local', hub = null, deviceOptions = {}, extra = {} } = {}) {
  const storage = tmpDir();
  const api = makeApi(storage);
  const paths = pluginPaths(storage);
  writeJson(paths.devices, { devices: Object.fromEntries(Object.values(records).map((r) => [r.id, r])), savedAt: 1 });
  const made = [];
  const seen = Object.fromEntries(Object.values(records).map((r, i) => [r.id, { id: r.id, ip: `192.168.1.${40 + i}`, version: '3.3' }]));
  const config = { platform: 'TuyaEasy', name: 'Tuya Easy', mode, devices };
  const platform = new TuyaEasyPlatform(quietLog, config, api, {
    createScanner: () => new FakeScanner(seen),
    createDevice: (options) => { const d = new FakeTuya(options, deviceOptions[options.id] ?? {}); made.push(d); return d; },
    createHub: hub ? () => hub : undefined,
    graceMs: 40,
    holdMs: 15,
    ...extra,
  });
  return { api, platform, made, paths, config, storage };
}

test('hue and saturation leave as one command, and both requests are answered', async () => {
  const b = boot([{ id: records.bulb.id, name: 'Lamp' }], { deviceOptions: { [records.bulb.id]: { dps: { 20: true, 21: 'colour', 24: '000003e803e8' } } } });
  await b.platform.start();
  await waitFor(() => b.made[0]?.connected);
  const { Service, Characteristic } = b.api.hap;
  const light = b.api.registered[0].accessory.services.find((s) => s.UUID === Service.Lightbulb.UUID);
  const settled = [];
  const hue = light.getCharacteristic(Characteristic.Hue).handleSetRequest(120).then(() => settled.push('hue'));
  const saturation = light.getCharacteristic(Characteristic.Saturation).handleSetRequest(50).then(() => settled.push('saturation'));
  await Promise.race([Promise.all([hue, saturation]), new Promise((r, reject) => setTimeout(() => reject(new Error('a request was left waiting')), 2000))]);
  assert.deepEqual(settled.sort(), ['hue', 'saturation']);
  assert.equal(b.made[0].sent.length, 1);
  b.platform.stop();
});

test('energy heard both ways while the link moves is counted once', async () => {
  const meter = { ...records.plug, id: 'plug0000000000000008',
    statusRange: { ...records.plug.statusRange, add_ele: { type: 'Integer', values: '{"scale":3}' } },
    dpMap: { ...records.plug.dpMap, add_ele: { dp: 17, local: true } } };
  records.meter2 = meter;
  const hub = new FakeHub({ [meter.id]: true });
  const b = boot([{ id: meter.id, name: 'Kitchen Boiler' }], { mode: 'hybrid', hub });
  delete records.meter2;
  await b.platform.start();
  await waitFor(() => b.made[0]?.connected);
  const device = b.platform.devices.get(meter.id);
  const total = () => device.accessory.context.totalKWh;
  const energy = device.handler.readings?.energy;
  assert.ok(energy, 'the test plug reports energy');
  const say = (via, at) => device.link.emit('report', { [energy.code]: 5 }, via, at);
  say('local', 1_700_000_000_000);
  const once = total();
  assert.ok(once > 0);
  say('cloud', 1_700_000_001_500);
  assert.equal(total(), once, 'the same report by the other way: same amount, same time on it');
  // Two reports that happen to be alike, a minute apart by their own stamps, are two amounts
  // even when they arrive one right after the other by different ways.
  say('local', 1_700_000_060_000);
  say('cloud', 1_700_000_120_000);
  assert.equal(Math.round(total() / once), 3);
  // A next report the same way is always a new amount.
  say('cloud', 1_700_000_120_000);
  assert.equal(Math.round(total() / once), 4);
  b.platform.stop();
});

test('unlinking the account stops the cloud at once, and its ending session does not write the account back', async () => {
  const storage = tmpDir();
  const configPath = path.join(storage, 'config.json');
  const plug = { id: records.plug.id, name: 'Kitchen Boiler' };
  const hubs = [];
  const b = (() => {
    const api = makeApi(storage);
    const paths = pluginPaths(storage);
    writeJson(paths.devices, { devices: { [records.plug.id]: records.plug }, savedAt: 1 });
    writeJson(paths.account, { endpoint: 'https://x', refreshToken: 'r', accessToken: 'a', uid: 'u1', linkedAt: 1 });
    const block = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'hybrid', devices: [plug] };
    fs.writeFileSync(configPath, JSON.stringify({ platforms: [block] }));
    const platform = new TuyaEasyPlatform(quietLog, block, api, {
      createScanner: () => new FakeScanner({ [records.plug.id]: { id: records.plug.id, ip: '192.168.1.40', version: '3.3' } }),
      createDevice: (options) => new FakeTuya(options),
      createHub: () => { const h = new FakeHub({ [records.plug.id]: true }); hubs.push(h); return h; },
      configPath, needAccount: true, graceMs: 40, holdMs: 15,
    });
    return { platform, paths, block };
  })();
  await b.platform.start();
  assert.equal(b.platform.mode, 'hybrid');
  assert.equal(hubs.length, 1);
  await new Promise((r) => setTimeout(r, 50));
  fs.rmSync(b.paths.account);
  await waitFor(() => b.platform.hub === null && hubs[0].ready === false, 8000);
  assert.equal(b.platform.accountMark, null);
  // Linked again (another link of the account): the cloud comes back with it, without a restart.
  writeJson(b.paths.account, { endpoint: 'https://x', refreshToken: 'r2', accessToken: 'a2', uid: 'u1', linkedAt: 2 });
  await waitFor(() => hubs.length === 2 && b.platform.hub === hubs[1], 8000);
  assert.equal(b.platform.accountMark, 'u1:2');
  b.platform.stop();
});

test('an answer that arrives after the cloud was stopped opens nothing and changes nothing', async () => {
  let answer;
  let made = 0;
  const cloud = cloudOf({ messageConfig: () => new Promise((resolve) => { answer = () => resolve({ url: 'ssl://m:8883', clientId: 'c', username: 'u', password: 'p', expireTime: 7200, ownerTopic: 'o/{ownerId}', deviceTopic: 'd/{devId}' }); }) });
  const hub = new CloudHub({ cloud, devices: [{ id: 'd1', local: true }], connect: () => { made += 1; return new FakeMqtt(); } });
  await hub.start();
  assert.equal(hub.ready, true);
  // A question about the state is also on its way when the stop comes.
  let late;
  cloud.status = (ids) => new Promise((resolve) => { late = () => resolve(ids.map((id) => ({ id, online: true, status: {} }))); });
  const asking = hub.refresh();
  hub.stop();
  answer();
  late();
  await asking;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(made, 0, 'no connection is opened for a run that is over');
  assert.equal(hub.client, null);
  assert.equal(hub.renewTimer, null);
  assert.equal(hub.timers.size, 0);
  assert.equal(hub.ready, false);
});

test('a device paired again in the Tuya app gets its new local key from the account by itself', async () => {
  let asked = 0;
  const newKey = 'n'.repeat(16);
  const b = boot([{ id: records.plug.id, name: 'Kitchen Boiler' }], {
    deviceOptions: { [records.plug.id]: { reachable: false } },
    extra: { createCloud: () => ({ async devices() { asked += 1; return [{ ...records.plug, localKey: newKey }]; } }) },
  });
  // The old key is refused; the new one lets the plugin in.
  const original = b.platform.overrides.createDevice;
  b.platform.overrides.createDevice = (options) => new FakeTuya(options, { reachable: options.key === newKey });
  void original;
  await b.platform.start();
  const link = () => b.platform.devices.get(records.plug.id).link;
  link().local.retrySteps = [10, 10, 10, 10];
  await waitFor(() => asked === 1, 8000);
  await waitFor(() => readJson(b.paths.devices).devices[records.plug.id].localKey === newKey);
  await waitFor(() => link().online && link().via === 'local', 8000);
  assert.equal(asked, 1, 'looked up once, not at every refusal');
  b.platform.stop();
});

test('a report for support holds what a device is, and nothing that opens or identifies a home', async () => {
  const { buildReport } = await import('../src/diagnostics.js');
  const secretKey = 'S3cretLocalKey!!';
  const record = { ...records.plug, name: 'Private Bedroom Plug', room: 'Bedroom', localKey: secretKey, status: { switch_1: true, note: 'some private text' } };
  const report = buildReport({ version: '0.0.0', node: 'v22', mode: 'hybrid', linked: true, records: [record], entries: [{ id: record.id, name: 'Private Bedroom Plug', host: '192.168.1.77' }],
    addresses: { [record.id]: { ip: '192.168.1.77', version: '3.3' } }, running: { online: [], problems: { [record.id]: { kind: 'refused', ip: '192.168.1.77', version: '3.3', message: 'connect EHOSTUNREACH 192.168.1.77:6668' } } }, bridgeRunning: true });
  const text = JSON.stringify(report);
  for (const secret of [secretKey, record.id, 'Private Bedroom Plug', 'Bedroom', '192.168.1.77', 'some private text']) {
    assert.ok(!text.includes(secret), `the report leaks ${secret}`);
  }
  const d = report.devices[0];
  assert.equal(d.hasLocalKey, true);
  assert.equal(d.protocol, '3.3');
  assert.equal(d.category, records.plug.category);
  assert.equal(d.shownAs.kind, 'outlet');
  assert.deepEqual(d.lastValues, { switch_1: true, note: 'text(17)' });
  assert.equal(d.problem.kind, 'refused');
});

test('a device\'s own settings are offered only when the account lists them, with its own choices', async () => {
  const { settingsOf, settingValue } = await import('../src/deviceSettings.js');
  const plug = { functions: { switch_1: { type: 'Boolean', values: '{}' }, relay_status: { type: 'Enum', values: '{"range":["power_off","power_on","last"]}' }, child_lock: { type: 'Boolean', values: '{}' } } };
  assert.deepEqual(settingsOf(plug), [{ code: 'relay_status', type: 'choice', options: ['power_off', 'power_on', 'last'] }, { code: 'child_lock', type: 'bool', options: [] }]);
  assert.equal(settingValue(plug, 'relay_status', 'last'), 'last');
  assert.equal(settingValue(plug, 'relay_status', 'explode'), undefined);
  assert.equal(settingValue(plug, 'child_lock', true), true);
  assert.equal(settingValue(plug, 'child_lock', 'true'), undefined);
  assert.equal(settingValue(plug, 'light_mode', 'relay'), undefined, 'not one of this device\'s functions');
  assert.equal(settingValue(plug, 'switch_1', true), undefined, 'not a setting');
  assert.deepEqual(settingsOf({ functions: {} }), []);
});

test('a plug\'s timer and auto-off time: seconds within what the device accepts, the auto-off changed in place', async () => {
  const { settingsOf, settingValue, settingShown } = await import('../src/deviceSettings.js');
  const { inchingChannels } = await import('../src/capabilities/index.js');
  const plug = { functions: {
    switch_1: { type: 'Boolean', values: '{}' },
    countdown_1: { type: 'Integer', values: '{"unit":"s","min":0,"max":86400,"scale":0,"step":1}' },
    countdown: { type: 'Integer', values: '{"unit":"min","min":0,"max":540}' },
    switch_inching: { type: 'String', values: '{}' },
  } };
  const kinds = settingsOf(plug).map((s) => [s.code, s.type]);
  assert.deepEqual(kinds, [['countdown_1', 'timer'], ['switch_inching', 'inching']], 'a timer counted in minutes is left alone');
  assert.equal(settingValue(plug, 'countdown_1', 1800), 1800);
  assert.equal(settingValue(plug, 'countdown_1', 0), 0, 'zero stops the timer');
  assert.equal(settingValue(plug, 'countdown_1', 90000), undefined);
  assert.equal(settingValue(plug, 'countdown_1', ''), undefined);

  // The device's own numbers: a scale, a step, a least value.
  const scaled = { functions: { countdown_1: { type: 'Integer', values: '{"unit":"s","min":100,"max":36000,"scale":1,"step":50}' } } };
  const timer = settingsOf(scaled)[0];
  assert.equal(settingValue(scaled, 'countdown_1', 120), 1200, '120 seconds in a device that counts tenths');
  assert.equal(settingValue(scaled, 'countdown_1', 123), 1250, 'brought onto the device\'s step');
  assert.equal(settingValue(scaled, 'countdown_1', 5), undefined, 'under the least it accepts');
  assert.equal(settingValue(scaled, 'countdown_1', 3601), undefined, 'over the most it accepts');
  assert.equal(settingShown(timer, 1200), 120, 'and read back in seconds');
  assert.deepEqual([timer.minSeconds, timer.maxSeconds], [10, 3600]);

  // Auto-off: each switch has its own time; changing one leaves the other alone.
  const now = Buffer.from([1, 0, 5, 0, 0, 60]).toString('base64');
  assert.deepEqual(settingShown({ type: 'inching' }, now), [{ on: true, seconds: 5 }, { on: false, seconds: 60 }]);
  const next = settingValue(plug, 'switch_inching', { channel: 1, seconds: 30 }, now);
  assert.deepEqual(inchingChannels(next), [{ on: true, seconds: 5 }, { on: false, seconds: 30 }]);
  assert.equal(settingValue(plug, 'switch_inching', { channel: 2, seconds: 30 }, now), undefined, 'a switch the device does not have');
  assert.equal(settingValue(plug, 'switch_inching', { channel: 0, seconds: 30 }, null), undefined, 'not changed when it cannot be read');
  assert.equal(settingValue(plug, 'switch_inching', { channel: 0, seconds: 0 }, now), undefined);
});

test('an air purifier: child lock in Apple Home, and the filter\'s life when the device gives it as a percent', async () => {
  const { describeDevice } = await import('../src/capabilities/index.js');
  const base = { id: 'kj000000000000000001', localKey: 'k'.repeat(16), category: 'kj', name: 'Purifier', sub: false };
  const fn = (codes) => ({ functions: Object.fromEntries(Object.entries(codes).map(([c, [, type, values]]) => [c, { type, values: JSON.stringify(values ?? {}) }])), dpMap: Object.fromEntries(Object.entries(codes).map(([c, [dp]]) => [c, { dp, local: true }])) });
  const full = { ...base, ...fn({ switch: [1, 'Boolean'], child_lock: [7, 'Boolean'], filter: [5, 'Integer', { min: 0, max: 100, unit: '%' }], filter_reset: [11, 'Boolean'] }) };
  const d = describeDevice(full);
  assert.deepEqual(d.parts.map((p) => p.type), ['purifier', 'filter']);
  assert.equal(d.parts[0].lock, 'child_lock');
  assert.equal(d.parts[1].reset, 'filter_reset');
  // Days left are not turned into a percent.
  const days = { ...base, ...fn({ switch: [1, 'Boolean'], filter_days: [16, 'Integer', { min: 0, max: 1000, unit: 'day' }] }) };
  assert.deepEqual(describeDevice(days).parts.map((p) => p.type), ['purifier']);
  // Nor is a life counted in days taken for a percent because its scale ends under 100.
  const ninety = { ...base, ...fn({ switch: [1, 'Boolean'], filter_life: [5, 'Integer', { min: 0, max: 90, unit: 'day' }] }) };
  assert.deepEqual(describeDevice(ninety).parts.map((p) => p.type), ['purifier']);
  const bare = { ...base, ...fn({ switch: [1, 'Boolean'], filter_life: [5, 'Integer', { min: 0, max: 90 }] }) };
  assert.deepEqual(describeDevice(bare).parts.map((p) => p.type), ['purifier'], 'no unit and not out of 100: not shown');

  records.purifier = full;
  const b = boot([{ id: full.id, name: 'Purifier' }], { deviceOptions: { [full.id]: { dps: { 1: true, 7: false, 5: 8 } } } });
  delete records.purifier;
  await b.platform.start();
  await waitFor(() => b.made[0]?.connected);
  const { Service, Characteristic } = b.api.hap;
  const acc = b.api.registered[0].accessory;
  const filter = acc.services.find((s) => s.UUID === Service.FilterMaintenance.UUID);
  await waitFor(() => filter.getCharacteristic(Characteristic.FilterLifeLevel).value === 8);
  assert.equal(filter.getCharacteristic(Characteristic.FilterChangeIndication).value, 1, 'a filter nearly used up asks to be changed');
  const purifier = acc.services.find((s) => s.UUID === Service.AirPurifier.UUID);
  await purifier.getCharacteristic(Characteristic.LockPhysicalControls).handleSetRequest(1);
  await filter.getCharacteristic(Characteristic.ResetFilterIndication).handleSetRequest(1);
  await waitFor(() => b.made[0].sent.length === 2);
  assert.deepEqual(b.made[0].sent, [{ 7: true }, { 11: true }]);
  b.platform.stop();
});

test('a key lookup the account did not answer is asked again soon, not after the long wait', async () => {
  let asked = 0;
  let internet = false;
  const newKey = 'm'.repeat(16);
  const b = boot([{ id: records.plug.id, name: 'Kitchen Boiler' }], {
    extra: {
      createCloud: () => ({ async devices() { asked += 1; if (!internet) { throw new Error('no internet'); } return [{ ...records.plug, localKey: newKey }]; } }),
      keyFailedMs: [30, 30], keyEveryMs: 60 * 60_000,
    },
  });
  b.platform.overrides.createDevice = (options) => new FakeTuya(options, { reachable: options.key === newKey });
  await b.platform.start();
  const link = () => b.platform.devices.get(records.plug.id).link;
  link().local.retrySteps = [10, 10, 10, 10];
  await waitFor(() => asked >= 2, 8000);
  assert.notEqual(readJson(b.paths.devices).devices[records.plug.id].localKey, newKey);
  internet = true;
  await waitFor(() => link().online && link().via === 'local', 8000);
  const answered = asked;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(asked, answered, 'once answered, the long wait holds');
  b.platform.stop();
});

test('the time left on a plug\'s timer can show in Apple Home as a number: minutes, on a light sensor, only when ticked', async () => {
  const timed = { ...records.plug, id: 'plug0000000000000009',
    functions: { ...records.plug.functions, countdown_1: { type: 'Integer', values: '{"unit":"s","min":0,"max":86400,"scale":0,"step":1}' } },
    dpMap: { ...records.plug.dpMap, countdown_1: { dp: 9, local: true } } };
  const { describeDevice } = await import('../src/capabilities/index.js');
  const part = describeDevice(timed).parts.find((p) => p.type === 'timer');
  assert.deepEqual([part.key, part.code, part.dp, part.optIn], ['timer_1', 'countdown_1', 9, true]);

  const { Service, Characteristic } = makeApi().hap;
  records.timed = timed;
  const off = boot([{ id: timed.id, name: 'Boiler' }], { deviceOptions: { [timed.id]: { dps: { 1: true, 9: 0 } } } });
  const on = boot([{ id: timed.id, name: 'Boiler', features: { timer_1: true } }], { deviceOptions: { [timed.id]: { dps: { 1: true, 9: 540 } } }, extra: { askMs: 40 } });
  delete records.timed;
  await off.platform.start();
  assert.equal(off.api.registered[0].accessory.services.some((s) => s.UUID === Service.LightSensor.UUID), false, 'not shown unless ticked');
  off.platform.stop();

  await on.platform.start();
  await waitFor(() => on.made[0]?.connected);
  const sensor = on.api.registered[0].accessory.services.find((s) => s.UUID === Service.LightSensor.UUID);
  assert.equal(sensor.displayName, 'Boiler Timer');
  const level = sensor.getCharacteristic(Characteristic.CurrentAmbientLightLevel);
  await waitFor(() => level.value === 9);
  // A device that changes the time by itself without saying so is asked.
  on.made[0].dps[9] = 1200;
  await waitFor(() => level.value === 20, 4000);
  on.made[0].dps[9] = 0;
  await waitFor(() => level.value === 0.0001, 4000);
  on.platform.stop();
});

test('the timer and the auto-off are two things, each with its own figure; the auto-off is counted from when the switch comes on', async () => {
  const inching = Buffer.from([1, 0x02, 0x58]).toString('base64'); // on, 600 seconds
  const timed = { ...records.plug, id: 'plug0000000000000010',
    functions: { ...records.plug.functions, countdown_1: { type: 'Integer', values: '{"unit":"s","min":0,"max":86400,"scale":0,"step":1}' }, switch_inching: { type: 'String', values: '{}' } },
    dpMap: { ...records.plug.dpMap, countdown_1: { dp: 9, local: true }, switch_inching: { dp: 44, local: true } } };
  records.timed2 = timed;
  const b = boot([{ id: timed.id, name: 'Boiler', features: { timer_1: true, autooff_1: true } }], { deviceOptions: { [timed.id]: { dps: { 1: false, 9: 0, 44: inching } } }, extra: { askMs: 30 } });
  delete records.timed2;
  await b.platform.start();
  await waitFor(() => b.made[0]?.connected);
  const { Service, Characteristic } = b.api.hap;
  const acc = b.api.registered[0].accessory;
  // Two different things, each with its own figure.
  const figure = (key) => acc.services.find((s) => s.UUID === Service.LightSensor.UUID && s.subtype === key).getCharacteristic(Characteristic.CurrentAmbientLightLevel);
  const level = figure('autooff_1');
  const timer = figure('timer_1');
  assert.deepEqual(acc.services.filter((s) => s.UUID === Service.LightSensor.UUID).map((s) => s.displayName), ['Boiler Timer', 'Boiler Inch']);
  await waitFor(() => level.value === 0.0001);
  // Switched on: ten minutes until the auto-off.
  b.made[0].dps[1] = true;
  await waitFor(() => level.value === 10, 4000);
  assert.ok(Number.isFinite(acc.context.kept['autooff_1:onAt']), 'the moment is kept with the accessory, for after a restart');
  // A timer set meanwhile has its own figure; the auto-off's is not touched by it.
  b.made[0].dps[9] = 120;
  await waitFor(() => timer.value === 2, 4000);
  assert.equal(level.value, 10);
  // Switched off: nothing is left.
  b.made[0].dps[1] = false;
  b.made[0].dps[9] = 0;
  await waitFor(() => level.value === 0.0001 && timer.value === 0.0001, 4000);
  assert.equal(acc.context.kept['autooff_1:onAt'], undefined);
  b.platform.stop();
});

test('a timer can be an accessory of its own, so it sits in another room; changing the choice moves it, without a restart', async () => {
  const timed = { ...records.plug, id: 'plug0000000000000011',
    functions: { ...records.plug.functions, countdown_1: { type: 'Integer', values: '{"unit":"s","min":0,"max":86400,"scale":0,"step":1}' } },
    dpMap: { ...records.plug.dpMap, countdown_1: { dp: 9, local: true } } };
  records.timed3 = timed;
  const entry = { id: timed.id, name: 'Roast' };
  const b = boot([{ ...entry, features: { timer_1: 'own' } }], { deviceOptions: { [timed.id]: { dps: { 1: true, 9: 1800 } } }, extra: { askMs: 40 } });
  await b.platform.start();
  await waitFor(() => b.made[0]?.connected);
  const { Service, Characteristic } = b.api.hap;
  const names = () => b.api.registered.map((r) => r.accessory.displayName);
  assert.deepEqual(names(), ['Roast', 'Roast Timer']);
  const [plug, timer] = b.api.registered.map((r) => r.accessory);
  assert.equal(plug.services.some((s) => s.UUID === Service.LightSensor.UUID), false, 'not in the plug any more');
  const sensor = timer.services.find((s) => s.UUID === Service.LightSensor.UUID);
  await waitFor(() => sensor.getCharacteristic(Characteristic.CurrentAmbientLightLevel).value === 30);

  // With the plug instead: the accessory of its own leaves, the sensor joins the plug.
  b.platform.apply({ ...b.config, devices: [{ ...entry, features: { timer_1: true } }] });
  assert.deepEqual(b.api.unregistered.map((a) => a.displayName), ['Roast Timer']);
  assert.equal(plug.services.some((s) => s.UUID === Service.LightSensor.UUID), true);
  // Not shown at all.
  b.platform.apply({ ...b.config, devices: [entry] });
  assert.equal(plug.services.some((s) => s.UUID === Service.LightSensor.UUID), false);
  // And back as its own: the same identity as before.
  b.platform.apply({ ...b.config, devices: [{ ...entry, features: { timer_1: 'own' } }] });
  assert.equal(b.api.registered.at(-1).accessory.UUID, timer.UUID);
  delete records.timed3;
  b.platform.stop();
});

test('Inching time left: shown only when the moment the switch came on is really known', async () => {
  const { wirePart } = await import('../src/homekit/parts.js');
  const api = makeApi();
  const { Service, Characteristic } = api.hap;
  const inching = (on, seconds) => Buffer.from([on ? 1 : 0, seconds >> 8, seconds & 255]).toString('base64');
  const state = { switch_1: false, switch_inching: inching(true, 600) };
  let reachable = true;
  const keep = {};
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  try {
    const service = new Service.LightSensor('Boiler Inching Timer', 'autooff_1');
    const ctx = { hap: api.hap, options: {}, keep, read: (code, fallback) => { if (!reachable) { throw new Error('offline'); } return state[code] ?? fallback; }, send: async () => {} };
    const show = wirePart(ctx, { key: 'autooff_1', type: 'autooff', of: 'switch_1', inching: 'switch_inching', channel: 0 }, service);
    const figure = () => { try { show(); } catch { /* out of reach */ } return service.getCharacteristic(Characteristic.CurrentAmbientLightLevel).value; };
    assert.equal(figure(), 0.0001);
    // Watched going on: ten minutes, then counting down.
    clock += 15_000; state.switch_1 = true;
    assert.equal(figure(), 10);
    clock += 4 * 60_000;
    assert.equal(figure(), 6);
    // The device turns itself off at the end.
    clock += 6 * 60_000; state.switch_1 = false;
    assert.equal(figure(), 0.0001);
    // Out of reach for five minutes; found on afterwards: when it came on is not known.
    reachable = false; clock += 5 * 60_000; figure();
    reachable = true; state.switch_1 = true;
    assert.equal(figure(), 0.0001, 'no figure rather than a wrong one');
    // Switched again while watched: known again.
    clock += 15_000; state.switch_1 = false; figure();
    clock += 15_000; state.switch_1 = true;
    assert.equal(figure(), 10);
    // Inching turned off in the device: nothing is left to count.
    state.switch_inching = inching(false, 600);
    assert.equal(figure(), 0.0001);
    // Each switch has its own time: the second one of a device with two.
    show.stop();
    const two = new Service.LightSensor('USB Inching Timer', 'autooff_usb1');
    const state2 = { switch_usb1: false, switch_inching: Buffer.from([1, 0, 60, 1, 0x0e, 0x10]).toString('base64') };
    const show2 = wirePart({ ...ctx, keep: {}, read: (code, fallback) => state2[code] ?? fallback }, { key: 'autooff_usb1', type: 'autooff', of: 'switch_usb1', inching: 'switch_inching', channel: 1 }, two);
    show2(); clock += 15_000; state2.switch_usb1 = true; show2();
    assert.equal(two.getCharacteristic(Characteristic.CurrentAmbientLightLevel).value, 60);
    show2.stop();
  } finally {
    Date.now = realNow;
  }
});

test('Timer time left: follows what the device says, and counts down between two answers', async () => {
  const { wirePart } = await import('../src/homekit/parts.js');
  const api = makeApi();
  const { Service, Characteristic } = api.hap;
  const state = { countdown_1: 0 };
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  try {
    const service = new Service.LightSensor('Boiler Timer', 'timer_1');
    const show = wirePart({ hap: api.hap, options: {}, keep: {}, read: (code, fallback) => state[code] ?? fallback, send: async () => {} }, { key: 'timer_1', type: 'timer', code: 'countdown_1', divide: 1 }, service);
    const figure = () => { show(); return service.getCharacteristic(Characteristic.CurrentAmbientLightLevel).value; };
    assert.equal(figure(), 0.0001);
    state.countdown_1 = 300;
    assert.equal(figure(), 5);
    // A device that keeps saying the set time: counted down here.
    clock += 130_000;
    assert.equal(figure(), 3);
    // A device that says the time left: its word is taken.
    state.countdown_1 = 45;
    assert.equal(figure(), 1);
    clock += 50_000;
    assert.equal(figure(), 0.0001);
    state.countdown_1 = 0;
    assert.equal(figure(), 0.0001);
    show.stop();
  } finally {
    Date.now = realNow;
  }
});

test('a timer is named after its switch as the owner named it: the word typed for the part, or the device\'s name alone', async () => {
  const { describeDevice, withLabels, partName } = await import('../src/capabilities/index.js');
  const two = { ...records.toaster, id: 'toaster0000000000002',
    functions: { ...records.toaster.functions, countdown_1: { type: 'Integer', values: '{"unit":"s"}' }, countdown_usb1: { type: 'Integer', values: '{"unit":"s"}' } },
    dpMap: { ...records.toaster.dpMap, countdown_1: { dp: 9, local: true }, countdown_usb1: { dp: 10, local: true } } };
  const parts = describeDevice(two).parts;
  const names = (labels) => withLabels(parts, labels).filter((p) => p.type === 'timer').map((p) => partName('Kitchen Toaster', p));
  // As it comes, then with the owner's words: the main part alone, the other "Charger".
  const [firstKey, secondKey] = parts.filter((p) => p.type === 'outlet').map((p) => p.key);
  const asItComes = names({});
  assert.equal(asItComes.length, 2);
  assert.deepEqual(names({ [firstKey]: '', [secondKey]: 'Charger' }), ['Kitchen Toaster Timer', 'Kitchen Toaster Charger Tmr']);
  // A short word for the part leaves room for the whole word.
  assert.deepEqual(names({ [firstKey]: '', [secondKey]: 'USB' }), ['Kitchen Toaster Timer', 'Kitchen Toaster USB Timer']);
  // A word typed for the timer itself is taken as it is.
  assert.deepEqual(names({ [firstKey]: '', timer_1: 'Countdown' })[0], 'Kitchen Toaster Countdown');

  records.two = two;
  const b = boot([{ id: two.id, name: 'Kitchen Toaster', labels: { [firstKey]: '', [secondKey]: 'USB' }, features: { timer_1: 'own', timer_usb1: true } }]);
  delete records.two;
  await b.platform.start();
  const { Service } = b.api.hap;
  assert.deepEqual(b.api.registered.map((r) => r.accessory.displayName), ['Kitchen Toaster', 'Kitchen Toaster Timer']);
  assert.deepEqual(b.api.registered[0].accessory.services.filter((s) => s.UUID === Service.LightSensor.UUID).map((s) => s.displayName), ['Kitchen Toaster USB Timer']);
  b.platform.stop();
});

/** A home link whose commands wait until let go, one by one: `pending[i].ok()` or `.fail()`. */
function slowLocal() {
  const local = Object.assign(new EventEmitter(), { online: true, state: {}, pending: [], start() {}, stop() {} });
  local.set = (dps, { still = () => true } = {}) => new Promise((resolve, reject) => {
    local.pending.push({
      dps,
      ok: () => {
        const changed = {};
        for (const [dp, value] of Object.entries(dps)) {
          if (still(dp)) { local.state[dp] = value; changed[dp] = value; }
        }
        if (Object.keys(changed).length) local.emit('state', local.state, changed);
        resolve();
      },
      fail: () => reject(new Error('The device did not answer the command in time.')),
    });
  });
  return local;
}

test('hybrid: an "on" that times out is not sent again through the cloud after a newer "off" went', async () => {
  const local = slowLocal();
  const hub = new FakeHub({ dev1: true });
  hub.up();
  const channel = new DeviceChannel({ id: 'dev1', mode: 'hybrid', dps: { switch_1: 1 }, local, hub, holdMs: 0 });
  channel.start();
  const on = channel.set({ switch_1: true });
  const off = channel.set({ switch_1: false });
  local.pending[1].ok(); // the newer "off" goes through at home
  await off;
  local.pending[0].fail(); // the older "on" then times out
  await on;
  assert.deepEqual(hub.sent, [], 'nothing is sent through the cloud');
  assert.equal(channel.state.switch_1, false);
});

test('hybrid: of a command that times out, only the codes no newer command took go through the cloud', async () => {
  const local = slowLocal();
  const hub = new FakeHub({ dev1: true });
  hub.up();
  const channel = new DeviceChannel({ id: 'dev1', mode: 'hybrid', dps: { switch_1: 1, bright_value: 2 }, local, hub, holdMs: 0 });
  channel.start();
  const both = channel.set({ switch_1: true, bright_value: 500 });
  const off = channel.set({ switch_1: false });
  local.pending[1].ok();
  await off;
  local.pending[0].fail();
  await both;
  assert.deepEqual(hub.sent.map(([, commands]) => commands), [[{ code: 'bright_value', value: 500 }]]);
  assert.equal(channel.state.switch_1, false);
  assert.equal(channel.state.bright_value, 500);
});

test('a late answer to an older command is not shown over a newer one', async () => {
  const local = slowLocal();
  const channel = new DeviceChannel({ id: 'dev1', mode: 'local', dps: { switch_1: 1 }, local, holdMs: 0 });
  channel.start();
  const on = channel.set({ switch_1: true });
  const off = channel.set({ switch_1: false });
  local.pending[1].ok();
  await off;
  local.pending[0].ok(); // the "on" answers after the "off"
  await on;
  assert.equal(channel.state.switch_1, false);
});

test('a command that alone holds its code still goes through the cloud when home times out', async () => {
  const local = slowLocal();
  const hub = new FakeHub({ dev1: true });
  hub.up();
  const channel = new DeviceChannel({ id: 'dev1', mode: 'hybrid', dps: { switch_1: 1 }, local, hub, holdMs: 0 });
  channel.start();
  const on = channel.set({ switch_1: true });
  local.pending[0].fail();
  await on;
  assert.deepEqual(hub.sent.map(([, commands]) => commands), [[{ code: 'switch_1', value: true }]]);
  assert.equal(channel.state.switch_1, true);
});
