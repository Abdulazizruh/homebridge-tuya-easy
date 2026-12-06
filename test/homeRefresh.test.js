import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { TuyaEasyPlatform } from '../src/platform.js';
import { UUID_NAMESPACE } from '../src/settings.js';
import { pluginPaths, readJson, writeJson } from '../src/storage.js';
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

test('a new accessory has its main part first and marked primary', async () => {
  const { api, platform } = boot([{ id: records.toaster.id, name: 'Kitchen Toaster' }]);
  await platform.start();
  await new Promise((r) => { setTimeout(r, 20); });
  const accessory = api.registered[0].accessory;
  const parts = accessory.services.filter((s) => s.subtype);
  assert.deepEqual(parts.map((s) => [s.subtype, Boolean(s.isPrimaryService)]), [['switch_1', true], ['switch_usb1', false]]);
  platform.stop();
});

test('a device drawn by another part: known from the numbers the bridge gives, listed for the settings page, and put right only when asked', async () => {
  const { IdentifierCache } = await import('../node_modules/@homebridge/hap-nodejs/dist/lib/model/IdentifierCache.js');
  const id = records.toaster.id;
  // The socket unticked at first: the accessory is made with its USB part alone.
  const { api, platform, paths, config } = boot([{ id, name: 'Kitchen Toaster', features: { switch_1: false } }], { mainFirstMs: 80 });
  await platform.start();
  await new Promise((r) => { setTimeout(r, 20); });
  const accessory = api.registered[0].accessory;
  const { Service: S, Bridge, uuid } = api.hap;
  // The bridge as Homebridge runs it: it numbers every part, keeps the numbers, and forgets those of parts that are gone.
  const bridge = new Bridge('Bridge', uuid.generate('bridge'));
  bridge._identifierCache = new IdentifierCache('0E:00:00:00:00:02');
  bridge._identifierCache.save = () => {};
  bridge.addBridgedAccessory(accessory._associatedHAPAccessory);
  const number = () => bridge._assignIDs(bridge._identifierCache);
  const lowest = () => accessory.services.filter((s) => s.subtype).sort((a, b) => a.iid - b.iid)[0].subtype;
  const handler = () => platform.devices.get(id).handler;
  const listed = () => readJson(paths.running)?.drawn ?? [];
  number();
  assert.equal(lowest(), 'switch_usb1');
  assert.equal(handler().drawnByAnotherPart, false);

  // The socket ticked again: its part is new, and numbered after the USB part.
  const shown = { ...config, devices: [{ id, name: 'Kitchen Toaster' }] };
  platform.apply(shown);
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(handler().drawnByAnotherPart, false, 'not known before the bridge has numbered the new part');
  number();
  const socket = accessory.getServiceById(S.Outlet, 'switch_1');
  assert.ok(socket.isPrimaryService, 'marked primary, which the Home app does not go by');
  assert.equal(lowest(), 'switch_usb1');
  assert.equal(handler().drawnByAnotherPart, true);
  platform.apply(shown); // nothing changed: the heartbeat alone
  assert.deepEqual(listed(), [id]);
  assert.equal(accessory.getServiceById(S.Outlet, 'switch_usb1').iid < socket.iid, true, 'nothing was done by itself');

  // Asked for. The bridge renumbers a second after the parts are taken out: here, in the middle of the wait.
  const socketNumber = socket.iid;
  const usbNumber = accessory.getServiceById(S.Outlet, 'switch_usb1').iid;
  const run = platform.mainFirst();
  await new Promise((r) => { setTimeout(r, 25); });
  assert.deepEqual(accessory.services.filter((s) => s.subtype).map((s) => s.subtype), ['switch_1'], 'only the main part meanwhile');
  number();
  assert.equal(await run, 1);
  number();
  assert.deepEqual(accessory.services.filter((s) => s.subtype).map((s) => s.subtype), ['switch_1', 'switch_usb1'], 'the same parts as before');
  assert.equal(accessory.getServiceById(S.Outlet, 'switch_1'), socket, 'the main part is the same one');
  assert.equal(socket.iid, socketNumber, 'with its number');
  const usb = accessory.getServiceById(S.Outlet, 'switch_usb1');
  assert.ok(usb.iid > socketNumber, 'the USB part is numbered after it now');
  assert.notEqual(usb.iid, usbNumber);
  assert.equal(lowest(), 'switch_1');
  assert.equal(handler().drawnByAnotherPart, false);
  assert.equal(usb.displayName, 'Kitchen Toaster USB', 'named again as the plugin names it');
  // The part made anew works as before.
  await usb.getCharacteristic(api.hap.Characteristic.On).handleSetRequest(true);
  await waitFor(() => platform.devices.get(id).link.state.switch_usb1 === true || Object.values(platform.devices.get(id).link.state).includes(true));
  // Nothing to do a second time, and no longer listed.
  assert.equal(await platform.mainFirst(), 0);
  platform.apply(shown);
  assert.deepEqual(listed(), []);
  platform.stop();
});
