import assert from 'node:assert/strict';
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
    graceMs: 40, watch: false, homeAskMs: 30, homeMarkMs: 40,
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
const asked = () => quietLog.lines.filter(([, m]) => /Apple Home is asked to read the devices again/.test(m)).map(([, m]) => m);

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
  assert.deepEqual(asked(), ['Apple Home is asked to read the devices again (a test).']);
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
  platform.configureAccessory(accessory);
  assert.equal(accessory.getService(Service.AccessoryInformation).testCharacteristic(Characteristic.HardwareRevision), false);
});
