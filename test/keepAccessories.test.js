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
  await waitFor(async () => (await contact().handleGetRequest()) === 1);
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
