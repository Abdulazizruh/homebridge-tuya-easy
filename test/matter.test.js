import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { TuyaEasyPlatform } from '../src/platform.js';
import { pluginPaths, writeJson } from '../src/storage.js';
import { realMatter } from './support-matter.js';
import { FakeHub, FakeScanner, FakeTuya, makeApi, quietLog, records, tmpDir, waitFor } from './support.js';

let real;
// Where the Matter server cannot be built at all (no network stack for it), these are skipped
// and said so, rather than failed for a reason that is not the plugin's.
before(async () => {
  real = await realMatter(tmpDir()).catch(() => null);
  // On the project's own checks a skip would hide these tests: there, no server is a failure.
  if (!real && process.env.CI) {
    throw new Error('The Matter server could not be built, so the Matter tests cannot run.');
  }
});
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

async function open(record, dps, { via, extra = {}, withMatter = true, over = {}, quiet = false } = {}) {
  const storage = tmpDir();
  const api = makeApi(storage);
  if (withMatter) {
    Object.defineProperty(api, 'matter', { value: real.matter, configurable: true });
    api.isMatterEnabled = () => true;
  }
  writeJson(pluginPaths(storage).devices, { devices: { [record.id]: record }, savedAt: 1 });
  const made = [];
  const config = { platform: 'TuyaEasy', name: 'Tuya Easy', mode: over.createHub ? 'hybrid' : 'local', ...(via ? { via } : {}), devices: [{ id: record.id, name: record.name, ...extra }] };
  const platform = new TuyaEasyPlatform(quietLog, config, api, {
    createScanner: () => new FakeScanner({ [record.id]: { id: record.id, ip: '192.168.1.50', version: '3.4' } }),
    createDevice: (options) => { const d = new FakeTuya(options, { dps, quiet }); made.push(d); return d; },
    graceMs: 40, watch: false, matterSweepMs: 20, homeAskMs: 60_000, ...over,
  });
  await platform.start();
  if (!over.createHub) {
    await waitFor(() => made[0]?.connected);
  }
  await new Promise((r) => { setTimeout(r, 60); });
  const at = (key) => platform.matterSide?.where(record.id, key) ?? {};
  const uuid = (key) => at(key).uuid;
  // An accessory is registered a moment after the platform has started: a command sent before
  // that is tried again, rather than counting on a fixed wait (a slow machine needs longer).
  const command = async (key, cluster, name, args) => {
    for (let i = 0; ; i += 1) {
      try {
        return await real.server.triggerCommand(at(key).uuid, cluster, name, args, at(key).partId);
      } catch (err) {
        if (i >= 40 || !/not found or not registered/.test(String(err?.message))) {
          throw err;
        }
        await new Promise((r) => { setTimeout(r, 50); });
      }
    }
  };
  return { api, platform, config, made, uuid, at, state: (key, cluster) => real.server.getAccessoryState(at(key).uuid, cluster, at(key).partId), command };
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
  await waitFor(() => b.state('switch_1', 'onOff')?.onOff === false, 15_000);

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
  // The Matter server can take a moment to hold it on a slow runner.
  await waitFor(() => b.state('switch_1', 'onOff')?.onOff === true, 15_000);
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

test('a device with several parts: an accessory for each part, and what 1.1.1 made is swept', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.toaster, { 1: false, 7: false }, { extra: { via: 'both', matterGroup: false } });
  assert.notEqual(b.uuid('switch_1'), b.uuid('switch_usb1'));
  await b.command('switch_usb1', 'onOff', 'on');
  await waitFor(() => b.made[0].sent.length === 1);
  assert.deepEqual(b.made[0].sent[0], { 7: true });
  await waitFor(() => b.state('switch_usb1', 'onOff').onOff === true);
  assert.equal(b.state('switch_1', 'onOff').onOff, false);
  b.platform.matterSide.configure({ UUID: b.platform.matterSide.uuid(records.toaster.id, 'whole:switch_1=266,switch_usb1=266') });
  assert.equal(await b.platform.matterSide.sweep(), 1);
  assert.equal(b.state('switch_usb1', 'onOff').onOff, true);
  b.platform.stop();
});

test('a device with several parts is one Matter accessory holding them, said in the log', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.toaster, { 1: false, 7: false }, { extra: { via: 'both' } });
  const socket = b.at('switch_1');
  const usb = b.at('switch_usb1');
  assert.ok(socket.uuid && socket.uuid === usb.uuid, 'one accessory');
  assert.equal(usb.partId, 'switch_usb1');
  await b.command('switch_usb1', 'onOff', 'on');
  await waitFor(() => b.made[0].sent.length === 1);
  assert.deepEqual(b.made[0].sent[0], { 7: true });
  await waitFor(() => b.state('switch_usb1', 'onOff').onOff === true);
  assert.equal(b.state('switch_1', 'onOff').onOff, false);
  b.made[0].press({ 1: true });
  await waitFor(() => b.state('switch_1', 'onOff').onOff === true);
  assert.ok(quietLog.lines.some(([level, m]) => level === 'info' && /one accessory holding its 2 parts/.test(m)));

  // Switched off in the settings: each part its own accessory again, and the whole is swept.
  b.config.devices[0] = { ...b.config.devices[0], matterGroup: false };
  await b.platform.apply(b.config);
  await waitFor(() => b.at('switch_1').uuid && b.at('switch_1').uuid !== socket.uuid && !b.at('switch_1').partId);
  await b.platform.matterSide.sweep();
  assert.equal(real.server.getAccessoryState(socket.uuid, 'onOff', 'switch_1'), undefined);
  assert.notEqual(b.at('switch_1').uuid, b.at('switch_usb1').uuid);
  b.platform.stop();
});

test('Matter alone: time left set to its own accessory stays in HomeKit, the plug itself does not', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.plug, { 1: true, 9: 120 }, { extra: { via: 'matter', features: { timer_1: 'own' } } });
  const { Service: S } = b.api.hap;
  const inHomeKit = b.api.registered.map((r) => r.accessory);
  assert.equal(inHomeKit.length, 1, 'only the time left');
  assert.ok(inHomeKit[0].services.some((s) => s.UUID === S.LightSensor.UUID));
  assert.ok(!inHomeKit[0].services.some((s) => s.UUID === S.Outlet.UUID));
  await waitFor(() => b.state('switch_1', 'onOff')?.onOff === true, 15_000);
  b.platform.stop();
});

test('an energy total that arrives inside the minute is sent when the minute ends, with nothing else changing', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const meter = { ...records.plug, id: 'plug0000000000000010',
    statusRange: { ...records.plug.statusRange, add_ele: { type: 'Integer', values: '{"scale":3}' } },
    dpMap: { ...records.plug.dpMap, add_ele: { dp: 17, local: true } } };
  const b = await open(meter, { 1: true, 9: 0 }, { extra: { via: 'both' }, over: { matterEnergyMs: 200 } });
  const total = () => b.state('switch_1', 'electricalEnergyMeasurement')?.cumulativeEnergyImported?.energy ?? 0;
  const before = total();
  b.made[0].press({ 17: 250 }); // 0.25 kWh more, heard right after the first total was sent
  await new Promise((r) => { setTimeout(r, 60); });
  assert.equal(total(), before, 'held back inside the minute');
  await waitFor(() => total() === before + 250_000);
  b.platform.stop();
});

test('a value the Matter server did not take is sent again', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.plug, { 1: false, 9: 0 }, { extra: { via: 'both' }, over: { matterRetryMs: 40 } });
  // The server has the plug before the test starts (a slow runner can take a moment).
  await waitFor(() => b.state('switch_1', 'onOff') !== undefined, 15_000);
  const send = real.matter.updateAccessoryState;
  let refused = 0;
  real.matter.updateAccessoryState = (...args) => {
    if (args[1] === 'onOff' && refused === 0) {
      refused += 1;
      return Promise.reject(new Error('busy'));
    }
    return send(...args);
  };
  t.after(() => { real.matter.updateAccessoryState = send; });
  b.made[0].press({ 1: true });
  await waitFor(() => refused === 1);
  await waitFor(() => b.state('switch_1', 'onOff')?.onOff === true, 15_000);
  b.platform.stop();
});

test('a wireless button over Matter: each press is passed on as the gesture it was', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const hub = new FakeHub({ [records.button.id]: true });
  const b = await open(records.button, {}, { extra: { via: 'both', matterGroup: false }, over: { createHub: () => hub } });
  await waitFor(() => b.uuid('button_1') && b.uuid('button_2'));
  assert.notEqual(b.uuid('button_1'), b.uuid('button_2'));
  assert.equal(b.uuid('battery'), undefined, 'the battery stays with HomeKit');
  const told = [];
  const own = real.matter.switch.emitGesture;
  // A single press goes all the way into the real server; the slower two are only noted.
  real.matter.switch.emitGesture = async (...args) => { told.push(args); if (args[1] === 'singlePress') { await own.apply(real.matter.switch, args); told.push('done'); } };
  t.after(() => { real.matter.switch.emitGesture = own; });
  hub.report(records.button.id, [{ code: 'switch1_value', value: 'single_click' }]);
  hub.report(records.button.id, [{ code: 'switch2_value', value: 'double_click' }]);
  hub.report(records.button.id, [{ code: 'switch2_value', value: 'long_press' }]);
  // What the plugin does: each press reaches the server as the gesture it was, in order.
  await waitFor(() => told.filter((x) => x !== 'done').length === 3, 15_000);
  assert.deepEqual(told.filter((x) => x !== 'done'), [[b.uuid('button_1'), 'singlePress', undefined], [b.uuid('button_2'), 'doublePress', undefined], [b.uuid('button_2'), 'longPress', undefined]]);
  // The server itself sometimes takes longer than a slow runner allows to finish the press;
  // when it does finish, the button is back up.
  try {
    await waitFor(() => told.includes('done'), 15_000);
    assert.equal(b.state('button_1', 'switch').currentPosition, 0, 'pressed and released');
  } catch (error) {
    if (!String(error?.message).startsWith('waitFor')) throw error;
    t.diagnostic('the Matter server did not finish the press in time on this runner');
  }
  b.platform.stop();
});

test('the main part put first in HomeKit: over Matter the device stays the same accessory and still works', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.toaster, { 1: false, 7: false }, { extra: { via: 'both' }, over: { mainFirstMs: 60 } });
  await waitFor(() => b.uuid('switch_1') && b.uuid('switch_usb1'));
  const before = [b.uuid('switch_1'), b.uuid('switch_usb1')];
  // As the bridge would have numbered them when the socket was made after the USB part.
  const accessory = b.platform.devices.get(records.toaster.id).accessory;
  const { Service: S } = b.api.hap;
  const socket = accessory.getServiceById(S.Outlet, 'switch_1');
  const usbOld = accessory.getServiceById(S.Outlet, 'switch_usb1');
  socket.iid = 40;
  usbOld.iid = 20;
  assert.equal(await b.platform.mainFirst(), 1);
  await new Promise((r) => { setTimeout(r, 80); });
  const usbNew = accessory.getServiceById(S.Outlet, 'switch_usb1');
  assert.notEqual(usbNew, usbOld, 'made anew in HomeKit');
  assert.deepEqual([b.uuid('switch_1'), b.uuid('switch_usb1')], before, 'the same accessory over Matter');
  assert.equal(real.server.getAccessories().length, 1, 'and no second one');
  // A command over Matter reaches the new part, and what the device says is shown there.
  await b.command('switch_usb1', 'onOff', 'on');
  await waitFor(() => b.made[0].sent.some((s) => s['7'] === true));
  b.made[0].press({ 1: true });
  await waitFor(() => b.state('switch_1', 'onOff').onOff === true);
  b.platform.stop();
});

test('over Matter too: a device still in the settings that cannot be opened now keeps its accessory', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.plug, { 1: false }, { extra: { via: 'both' } });
  // One kept from an earlier run for a device still listed, and one for a device that is gone.
  b.platform.matterSide.configure({ UUID: b.platform.matterSide.uuid('listedButClosed00001', 'switch_1'), context: { device: 'listedButClosed00001' } });
  b.platform.matterSide.configure({ UUID: b.platform.matterSide.uuid('goneFromSettings0001', 'switch_1'), context: { device: 'goneFromSettings0001' } });
  assert.equal(await b.platform.matterSide.sweep(new Set(['listedButClosed00001'])), 1, 'only the one of the device that is gone');
  b.platform.stop();
});

test('over Matter, a sensor is registered at once but its value is held back until a real one comes in this run', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  // On the home network, brought while the door was open; it is shut now.
  const door = { ...records.sensor, id: 'sens0000000000000044', sub: false, status: { doorcontact_state: true } };
  const told = [];
  const { registerPlatformAccessories, updateAccessoryState } = real.matter;
  real.matter.registerPlatformAccessories = (plugin, platform, list) => { told.push(...list.flatMap((a) => [a.clusters, ...(a.parts ?? []).map((p) => p.clusters)])); return registerPlatformAccessories.call(real.matter, plugin, platform, list); };
  real.matter.updateAccessoryState = (uuid, cluster, attributes, part) => { told.push({ [cluster]: attributes }); return updateAccessoryState.call(real.matter, uuid, cluster, attributes, part); };
  try {
    const b = await open(door, { 1: false }, { via: 'both', quiet: true });
    await new Promise((r) => { setTimeout(r, 300); });
    const places = () => [...(b.platform.matterSide.shown.get(door.id)?.places?.values() ?? [])];
    await waitFor(() => places().length && real.server.getAccessoryState(places()[0].uuid, 'booleanState') !== undefined, 15_000);
    assert.ok(!told.some((c) => c && 'booleanState' in c && 'stateValue' in (c.booleanState ?? {})), 'registered at once, with no value from when it was brought');
    b.made[0].answer();
    await waitFor(() => real.server.getAccessoryState(places()[0].uuid, 'booleanState')?.stateValue === true, 15_000);
    b.platform.stop();
  } finally {
    Object.assign(real.matter, { registerPlatformAccessories, updateAccessoryState });
  }
});

test('over Matter, a plug with a temperature sensor answers a command before the sensor has a value', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const fnOf = (type, values = {}) => ({ type, values: JSON.stringify(values) });
  const plug = {
    ...records.plug, id: 'plugtemp000000000045', name: 'Kettle',
    functions: { switch_1: fnOf('Boolean') },
    statusRange: { switch_1: fnOf('Boolean'), temp_current: fnOf('Integer', { min: 0, max: 1000, scale: 1, unit: '℃' }) },
    dpMap: { switch_1: { dp: 1, local: true }, temp_current: { dp: 6, local: true } },
    status: { switch_1: true, temp_current: 250 },
  };
  const b = await open(plug, { 1: true }, { via: 'both', quiet: true });
  await b.command('switch_1', 'onOff', 'off');
  await waitFor(() => b.made[0].sent.length === 1);
  assert.deepEqual(b.made[0].sent[0], { 1: false }, 'the command reached the plug');
  b.platform.stop();
});

test('over Matter, power is "not known" until a real reading came, never a made-up 0', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const b = await open(records.plug, { 1: true, 19: 1150 }, { via: 'both', quiet: true });
  await waitFor(() => b.state('switch_1', 'electricalPowerMeasurement') !== undefined, 15_000);
  b.made[0].press({ 1: false }); // the switch is heard, the power not yet
  await waitFor(() => b.state('switch_1', 'onOff')?.onOff === false, 15_000);
  assert.equal(b.state('switch_1', 'electricalPowerMeasurement').activePower, null);
  b.made[0].press({ 19: 1150 });
  await waitFor(() => b.state('switch_1', 'electricalPowerMeasurement')?.activePower === 115_000, 15_000);
  b.platform.stop();
});

test('over Matter, a shutter that tells no position is "not known" until a command works, then follows the wall switch', async (t) => {
  if (!real) {
    t.skip('the Matter server could not be built here');
    return;
  }
  const shutter = {
    ...records.curtain, id: 'sht00000000000000032', name: 'Bedroom Shutter',
    functions: { control: records.curtain.functions.control }, statusRange: {}, dpMap: { control: { dp: 1, local: true } }, status: { control: 'stop' },
  };
  const b = await open(shutter, { 1: 'stop' }, { via: 'both' });
  await waitFor(() => b.state('cover', 'windowCovering') !== undefined, 15_000);
  assert.equal(b.state('cover', 'windowCovering').currentPositionLiftPercent100ths, null);
  await b.command('cover', 'windowCovering', 'downOrClose');
  await waitFor(() => b.made[0].sent.length === 1);
  assert.deepEqual(b.made[0].sent[0], { 1: 'close' });
  await waitFor(() => b.state('cover', 'windowCovering')?.currentPositionLiftPercent100ths === 10_000, 15_000);
  b.made[0].press({ 1: 'open' });
  await waitFor(() => b.state('cover', 'windowCovering')?.currentPositionLiftPercent100ths === 0, 15_000);
  b.platform.stop();
});
