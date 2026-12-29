import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { wirePart } from '../src/homekit/parts.js';
import { TuyaEasyPlatform } from '../src/platform.js';
import { joinBrought, pluginPaths, writeJson } from '../src/storage.js';
import { FakeHub, FakeScanner, FakeTuya, makeApi, quietLog, records, tmpDir, waitFor } from './support.js';

test('the account link ending keeps every accessory: one that needs the cloud is shown as not responding', async () => {
  const storage = tmpDir();
  const configPath = path.join(storage, 'config.json');
  const api = makeApi(storage);
  const paths = pluginPaths(storage);
  const plug = { id: records.plug.id, name: 'Kitchen Boiler' };
  const door = { id: records.sensor.id, name: 'Door' };
  writeJson(paths.devices, { devices: { [records.plug.id]: records.plug, [records.sensor.id]: records.sensor }, savedAt: 1 });
  writeJson(paths.account, { endpoint: 'https://x', refreshToken: 'r', accessToken: 'a', uid: 'u1', linkedAt: 1 });
  const block = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'hybrid', devices: [plug, door] };
  fs.writeFileSync(configPath, JSON.stringify({ platforms: [block] }));
  const platform = new TuyaEasyPlatform(quietLog, block, api, {
    createScanner: () => new FakeScanner({ [records.plug.id]: { id: records.plug.id, ip: '192.168.1.40', version: '3.3' } }),
    createDevice: (options) => new FakeTuya(options),
    createHub: () => new FakeHub({ [records.plug.id]: true, [records.sensor.id]: true }),
    configPath, needAccount: true, graceMs: 40, holdMs: 15,
  });
  await platform.start();
  await waitFor(() => platform.devices.size === 2);
  const shown = new Map(api.registered.map(({ accessory }) => [accessory.UUID, accessory]));
  // Homebridge hands the accessories back as it would at the next start.
  shown.forEach((a) => platform.cached.set(a.UUID, a));
  // The settings page found the link ended and took the account away.
  fs.rmSync(paths.account);
  await waitFor(() => platform.mode === 'local' && platform.devices.size === 1, 8000);
  assert.equal(api.unregistered.length, 0, 'no accessory leaves Apple Home');
  const doorAccessory = [...shown.values()].find((a) => a.services.some((s) => s.UUID === api.hap.Service.ContactSensor.UUID));
  const state = doorAccessory.getService(api.hap.Service.ContactSensor).getCharacteristic(api.hap.Characteristic.ContactSensorState);
  await assert.rejects(state.handleGetRequest(), 'shown as not responding');
  // Taken out of the settings by the owner: only then it leaves.
  block.devices = [plug];
  fs.writeFileSync(configPath, JSON.stringify({ platforms: [block] }));
  await waitFor(() => api.unregistered.length === 1, 8000);
  assert.equal(api.unregistered[0].UUID, doorAccessory.UUID);
  platform.stop();
});

test('a detail missing this time is kept from before; a new device without it is marked, not emptied', () => {
  const before = { ...records.plug, name: 'Old name' };
  const joined = joinBrought({ [records.plug.id]: before }, [
    { ...records.plug, name: 'New name', functions: {}, statusRange: {}, dpMap: {}, incomplete: ['functions', 'dataPoints'] },
    { ...records.bulb, functions: {}, statusRange: {}, incomplete: ['functions'] },
  ], 5);
  assert.equal(joined[records.plug.id].name, 'New name');
  assert.deepEqual(joined[records.plug.id].functions, records.plug.functions);
  assert.deepEqual(joined[records.plug.id].dpMap, records.plug.dpMap);
  assert.equal(joined[records.plug.id].incomplete, undefined);
  assert.deepEqual(joined[records.bulb.id].incomplete, ['functions']);
});

test('a garage door or a leak sensor whose state is not known yet is not responding, not "closed" or "no leak"', async () => {
  const api = makeApi(tmpDir());
  const { Service, Characteristic: C } = api.hap;
  const state = {};
  const ctx = { hap: api.hap, read: (code, fallback) => (code in state ? state[code] : fallback), send: async () => {}, options: {} };
  const leak = new Service.LeakSensor('Leak', 'leak');
  wirePart(ctx, { key: 'leak', type: 'sensor', sensor: 'leak', code: 'watersensor_state', on: ['alarm'] }, leak);
  const garage = new Service.GarageDoorOpener('Garage', 'garage');
  wirePart(ctx, { key: 'garage', type: 'garage', code: 'switch_1', contact: 'doorcontact_state' }, garage);
  await assert.rejects(leak.getCharacteristic(C.LeakDetected).handleGetRequest());
  await assert.rejects(garage.getCharacteristic(C.CurrentDoorState).handleGetRequest());
  await assert.rejects(garage.getCharacteristic(C.TargetDoorState).handleGetRequest());
  Object.assign(state, { watersensor_state: 'alarm', switch_1: false, doorcontact_state: false });
  assert.equal(await leak.getCharacteristic(C.LeakDetected).handleGetRequest(), 1);
  assert.equal(await garage.getCharacteristic(C.CurrentDoorState).handleGetRequest(), C.CurrentDoorState.CLOSED);
});

test('a cloud device opened again (its name saved) shows the cloud\'s last value, and its present state is asked for', async () => {
  const storage = tmpDir();
  const configPath = path.join(storage, 'config.json');
  const api = makeApi(storage);
  const paths = pluginPaths(storage);
  const door = { id: records.sensor.id, name: 'Door' };
  // Brought weeks ago while the door was shut.
  writeJson(paths.devices, { devices: { [records.sensor.id]: records.sensor }, savedAt: 1 });
  writeJson(paths.account, { endpoint: 'https://x', refreshToken: 'r', accessToken: 'a', uid: 'u1', linkedAt: 1 });
  const block = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'hybrid', devices: [door] };
  fs.writeFileSync(configPath, JSON.stringify({ platforms: [block] }));
  const hub = new FakeHub({ [records.sensor.id]: true });
  const platform = new TuyaEasyPlatform(quietLog, block, api, {
    createScanner: () => new FakeScanner({}), createDevice: (options) => new FakeTuya(options), createHub: () => hub,
    configPath, needAccount: true, graceMs: 40, holdMs: 15,
  });
  await platform.start();
  await waitFor(() => platform.devices.size === 1);
  const contact = () => platform.devices.get(records.sensor.id).accessory.getService(api.hap.Service.ContactSensor).getCharacteristic(api.hap.Characteristic.ContactSensorState);
  hub.report(records.sensor.id, [{ code: 'doorcontact_state', value: true }]);
  // Not responding until a value comes in this run, then open.
  await waitFor(async () => (await contact().handleGetRequest().catch(() => null)) === 1);
  hub.asked = [];
  // The owner renames it in the settings: the device is opened again.
  block.devices = [{ ...door, name: 'Front Door' }];
  platform.apply(block);
  await waitFor(() => platform.devices.get(records.sensor.id)?.name === 'Front Door' && platform.devices.get(records.sensor.id).link.started, 4000);
  await waitFor(() => hub.asked.length > 0, 4000);
  assert.equal(await contact().handleGetRequest(), 1, 'still open, not the shut door from when it was brought');
  assert.deepEqual(hub.asked, [records.sensor.id], 'its present state is asked for');
  platform.stop();
});

test('a device on the home network opened again tells Apple Home nothing until it has given its values in this run', async () => {
  const storage = tmpDir();
  const api = makeApi(storage);
  const paths = pluginPaths(storage);
  // Brought while the plug was on; it is off now.
  writeJson(paths.devices, { devices: { [records.plug.id]: { ...records.plug, status: { switch_1: true } } }, savedAt: 1 });
  const plug = { id: records.plug.id, name: 'Kitchen Boiler' };
  const config = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'local', devices: [plug] };
  const made = [];
  const platform = new TuyaEasyPlatform(quietLog, config, api, {
    createScanner: () => new FakeScanner({ [records.plug.id]: { id: records.plug.id, ip: '192.168.1.40', version: '3.3' } }),
    createDevice: (options) => { const d = new FakeTuya(options, { dps: { 1: false }, quiet: true }); made.push(d); return d; },
    graceMs: 40,
  });
  await platform.start();
  await waitFor(() => made[0]?.connected);
  const on = () => platform.devices.get(records.plug.id).accessory.getService(api.hap.Service.Outlet).getCharacteristic(api.hap.Characteristic.On);
  const told = [];
  on().on('change', ({ newValue }) => told.push(newValue));
  await new Promise((resolve) => setTimeout(resolve, 100)); // online, no values yet
  await assert.rejects(on().handleGetRequest(), 'not responding rather than the old "on"');
  assert.deepEqual(told, [], 'nothing old is sent to Apple Home');
  made[0].answer();
  await waitFor(async () => (await on().handleGetRequest().catch(() => null)) === false);
  assert.ok(!told.includes(true), 'never shown on');
  platform.stop();
});

test('an outlet kept while its device could not be reached answers "In Use" again once the device is back', async () => {
  const storage = tmpDir();
  const configPath = path.join(storage, 'config.json');
  const api = makeApi(storage);
  const paths = pluginPaths(storage);
  const plug = { id: records.plug.id, name: 'Kitchen Boiler' };
  writeJson(paths.devices, { devices: { [records.plug.id]: { ...records.plug, sub: true } }, savedAt: 1 });
  const block = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'hybrid', devices: [plug] };
  fs.writeFileSync(configPath, JSON.stringify({ platforms: [block] }));
  writeJson(paths.account, { endpoint: 'https://x', refreshToken: 'r', accessToken: 'a', uid: 'u1', linkedAt: 1 });
  const hub = new FakeHub({ [records.plug.id]: true });
  const platform = new TuyaEasyPlatform(quietLog, block, api, {
    createScanner: () => new FakeScanner({}), createDevice: (options) => new FakeTuya(options), createHub: () => hub,
    configPath, needAccount: true, graceMs: 40, holdMs: 15,
  });
  await platform.start();
  await waitFor(() => platform.devices.size === 1);
  const accessory = api.registered[0].accessory;
  platform.cached.set(accessory.UUID, accessory);
  const inUse = () => accessory.getService(api.hap.Service.Outlet).getCharacteristic(api.hap.Characteristic.OutletInUse);
  fs.rmSync(paths.account); // the link ended: kept, not responding
  await waitFor(() => platform.devices.size === 0, 8000);
  await assert.rejects(inUse().handleGetRequest());
  writeJson(paths.account, { endpoint: 'https://x', refreshToken: 'r', accessToken: 'a', uid: 'u1', linkedAt: 2 });
  await waitFor(() => platform.devices.size === 1, 8000);
  assert.equal(await inUse().handleGetRequest(), true, 'answers again without a restart');
  platform.stop();
});

test('a sensor waits for its own first value: one value from the device does not let the old reading through', async () => {
  const storage = tmpDir();
  const api = makeApi(storage);
  const fnOf = (type, values = {}) => ({ type, values: JSON.stringify(values) });
  const kettle = {
    ...records.plug, id: 'plugtemp000000000046', name: 'Kettle',
    functions: { switch_1: fnOf('Boolean') },
    statusRange: { switch_1: fnOf('Boolean'), temp_current: fnOf('Integer', { min: 0, max: 1000, scale: 1, unit: '℃' }) },
    dpMap: { switch_1: { dp: 1, local: true }, temp_current: { dp: 6, local: true } },
    status: { switch_1: true, temp_current: 250 }, // 25 °C when it was brought
  };
  writeJson(pluginPaths(storage).devices, { devices: { [kettle.id]: kettle }, savedAt: 1 });
  const config = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'local', devices: [{ id: kettle.id, name: 'Kettle' }] };
  const made = [];
  const platform = new TuyaEasyPlatform(quietLog, config, api, {
    createScanner: () => new FakeScanner({ [kettle.id]: { id: kettle.id, ip: '192.168.1.41', version: '3.4' } }),
    createDevice: (options) => { const d = new FakeTuya(options, { dps: { 1: true, 6: 297 }, quiet: true }); made.push(d); return d; },
    graceMs: 40,
  });
  await platform.start();
  await waitFor(() => made[0]?.connected);
  const accessory = () => platform.devices.get(kettle.id).accessory;
  const temp = () => accessory().getService(api.hap.Service.TemperatureSensor).getCharacteristic(api.hap.Characteristic.CurrentTemperature);
  const on = () => accessory().services.find((s) => s.testCharacteristic(api.hap.Characteristic.On)).getCharacteristic(api.hap.Characteristic.On);
  const told = [];
  temp().on('change', ({ newValue }) => told.push(newValue));
  await new Promise((r) => { setTimeout(r, 100); });
  made[0].press({ 1: false }); // only the switch is heard
  await new Promise((r) => { setTimeout(r, 100); });
  await waitFor(async () => (await on().handleGetRequest().catch(() => null)) === false);
  await assert.rejects(temp().handleGetRequest(), 'not responding rather than the old 25 °C');
  assert.ok(!told.includes(25), 'the old reading is never sent');
  made[0].press({ 6: 297 });
  await waitFor(async () => Math.abs((await temp().handleGetRequest().catch(() => 0)) - 29.7) < 0.01);
  assert.ok(!told.includes(25));
  platform.stop();
});
