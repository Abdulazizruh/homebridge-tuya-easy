import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { TuyaEasyPlatform } from '../src/platform.js';
import { UUID_NAMESPACE } from '../src/settings.js';
import { pluginPaths, writeJson } from '../src/storage.js';
import { FakeScanner, FakeTuya, makeApi, quietLog, records, tmpDir, waitFor } from './support.js';

function boot(devices, extra = {}) {
  const storage = tmpDir();
  const api = makeApi(storage);
  const paths = pluginPaths(storage);
  writeJson(paths.devices, { devices: Object.fromEntries(Object.values(records).map((r) => [r.id, r])), savedAt: 1 });
  const seen = Object.fromEntries(Object.values(records).map((r, i) => [r.id, { id: r.id, ip: `192.168.1.${40 + i}`, version: '3.3' }]));
  const config = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'local', devices };
  const platform = new TuyaEasyPlatform(quietLog, config, api, {
    createScanner: () => new FakeScanner(seen),
    createDevice: (options) => new FakeTuya(options),
    graceMs: 40, watch: false, homeAskMs: 30, homeMarkMs: 40, homeGapMs: 0,
    ...extra,
  });
  return { api, platform, paths, config };
}

/** The toaster as Homebridge kept it from a run when both its parts were shown. */
function kept(api, extra = []) {
  const { Service } = api.hap;
  const accessory = new api.platformAccessory('Kitchen Toaster', api.hap.uuid.generate(UUID_NAMESPACE + records.toaster.id));
  for (const key of ['switch_1', 'switch_usb1', ...extra]) {
    accessory.addService(Service.Outlet, key, key);
  }
  return accessory;
}
const keys = (accessory) => accessory.services.filter((s) => s.subtype).map((s) => s.subtype);
const asked = () => quietLog.lines.filter(([, m]) => /Asking the Home app to read every accessory again/.test(m)).map(([, m]) => m);

test('a part switched off in the settings is out of the kept accessory before the bridge is shown', async () => {
  quietLog.lines.length = 0;
  const { api, platform } = boot([{ id: records.toaster.id, name: 'Kitchen Toaster', features: { switch_usb1: false } }]);
  const accessory = kept(api);
  const uuid = accessory.UUID;
  platform.configureAccessory(accessory); // Homebridge calls this before it shows the bridge, and before start()
  assert.deepEqual(keys(accessory), ['switch_1'], 'gone before start');
  assert.equal(accessory.UUID, uuid);

  await platform.start();
  assert.equal(api.unregistered.length, 0, 'the device itself stays');
  assert.equal(api.registered.length, 0, 'and is the kept one, not a new one');
  await waitFor(() => asked().length === 1);
  assert.match(asked()[0], /removed at start/);
  platform.stop();
});

test('a part that is not known for certain is left in the kept accessory', () => {
  const { api, platform } = boot([{ id: records.toaster.id, name: 'Kitchen Toaster' }]);
  const accessory = kept(api, ['something_else']);
  platform.configureAccessory(accessory);
  assert.deepEqual(keys(accessory), ['switch_1', 'switch_usb1', 'something_else']);

  // A device whose record is not on the disk: nothing is known, nothing is removed.
  const other = boot([{ id: 'unknown0000000000001', name: 'Mystery', features: { switch_1: false } }]);
  const stray = new other.api.platformAccessory('Mystery', other.api.hap.uuid.generate(`${UUID_NAMESPACE}unknown0000000000001`));
  stray.addService(other.api.hap.Service.Outlet, 'switch_1', 'switch_1');
  other.platform.configureAccessory(stray);
  assert.deepEqual(keys(stray), ['switch_1']);
});

test('refreshing Apple Home changes each accessory twice and leaves nothing behind', async () => {
  quietLog.lines.length = 0;
  const { api, platform } = boot([{ id: records.toaster.id, name: 'Kitchen Toaster' }, { id: records.plug.id, name: 'Kitchen Boiler' }]);
  await platform.start();
  const { Service, Characteristic, ServiceEventTypes } = api.hap;
  const infos = api.registered.map((r) => r.accessory.getService(Service.AccessoryInformation));
  const changes = infos.map(() => 0);
  infos.forEach((info, i) => info.on(ServiceEventTypes.SERVICE_CONFIGURATION_CHANGE, () => { changes[i] += 1; }));

  platform.refreshHome('a test');
  assert.ok(infos.every((info) => info.testCharacteristic(Characteristic.HardwareRevision)), 'the mark is put');
  assert.deepEqual(asked(), ['Asking the Home app to read every accessory again (a test).']);
  await waitFor(() => infos.every((info) => !info.testCharacteristic(Characteristic.HardwareRevision)));
  assert.deepEqual(changes, [2, 2], 'two changes of the configuration each');
  platform.stop();
});

test('a part removed while the bridge runs asks Apple Home once; a start with nothing removed asks nothing', async () => {
  quietLog.lines.length = 0;
  const toaster = { id: records.toaster.id, name: 'Kitchen Toaster' };
  const { api, platform, config } = boot([toaster]);
  await platform.start();
  await new Promise((resolve) => { setTimeout(resolve, 80); });
  assert.deepEqual(asked(), []);

  platform.apply({ ...config, devices: [{ ...toaster, features: { switch_usb1: false } }] });
  assert.deepEqual(keys(api.registered[0].accessory), ['switch_1']);
  await waitFor(() => asked().length === 1);
  assert.match(asked()[0], /a part was removed in the settings/);
  platform.stop();
});

test('a mark left by a refresh that a shutdown cut short is taken off at the next start', () => {
  const { api, platform } = boot([{ id: records.toaster.id, name: 'Kitchen Toaster' }]);
  const { Service, Characteristic } = api.hap;
  const accessory = kept(api);
  accessory.getService(Service.AccessoryInformation).setCharacteristic(Characteristic.HardwareRevision, '1.0');
  accessory.context.homeMark = true;
  platform.configureAccessory(accessory);
  assert.equal(accessory.getService(Service.AccessoryInformation).testCharacteristic(Characteristic.HardwareRevision), false);
});

test('an accessory that has a hardware revision from the start is not touched, and nothing else changes', async () => {
  const { api, platform } = boot([{ id: records.toaster.id, name: 'Kitchen Toaster' }, { id: records.plug.id, name: 'Kitchen Boiler' }]);
  const { Service, Characteristic, ServiceEventTypes } = api.hap;
  const accessory = kept(api);
  accessory.getService(Service.AccessoryInformation).setCharacteristic(Characteristic.HardwareRevision, '7.3');
  platform.configureAccessory(accessory);
  await platform.start();
  const all = [accessory, api.registered[0].accessory];
  const before = all.map((a) => [a.UUID, a.services.length]);
  const info = accessory.getService(Service.AccessoryInformation);
  let changes = 0;
  info.on(ServiceEventTypes.SERVICE_CONFIGURATION_CHANGE, () => { changes += 1; });

  assert.equal(platform.refreshHome('a test'), true);
  await new Promise((resolve) => { setTimeout(resolve, 120); });
  assert.equal(info.getCharacteristic(Characteristic.HardwareRevision).value, '7.3');
  assert.equal(changes, 0);
  assert.deepEqual(all.map((a) => [a.UUID, a.services.length]), before, 'the same accessories with the same services');
  assert.equal(api.unregistered.length, 0);
  platform.stop();
});

test('a second request within thirty seconds is left out', async () => {
  quietLog.lines.length = 0;
  const { platform } = boot([{ id: records.toaster.id, name: 'Kitchen Toaster' }], { homeGapMs: 30_000 });
  await platform.start();
  assert.equal(platform.refreshHome('first'), true);
  assert.equal(platform.refreshHome('second'), false);
  assert.deepEqual(asked(), ['Asking the Home app to read every accessory again (first).']);
  platform.stop();
});

test('the file the settings page writes starts it, and the watching ends with the plugin', async () => {
  quietLog.lines.length = 0;
  const configPath = path.join(tmpDir(), 'config.json');
  const devices = [{ id: records.toaster.id, name: 'Kitchen Toaster' }];
  fs.writeFileSync(configPath, JSON.stringify({ platforms: [{ platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'local', devices }] }));
  const { platform, paths } = boot(devices, { watch: true, configPath });
  await platform.start();
  // The watcher takes its first look a moment after it starts: the press comes after that.
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  let at = Date.now();
  const press = setInterval(() => { at += 1000; writeJson(paths.homeRefresh, { at }); fs.utimesSync(paths.homeRefresh, at / 1000, at / 1000); }, 700);
  try {
    await waitFor(() => asked().length >= 1, 12_000, 100);
  } finally {
    clearInterval(press);
  }
  assert.equal(asked()[0], 'Asking the Home app to read every accessory again (asked from the settings page).');
  platform.stop();
  const before = asked().length;
  writeJson(paths.homeRefresh, { at: at + 5000 });
  fs.utimesSync(paths.homeRefresh, (at + 5000) / 1000, (at + 5000) / 1000);
  await new Promise((resolve) => { setTimeout(resolve, 2500); });
  assert.equal(asked().length, before, 'not watched after stop');
});
