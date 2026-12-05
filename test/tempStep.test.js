import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeDevice, tempStep } from '../src/capabilities/index.js';
import { TuyaEasyPlatform } from '../src/platform.js';
import { pluginPaths, writeJson } from '../src/storage.js';
import { FakeScanner, FakeTuya, makeApi, quietLog, records, tmpDir, waitFor } from './support.js';

async function open(record, dps, extra = {}) {
  const storage = tmpDir();
  const api = makeApi(storage);
  writeJson(pluginPaths(storage).devices, { devices: { [record.id]: record }, savedAt: 1 });
  const made = [];
  const config = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'local', devices: [{ id: record.id, name: record.name, ...extra }] };
  const platform = new TuyaEasyPlatform(quietLog, config, api, {
    createScanner: () => new FakeScanner({ [record.id]: { id: record.id, ip: '192.168.1.50', version: '3.4' } }),
    createDevice: (options) => { const d = new FakeTuya(options, { dps }); made.push(d); return d; },
    graceMs: 40, watch: false,
  });
  await platform.start();
  await waitFor(() => made[0]?.connected);
  await new Promise((r) => { setTimeout(r, 5); });
  const { Service: S, Characteristic: C } = api.hap;
  const hc = api.registered[0].accessory.getServiceById(S.HeaterCooler, 'climate');
  return { platform, config, made, hc, cool: hc.getCharacteristic(C.CoolingThresholdTemperature), heat: hc.getCharacteristic(C.HeatingThresholdTemperature), C };
}
const target = (record) => describeDevice(record).parts.find((p) => p.type === 'climate').target;
const dps = { 1: true, 2: 240, 3: 265, 4: 'cold', 5: 'mid', 6: false };

test('the step is the device\'s own unless whole degrees are chosen, and never finer than its own', () => {
  assert.deepEqual(tempStep(target(records.ac), undefined), { own: 0.5, fahrenheit: false, choice: true, step: 0.5 });
  assert.equal(tempStep(target(records.ac), 1).step, 1);
  assert.equal(tempStep(target(records.ac), 0.1).step, 0.5, 'a finer step than the device takes is not applied');
  assert.deepEqual(tempStep(target(records.acWhole), 1), { own: 1, fahrenheit: false, choice: false, step: 1 });
  assert.equal(tempStep(target(records.acWhole), undefined).step, 1);
  assert.deepEqual(tempStep(target(records.acF), 1), { own: 0.5, fahrenheit: true, choice: false, step: 0.5 });
  // A device that reports no precision takes whole degrees.
  assert.equal(tempStep({ step: undefined, divide: 1 }, undefined).own, 1);
});

test('a half-degree device: half a degree by default, a whole degree when chosen, on every dial and without a restart', async () => {
  const { platform, config, made, cool, heat } = await open(records.ac, dps);
  assert.equal(cool.props.minStep, 0.5);
  assert.equal(heat.props.minStep, 0.5);
  await cool.setValue(22.5);
  await waitFor(() => made[0].sent.length === 1);
  assert.deepEqual(made[0].sent, [{ 2: 225 }]);

  platform.apply({ ...config, devices: [{ ...config.devices[0], tempStep: 1 }] });
  assert.equal(cool.props.minStep, 1);
  assert.equal(heat.props.minStep, 1);
  await waitFor(() => made.length === 2 && made[1].connected);
  await cool.setValue(23);
  await waitFor(() => made[1].sent.length === 1);
  assert.deepEqual(made[1].sent, [{ 2: 230 }], 'on the device\'s own grid');
  platform.stop();
});

test('a whole-degree device stays at a whole degree whatever is chosen', async () => {
  const { platform, made, cool } = await open(records.acWhole, { ...dps, 2: 24 }, { tempStep: 1 });
  assert.equal(cool.props.minStep, 1);
  assert.equal(cool.value, 24);
  await cool.setValue(22);
  await waitFor(() => made[0].sent.length === 1);
  assert.deepEqual(made[0].sent, [{ 2: 22 }]);
  platform.stop();
});

test('a Fahrenheit device keeps half a degree Celsius whatever is chosen, and is sent whole degrees Fahrenheit within its range', async () => {
  const { platform, made, cool, hc, C } = await open(records.acF, { ...dps, 2: 75, 3: 79 }, { tempStep: 1 });
  assert.equal(cool.props.minStep, 0.5);
  assert.equal(cool.props.minValue, 16.5, 'the lowest half degree the device takes (61°F is 16.1°C)');
  assert.equal(cool.props.maxValue, 30);
  await waitFor(() => Math.abs(hc.getCharacteristic(C.CurrentTemperature).value - 26.1) < 0.01);
  assert.equal(cool.value, 24, '75°F shown on the half-degree dial');
  for (const celsius of [22.5, 23, 30]) {
    await cool.setValue(celsius);
  }
  await waitFor(() => made[0].sent.length === 3);
  assert.deepEqual(made[0].sent, [{ 2: 73 }, { 2: 73 }, { 2: 86 }]);
  assert.equal(quietLog.lines.filter(([, m]) => /illegal value/.test(m)).length, 0);
  for (const { 2: value } of made[0].sent) {
    assert.ok(Number.isInteger(value) && value >= 61 && value <= 86);
  }
  platform.stop();
});
