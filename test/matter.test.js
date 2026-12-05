import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { TuyaEasyPlatform } from '../src/platform.js';
import { pluginPaths, writeJson } from '../src/storage.js';
import { realMatter } from './support-matter.js';
import { FakeScanner, FakeTuya, makeApi, quietLog, records, tmpDir, waitFor } from './support.js';

let real;
// Where the Matter server cannot be built at all (no network stack for it), these are skipped
// and said so, rather than failed for a reason that is not the plugin's.
before(async () => { real = await realMatter(tmpDir()).catch(() => null); });
after(async () => { await real?.stop(); });
// One Matter server for every test, as one bridge has one: emptied between tests.
afterEach(async () => {
  if (!real) {
    return;
  }
  const left = real.server.getAccessories();
  if (left.length) {
    await real.server.unregisterPlatformAccessories('x', 'y', left);
  }
});

async function open(record, dps, { via, extra = {}, withMatter = true } = {}) {
  const storage = tmpDir();
  const api = makeApi(storage);
  if (withMatter) {
    Object.defineProperty(api, 'matter', { value: real.matter, configurable: true });
    api.isMatterEnabled = () => true;
  }
  writeJson(pluginPaths(storage).devices, { devices: { [record.id]: record }, savedAt: 1 });
  const made = [];
  const config = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'local', ...(via ? { via } : {}), devices: [{ id: record.id, name: record.name, ...extra }] };
  const platform = new TuyaEasyPlatform(quietLog, config, api, {
    createScanner: () => new FakeScanner({ [record.id]: { id: record.id, ip: '192.168.1.50', version: '3.4' } }),
    createDevice: (options) => { const d = new FakeTuya(options, { dps }); made.push(d); return d; },
    graceMs: 40, watch: false, matterSweepMs: 20, homeAskMs: 60_000,
  });
  await platform.start();
  await waitFor(() => made[0]?.connected);
  await new Promise((r) => { setTimeout(r, 60); });
  const at = (key) => platform.matterSide?.where(record.id, key) ?? {};
  const uuid = (key) => at(key).uuid;
  return { api, platform, config, made, uuid, at, state: (key, cluster) => real.server.getAccessoryState(at(key).uuid, cluster, at(key).partId), command: (key, cluster, name, args) => real.server.triggerCommand(at(key).uuid, cluster, name, args, at(key).partId) };
}
const shape = (api) => api.registered.map((r) => [r.accessory.UUID, r.accessory.services.map((s) => `${s.UUID}/${s.subtype ?? ''}`)]);

test('HomeKit is the same with Matter switched on for the bridge and the device left on HomeKit', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const dps = { 1: true, 9: 0 };
  const plain = await open(records.plug, dps, { withMatter: false });
  const withIt = await open(records.plug, dps);
  assert.deepEqual(shape(withIt.api), shape(plain.api));
  assert.equal(real.server.getAccessory(withIt.uuid('switch_1')), undefined, 'nothing over Matter until it is chosen');
  plain.platform.stop();
  withIt.platform.stop();
});

test('a plug shown both ways: one state, commands from either side, HomeKit untouched', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.plug, { 1: false, 9: 0 }, { extra: { via: 'both' } });
  const { Service: S, Characteristic: C } = b.api.hap;
  assert.equal(b.api.registered.length, 1, 'still in HomeKit');
  assert.equal(b.state('switch_1', 'onOff').onOff, false);

  await b.command('switch_1', 'onOff', 'on');
  await waitFor(() => b.made[0].sent.length === 1);
  assert.deepEqual(b.made[0].sent[0], { 1: true });
  const on = b.api.registered[0].accessory.getServiceById(S.Outlet, 'switch_1').getCharacteristic(C.On);
  await waitFor(() => on.value === true && b.state('switch_1', 'onOff').onOff === true);

  // Switched at the device (or from HomeKit): Matter follows.
  b.made[0].press({ 1: false });
  await waitFor(() => b.state('switch_1', 'onOff').onOff === false);
  b.platform.stop();
});

test('a colour light over Matter: level, warmth and colour go through the same conversions', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.bulb, { 20: true, 21: 'white', 22: 500, 23: 0, 24: '000003e803e8' }, { via: 'both' });
  await waitFor(() => b.state('light', 'levelControl')?.currentLevel > 1);
  assert.ok(Math.abs(b.state('light', 'levelControl').currentLevel - 127) <= 3, 'half brightness');
  await b.command('light', 'levelControl', 'moveToLevel', { level: 254, transitionTime: 0, optionsMask: {}, optionsOverride: {} });
  await waitFor(() => b.made[0].sent.some((s) => s[22] === 1000));
  await b.command('light', 'colorControl', 'moveToColorTemperature', { colorTemperatureMireds: 300, transitionTime: 0, optionsMask: {}, optionsOverride: {} });
  await waitFor(() => b.made[0].sent.some((s) => 23 in s));
  b.platform.stop();
});

test('a device moved to Matter alone leaves HomeKit, and comes back when chosen again', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.plug, { 1: true, 9: 0 }, { extra: { via: 'matter' } });
  assert.equal(b.api.registered.length, 0, 'not in HomeKit');
  assert.equal(b.state('switch_1', 'onOff').onOff, true);
  await b.command('switch_1', 'onOff', 'off');
  await waitFor(() => b.made[0].sent.length === 1);

  b.platform.apply({ ...b.config, devices: [{ id: records.plug.id, name: records.plug.name }] });
  assert.equal(b.api.registered.length, 1, 'back in HomeKit');
  await waitFor(() => real.server.getAccessory(b.uuid('switch_1')) === undefined, 3000);
  b.platform.stop();
});

test('an air conditioner, a curtain and a fan are taken by the Matter server as they are built', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const ac = await open(records.ac, { 1: true, 2: 240, 3: 265, 4: 'cold', 5: 'mid', 6: false }, { via: 'both' });
  await waitFor(() => ac.state('climate', 'thermostat')?.occupiedCoolingSetpoint === 2400);
  assert.equal(ac.state('climate', 'thermostat').systemMode, 3);
  await real.server.updateAccessoryState(ac.uuid('climate'), 'thermostat', { occupiedCoolingSetpoint: 2200 }, undefined, { callHandlers: true });
  await waitFor(() => ac.made[0].sent.some((s) => s[2] === 220));
  ac.platform.stop();

  const curtain = await open(records.curtain, { 1: 'stop', 2: 30, 3: 30 }, { via: 'both' });
  await waitFor(() => curtain.state('cover', 'windowCovering') !== undefined);
  await curtain.command('cover', 'windowCovering', 'upOrOpen');
  await waitFor(() => curtain.made[0].sent.length >= 1);
  curtain.platform.stop();

  const fan = await open(records.fan, { 1: true, 3: 2 }, { via: 'both' });
  await waitFor(() => fan.state('fan', 'fanControl') !== undefined);
  fan.platform.stop();

  const warn = quietLog.lines.filter(([level, m]) => level === 'warn' && /Matter/.test(m));
  assert.deepEqual(warn, []);
});

test('a plug with power readings carries them over Matter in its units', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.plug, { 1: true, 9: 0, 19: 1150 }, { via: 'both' });
  await waitFor(() => b.state('switch_1', 'electricalPowerMeasurement')?.activePower > 0);
  const power = b.state('switch_1', 'electricalPowerMeasurement');
  assert.equal(power.activePower, 115_000, '115 W in mW');
  b.platform.stop();
});

test('a device with several parts is one Matter accessory holding them, as in HomeKit', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.toaster, { 1: false, 7: false }, { extra: { via: 'both' } });
  const socket = b.at('switch_1');
  const usb = b.at('switch_usb1');
  assert.ok(socket.uuid && socket.uuid === usb.uuid, 'one accessory');
  assert.equal(socket.partId, 'switch_1');
  assert.equal(usb.partId, 'switch_usb1');
  assert.equal(b.state('switch_1', 'onOff').onOff, false);
  assert.equal(b.state('switch_usb1', 'onOff').onOff, false);

  // A command on one part reaches that part alone.
  await b.command('switch_usb1', 'onOff', 'on');
  await waitFor(() => b.made[0].sent.length === 1);
  assert.deepEqual(b.made[0].sent[0], { 7: true });
  await waitFor(() => b.state('switch_usb1', 'onOff').onOff === true);
  assert.equal(b.state('switch_1', 'onOff').onOff, false);

  // Switched at the device: the right part follows.
  b.made[0].press({ 1: true });
  await waitFor(() => b.state('switch_1', 'onOff').onOff === true);

  // What an earlier version showed for it, one accessory for each part, is swept.
  const old = b.platform.matterSide.uuid(records.toaster.id, 'switch_1');
  assert.notEqual(old, socket.uuid);
  b.platform.matterSide.configure({ UUID: old });
  assert.equal(await b.platform.matterSide.sweep(), 1);
  assert.equal(b.state('switch_1', 'onOff').onOff, true, 'the accessory shown now is kept');
  const warn = quietLog.lines.filter(([level, m]) => level === 'warn' && /Matter/.test(m));
  assert.deepEqual(warn, []);
  b.platform.stop();
});

test('power readings stay with their part inside an accessory of several parts', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const record = {
    ...records.plug,
    id: 'plug0000000000000009',
    name: 'Kitchen Roast',
    functions: { ...records.plug.functions, switch_usb1: { type: 'Boolean', values: '{}' } },
    dpMap: { ...records.plug.dpMap, switch_usb1: { dp: 7, local: true } },
    status: { ...records.plug.status, switch_usb1: false },
  };
  const b = await open(record, { 1: true, 7: false, 9: 0, 19: 1150 }, { extra: { via: 'both' } });
  assert.equal(b.at('switch_1').partId, 'switch_1', 'one accessory, the socket a part of it');
  await waitFor(() => b.state('switch_1', 'electricalPowerMeasurement')?.activePower > 0);
  assert.equal(b.state('switch_1', 'electricalPowerMeasurement').activePower, 115_000, '115 W in mW');
  assert.equal(b.state('switch_usb1', 'electricalPowerMeasurement'), undefined);
  b.platform.stop();
});
