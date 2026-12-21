import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { TuyaEasyPlatform } from '../src/platform.js';
import { pluginPaths, readJson, writeJson } from '../src/storage.js';
import { FakeScanner, FakeTuya, makeApi, quietLog, records, tmpDir, waitFor } from './support.js';

function boot(devices, extra = {}) {
  const storage = tmpDir();
  const api = makeApi(storage);
  const paths = pluginPaths(storage);
  writeJson(paths.devices, { devices: Object.fromEntries(Object.values(records).map((r) => [r.id, r])), savedAt: 1 });
  const made = [];
  const seen = Object.fromEntries(Object.values(records).map((r, i) => [r.id, { id: r.id, ip: `192.168.1.${40 + i}`, version: '3.3' }]));
  const config = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'local', devices };
  const platform = new TuyaEasyPlatform(quietLog, config, api, {
    createScanner: () => new FakeScanner(seen),
    createDevice: (options) => { const d = new FakeTuya(options); made.push(d); return d; },
    graceMs: 40,
    ...extra,
  });
  return { api, platform, paths, made, storage, config };
}
const parts = (accessory) => accessory.services.filter((s) => s.subtype).map((s) => s.displayName);

test('an option changed while the bridge runs reaches Apple Home at once, and the other devices keep their connection', async () => {
  const plug = { id: records.plug.id, name: 'Kitchen Boiler' };
  const toaster = { id: records.toaster.id, name: 'Kitchen Toaster' };
  const { api, platform, made, config } = boot([plug, toaster]);
  await platform.start();
  await waitFor(() => made.length === 2 && made.every((d) => d.connected));
  const accessory = api.registered[1].accessory;
  assert.deepEqual(parts(accessory), ['Kitchen Toaster', 'Kitchen Toaster USB']);

  platform.apply({ ...config, devices: [plug, { ...toaster, labels: { switch_usb1: 'Charger' } }] });
  assert.deepEqual(parts(accessory), ['Kitchen Toaster', 'Kitchen Toaster Charger']);
  await waitFor(() => made.length === 3 && made[2].connected);
  assert.equal(made[0].connected, true, 'the plug was left alone');
  assert.equal(made[2].options.id, records.toaster.id);
  assert.equal(api.registered.length, 2, 'the same accessory, not a new one');
  platform.stop();
});

test('a device added or removed in the settings appears or leaves without a restart', async () => {
  const plug = { id: records.plug.id, name: 'Kitchen Boiler' };
  const dimmer = { id: records.dimmer.id, name: 'Hall Light' };
  const { api, platform, made, config, paths } = boot([plug]);
  await platform.start();
  await waitFor(() => made[0]?.connected);

  platform.apply({ ...config, devices: [plug, dimmer] });
  assert.deepEqual(api.registered.map((r) => r.accessory.displayName), ['Kitchen Boiler', 'Hall Light']);
  await waitFor(() => made[1]?.connected);
  await waitFor(() => readJson(paths.running).online.length === 2);

  platform.apply({ ...config, devices: [dimmer] });
  assert.deepEqual(api.unregistered.map((a) => a.displayName), ['Kitchen Boiler']);
  assert.equal(made[1].connected, true, 'the dimmer was left alone');
  assert.deepEqual(readJson(paths.running).online, [records.dimmer.id]);
  assert.equal(readJson(paths.running).live, true);
  platform.stop();
});

test('the settings file is watched: what the page saves is applied by itself', async () => {
  const plug = { id: records.plug.id, name: 'Kitchen Boiler' };
  const storage = tmpDir();
  const configPath = path.join(storage, 'config.json');
  const block = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'local', devices: [plug] };
  fs.writeFileSync(configPath, JSON.stringify({ bridge: {}, platforms: [{ platform: 'Other' }, block] }));
  const { api, platform, made } = boot([plug], { configPath });
  await platform.start();
  await waitFor(() => made[0]?.connected);
  await new Promise((r) => setTimeout(r, 50));
  fs.writeFileSync(configPath, JSON.stringify({ bridge: {}, platforms: [{ platform: 'Other' }, { ...block, devices: [{ ...plug, name: 'Office Boiler' }] }] }));
  await waitFor(() => api.registered[0].accessory.services.some((s) => s.displayName === 'Office Boiler'), 8000);
  platform.stop();
});

test('data points a device sends at home but its account does not list reach the support report', async () => {
  const plug = { id: records.plug.id, name: 'Kitchen Boiler' };
  const { platform, made, paths, config } = boot([plug]);
  await platform.start();
  await waitFor(() => made[0]?.connected);
  made[0].press({ 53: true, 54: 500, 51: 'scene-text' });
  await waitFor(() => platform.devices.get(records.plug.id).link.unlisted()['53'] === true);
  platform.apply(config); // the running file is rewritten, as it is every minute
  await waitFor(() => readJson(paths.running).unlisted?.[records.plug.id]);
  const heard = readJson(paths.running).unlisted[records.plug.id];
  assert.deepEqual(heard, { 51: 'text(10)', 53: true, 54: 500 }, 'listed data points are left out, text by its length only');
  const { buildReport } = await import('../src/diagnostics.js');
  const report = buildReport({ version: '0', node: 'v22', mode: 'local', linked: false, records: [records.plug], entries: [plug], addresses: {}, running: readJson(paths.running), bridgeRunning: true });
  assert.deepEqual(report.devices[0].heardNotListed, { 51: 'text(10)', 53: true, 54: 500 });
  assert.ok(!JSON.stringify(report).includes('scene-text'));
  platform.stop();
});
