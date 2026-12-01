import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { inchingState, inchingWith } from '../src/capabilities/index.js';
import { TuyaEasyPlatform } from '../src/platform.js';
import { pluginPaths, readJson, wipePluginData, writeJson } from '../src/storage.js';
import { FakeScanner, FakeTuya, makeApi, quietLog, records, tmpDir, waitFor } from './support.js';

function boot(devices, { seen = {}, graceMs = 40, deviceOptions = {} } = {}) {
  const storage = tmpDir();
  const api = makeApi(storage);
  const paths = pluginPaths(storage);
  writeJson(paths.devices, { devices: Object.fromEntries(Object.values(records).map((r) => [r.id, r])), savedAt: 1 });
  const made = [];
  const scanner = new FakeScanner(seen);
  const platform = new TuyaEasyPlatform(quietLog, { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'local', devices }, api, {
    createScanner: () => scanner,
    createDevice: (options) => { const d = new FakeTuya(options, deviceOptions[options.id] ?? {}); made.push(d); return d; },
    graceMs,
  });
  return { api, platform, paths, made, scanner, storage };
}
const heard = (...list) => Object.fromEntries(list.map((r, i) => [r.id, { id: r.id, ip: `192.168.1.${40 + i}`, version: '3.3' }]));
const on = (api, accessory, type, subtype) => accessory.getServiceById(type, subtype).getCharacteristic(api.hap.Characteristic.On);

test('each configured device becomes one accessory, named exactly as typed', async () => {
  const { api, platform } = boot([{ id: records.plug.id, name: 'Kitchen Boiler' }, { id: records.toaster.id, name: 'Kitchen Toaster' }], { seen: heard(records.plug, records.toaster) });
  await platform.start();
  assert.deepEqual(api.registered.map((r) => r.accessory.displayName), ['Kitchen Boiler', 'Kitchen Toaster']);
  assert.ok(api.registered.every((r) => r.plugin === 'homebridge-tuya-easy' && r.platform === 'TuyaEasy'));
  const toaster = api.registered[1].accessory;
  assert.deepEqual(toaster.services.filter((s) => s.subtype).map((s) => s.displayName), ['Kitchen Toaster', 'Kitchen Toaster USB']);
  platform.stop();
});

test('a tap in Apple Home reaches the device on its data point, and its answer shows', async () => {
  const { api, platform, made } = boot([{ id: records.toaster.id, name: 'Kitchen Toaster' }], { seen: heard(records.toaster) });
  await platform.start();
  await waitFor(() => made[0]?.connected);
  const acc = api.registered[0].accessory;
  await on(api, acc, api.hap.Service.Outlet, 'switch_usb1').setValue(true);
  await waitFor(() => made[0].sent.length);
  assert.deepEqual(made[0].sent, [{ 7: true }]);
  made[0].press({ 1: true });
  assert.equal(on(api, acc, api.hap.Service.Outlet, 'switch_1').value, true);
  platform.stop();
});

test('a dimmer takes its level as the device counts it', async () => {
  const { api, platform, made } = boot([{ id: records.dimmer.id, name: 'Down Light' }], { seen: heard(records.dimmer), deviceOptions: { [records.dimmer.id]: { dps: { 1: true, 2: 350 } } } });
  await platform.start();
  const acc = api.registered[0].accessory;
  const light = acc.getServiceById(api.hap.Service.Lightbulb, 'light_1');
  await waitFor(() => light.getCharacteristic(api.hap.Characteristic.Brightness).value === 35);
  await light.getCharacteristic(api.hap.Characteristic.Brightness).setValue(80);
  await waitFor(() => made[0].sent.length);
  assert.deepEqual(made[0].sent, [{ 2: 800 }]);
  platform.stop();
});

test('a part unticked in the settings is not shown', async () => {
  const { api, platform } = boot([{ id: records.toaster.id, name: 'Kitchen Toaster', features: { switch_usb1: false } }], { seen: heard(records.toaster) });
  await platform.start();
  assert.deepEqual(api.registered[0].accessory.services.filter((s) => s.subtype).map((s) => s.subtype), ['switch_1']);
  platform.stop();
});

test('the auto-off (inching) switch is a trial: shown only when ticked, and changes only its on/off bit', async () => {
  const hidden = boot([{ id: records.boiler.id, name: 'Office Boiler' }], { seen: heard(records.boiler) });
  await hidden.platform.start();
  assert.deepEqual(hidden.api.registered[0].accessory.services.filter((s) => s.subtype).map((s) => s.subtype), ['switch_1']);
  hidden.platform.stop();

  const { api, platform, made } = boot([{ id: records.boiler.id, name: 'Office Boiler', features: { inching: true } }], { seen: heard(records.boiler) });
  await platform.start();
  await waitFor(() => made[0]?.connected);
  const acc = api.registered[0].accessory;
  const sw = acc.getServiceById(api.hap.Service.Outlet, 'inching');
  assert.equal(sw.displayName, 'Office Boiler Auto Off');
  await sw.getCharacteristic(api.hap.Characteristic.On).setValue(false);
  await waitFor(() => made[0].sent.length);
  const sent = made[0].sent[0]['44'];
  assert.deepEqual([...Buffer.from(sent, 'base64')], [0, 0x0e, 0x10]); // off; the 60 minutes kept
  assert.equal(inchingState(sent), false);
  assert.equal(inchingWith('not the expected shape!', true), null);
  platform.stop();
});

test('a device that stops answering shows "No Response" after the grace, and comes back by itself', async () => {
  const { api, platform, made } = boot([{ id: records.plug.id, name: 'Kitchen Boiler' }], { seen: heard(records.plug), graceMs: 30 });
  await platform.start();
  await waitFor(() => made[0]?.connected);
  const ch = on(api, api.registered[0].accessory, api.hap.Service.Outlet, 'switch_1');
  await ch.handleGetRequest();
  made[0].reachable = false;
  made[0].drop();
  await new Promise((r) => setTimeout(r, 80));
  await assert.rejects(ch.handleGetRequest());
  platform.devices.get(records.plug.id).link.local.createDevice = (options) => { const d = new FakeTuya(options, { dps: { 1: true } }); made.push(d); return d; };
  await waitFor(() => made.at(-1).connected && made.length > 1, 8000);
  await waitFor(async () => (await ch.handleGetRequest().catch(() => null)) === true);
  platform.stop();
});

test('a device without a key, or of a kind not covered yet, is left out and the log says why', async () => {
  quietLog.lines.length = 0;
  const { api, platform } = boot([{ id: 'unknown0000000000000', name: 'Mystery' }, { id: records.sensor.id, name: 'Door' }, { id: records.camera.id, name: 'Camera' }]);
  await platform.start();
  assert.equal(api.registered.length, 0);
  assert.ok(quietLog.lines.some(([, m]) => /\[Mystery\] is not known yet/.test(m)));
  assert.ok(quietLog.lines.some(([, m]) => /\[Door\] cannot be reached on the home network alone/.test(m)));
  assert.ok(quietLog.lines.some(([, m]) => /\[Camera\] is of a kind this version does not show in Apple Home yet/.test(m)));
  platform.stop();
});

test('an accessory kept from before whose device was removed from the settings is taken away', async () => {
  const { api, platform } = boot([]);
  const uuid = api.hap.uuid.generate('homebridge-tuya-easy:device:gone');
  platform.configureAccessory(new api.platformAccessory('Gone', uuid));
  await platform.start();
  assert.equal(api.unregistered.length, 1);
  platform.stop();
});

test('the address a device was reached at is kept, and the bridge says it runs', async () => {
  const { platform, paths, made } = boot([{ id: records.plug.id, name: 'Kitchen Boiler' }], { seen: heard(records.plug) });
  await platform.start();
  await waitFor(() => made[0]?.connected);
  await waitFor(() => readJson(paths.addresses)?.[records.plug.id]);
  assert.equal(readJson(paths.addresses)[records.plug.id].ip, '192.168.1.40');
  assert.ok(readJson(paths.running).at > 0);
  platform.stop();
});

test('deleting the data removes this plugin\'s folder and nothing beside it', () => {
  const storage = tmpDir();
  const paths = pluginPaths(storage);
  writeJson(paths.account, { a: 1 });
  fs.writeFileSync(path.join(storage, 'config.json'), '{}');
  fs.mkdirSync(path.join(storage, 'other-plugin'));
  assert.deepEqual(wipePluginData(storage), ['tuya-easy']);
  assert.deepEqual(fs.readdirSync(storage).sort(), ['config.json', 'other-plugin']);
});

test('a word typed for a part replaces its label; an empty one leaves the device\'s name alone', async () => {
  const two = { ...records.toaster, id: 'plug0000000000000006', functions: { switch_1: { type: 'Boolean' }, switch_2: { type: 'Boolean' } }, dpMap: { switch_1: { dp: 1, local: true }, switch_2: { dp: 2, local: true } } };
  records.two = two;
  const { api, platform } = boot([{ id: two.id, name: 'Kitchen Toaster', labels: { switch_1: '', switch_2: 'USB' } }], { seen: heard(two) });
  await platform.start();
  const acc = api.registered[0].accessory;
  assert.deepEqual(acc.services.filter((s) => s.subtype).map((s) => s.displayName), ['Kitchen Toaster', 'Kitchen Toaster USB']);
  assert.deepEqual(acc.context.shown, { switch_1: 'Kitchen Toaster', switch_2: 'Kitchen Toaster USB' });
  platform.stop();
  delete records.two;
});

test('power readings go to Eve\'s characteristics with the device\'s own scale, and energy is added up', async () => {
  const meter = { ...records.plug, id: 'plug0000000000000007',
    statusRange: { ...records.plug.statusRange, cur_voltage: { type: 'Integer', values: '{"scale":1}' }, cur_current: { type: 'Integer', values: '{"scale":0}' }, add_ele: { type: 'Integer', values: '{"scale":3}' } },
    dpMap: { ...records.plug.dpMap, cur_voltage: { dp: 20, local: true }, cur_current: { dp: 18, local: true }, add_ele: { dp: 17, local: true } } };
  records.meter = meter;
  const { api, platform, made } = boot([{ id: meter.id, name: 'Boiler' }], { seen: heard(meter), deviceOptions: { [meter.id]: { dps: { 1: true, 18: 4350, 19: 9876, 20: 2312 } } } });
  await platform.start();
  await waitFor(() => made[0]?.connected);
  assert.equal(made[0].options.issueRefreshOnPing, true);
  const acc = api.registered[0].accessory;
  const outlet = acc.getServiceById(api.hap.Service.Outlet, 'switch_1');
  const value = (uuid) => outlet.characteristics.find((c) => c.UUID === uuid).value;
  await waitFor(() => value('E863F10D-079E-48FF-8F27-9C2605A29F52') > 0);
  assert.equal(value('E863F10D-079E-48FF-8F27-9C2605A29F52'), 987.6); // watts
  assert.equal(Math.round(value('E863F10A-079E-48FF-8F27-9C2605A29F52') * 10) / 10, 231.2); // volts
  assert.equal(Math.round(value('E863F126-079E-48FF-8F27-9C2605A29F52') * 1000) / 1000, 4.35); // amps
  made[0].press({ 17: 20 });
  made[0].press({ 17: 20 });
  assert.equal(acc.context.totalKWh, 0.04);
  // Asked for its state, the device repeats the last amount: not counted again.
  made[0].answer();
  made[0].answer();
  assert.equal(acc.context.totalKWh, 0.04);
  platform.stop();

  // Unticked: no readings on the tile, and the device is not asked for them.
  const off = boot([{ id: meter.id, name: 'Boiler', features: { readings: false } }], { seen: heard(meter) });
  await off.platform.start();
  await waitFor(() => off.made[0]?.connected);
  assert.equal(off.made[0].options.issueRefreshOnPing, false);
  assert.equal(off.api.registered[0].accessory.getServiceById(off.api.hap.Service.Outlet, 'switch_1').characteristics.some((c) => c.UUID.startsWith('E863F10')), false);
  off.platform.stop();
  delete records.meter;
});
