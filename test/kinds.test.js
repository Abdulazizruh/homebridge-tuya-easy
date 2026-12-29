import assert from 'node:assert/strict';
import { test } from 'node:test';
import { choiceToPercent, describeDevice, percentToChoice, readColour, writeColour } from '../src/capabilities/index.js';
import { TuyaEasyPlatform } from '../src/platform.js';
import { pluginPaths, writeJson } from '../src/storage.js';
import { FakeHub, FakeScanner, FakeTuya, makeApi, quietLog, records, tmpDir, waitFor } from './support.js';

function boot(devices, { mode = 'local', seen = {}, hub = null, deviceOptions = {} } = {}) {
  const storage = tmpDir();
  const api = makeApi(storage);
  writeJson(pluginPaths(storage).devices, { devices: Object.fromEntries(Object.values(records).map((r) => [r.id, r])), savedAt: 1 });
  const made = [];
  const platform = new TuyaEasyPlatform(quietLog, { platform: 'TuyaEasy', name: 'Tuya Easy', mode, devices }, api, {
    createScanner: () => new FakeScanner(seen),
    createDevice: (options) => { const d = new FakeTuya(options, deviceOptions[options.id] ?? {}); made.push(d); return d; },
    createHub: hub ? () => hub : undefined,
    graceMs: 40,
    holdMs: 15,
  });
  return { api, platform, made };
}
const heard = (r) => ({ [r.id]: { id: r.id, ip: '192.168.1.50', version: '3.4' } });
const local = async (record, dps) => {
  const b = boot([{ id: record.id, name: record.name }], { seen: heard(record), deviceOptions: { [record.id]: { dps } } });
  await b.platform.start();
  await waitFor(() => b.made[0]?.connected);
  await new Promise((r) => setTimeout(r, 5));
  const acc = b.api.registered[0].accessory;
  const { Service: S, Characteristic: C } = b.api.hap;
  return { ...b, acc, S, C, sent: () => b.made[0].sent };
};

test('kinds beyond plugs, switches and dimmers are marked as a trial; the tried ones are not', () => {
  for (const name of ['ac', 'fan', 'curtain', 'bulb', 'climateSensor']) {
    assert.equal(describeDevice(records[name]).trial, true, name);
  }
  for (const name of ['plug', 'toaster', 'dimmer']) {
    assert.equal(describeDevice(records[name]).trial, false, name);
  }
});

test('an air conditioner: power, mode, set temperature with its scale, fan steps and swing', async () => {
  const { acc, S, C, sent, platform } = await local(records.ac, { 1: true, 2: 240, 3: 265, 4: 'cold', 5: 'mid', 6: false });
  const hc = acc.getServiceById(S.HeaterCooler, 'climate');
  assert.equal(hc.displayName, 'Guest AC');
  await waitFor(() => hc.getCharacteristic(C.CurrentTemperature).value === 26.5);
  assert.equal(hc.getCharacteristic(C.TargetHeaterCoolerState).value, C.TargetHeaterCoolerState.COOL);
  assert.equal(hc.getCharacteristic(C.CurrentHeaterCoolerState).value, C.CurrentHeaterCoolerState.COOLING);
  assert.equal(hc.getCharacteristic(C.CoolingThresholdTemperature).value, 24);
  assert.deepEqual(hc.getCharacteristic(C.CoolingThresholdTemperature).props.minValue, 16);
  assert.equal(hc.getCharacteristic(C.RotationSpeed).value, 67);
  await hc.getCharacteristic(C.CoolingThresholdTemperature).setValue(22.5);
  await hc.getCharacteristic(C.TargetHeaterCoolerState).setValue(C.TargetHeaterCoolerState.HEAT);
  await hc.getCharacteristic(C.RotationSpeed).setValue(100);
  await hc.getCharacteristic(C.SwingMode).setValue(1);
  await hc.getCharacteristic(C.Active).setValue(0);
  await waitFor(() => sent().length === 5);
  assert.deepEqual(sent(), [{ 2: 225 }, { 4: 'hot' }, { 5: 'high' }, { 6: true }, { 1: false }]);
  platform.stop();
});

test('a fan: speed as a percent, swing and direction', async () => {
  const { acc, S, C, sent, platform } = await local(records.fan, { 1: true, 3: 40, 5: false, 8: 'forward' });
  const fan = acc.getServiceById(S.Fanv2, 'fan');
  await waitFor(() => fan.getCharacteristic(C.RotationSpeed).value === 40);
  await fan.getCharacteristic(C.RotationSpeed).setValue(75);
  await fan.getCharacteristic(C.RotationDirection).setValue(1);
  await waitFor(() => sent().length === 2);
  assert.deepEqual(sent(), [{ 3: 75 }, { 8: 'reverse' }]);
  platform.stop();
});

test('a curtain: Tuya counts from open to closed, Apple Home the other way; the ends use open and close', async () => {
  const { acc, S, C, sent, platform } = await local(records.curtain, { 1: 'stop', 2: 100, 3: 100 });
  const cover = acc.getServiceById(S.WindowCovering, 'cover');
  await waitFor(() => cover.getCharacteristic(C.CurrentPosition).value === 0);
  await cover.getCharacteristic(C.TargetPosition).setValue(30);
  await cover.getCharacteristic(C.TargetPosition).setValue(100);
  await waitFor(() => sent().length === 2);
  assert.deepEqual(sent(), [{ 2: 70 }, { 1: 'open' }]);
  platform.stop();
});

test('a colour bulb: warmth, and a colour sent in the form the home network uses', async () => {
  const { acc, S, C, sent, platform } = await local(records.bulb, { 20: true, 21: 'white', 22: 500, 23: 1000 });
  const light = acc.getServiceById(S.Lightbulb, 'light');
  await waitFor(() => light.getCharacteristic(C.Brightness).value === 50);
  assert.equal(light.getCharacteristic(C.ColorTemperature).value, 140); // coolest
  await light.getCharacteristic(C.ColorTemperature).setValue(500);
  light.getCharacteristic(C.Hue).setValue(120);
  await light.getCharacteristic(C.Saturation).setValue(100);
  await waitFor(() => sent().length === 2);
  assert.deepEqual(sent()[0], { 21: 'white', 23: 0 });
  assert.equal(sent()[1]['21'], 'colour');
  assert.deepEqual(readColour(sent()[1]['24'], true), { h: 120, s: 100, v: 100 });
  platform.stop();
});

test('a colour is read from either form and written in both', () => {
  assert.deepEqual(readColour('007803e803e8', true), { h: 120, s: 100, v: 100 });
  assert.deepEqual(readColour('{"h":120,"s":1000,"v":500}', true), { h: 120, s: 100, v: 50 });
  assert.deepEqual(readColour('00ff000078ffff', false), { h: 120, s: 100, v: 100 });
  assert.equal(readColour('nonsense', true), null);
  const w = writeColour({ h: 120, s: 100, v: 50 }, true);
  assert.equal(w.local, '007803e801f4');
  assert.deepEqual(JSON.parse(w.cloud), { h: 120, s: 1000, v: 500 });
  assert.equal(writeColour({ h: 120, s: 100, v: 100 }, false).local, '00ff000078ffff');
});

test('named steps and a percent go back and forth', () => {
  assert.equal(choiceToPercent('mid', ['low', 'mid', 'high']), 67);
  assert.equal(percentToChoice(67, ['low', 'mid', 'high']), 'mid');
  assert.equal(percentToChoice(1, ['low', 'mid', 'high']), 'low');
  assert.equal(percentToChoice(100, ['low', 'mid', 'high']), 'high');
});

test('a battery sensor behind a hub works through the cloud when it is chosen as a fallback', async () => {
  const hub = new FakeHub({ [records.climateSensor.id]: true });
  const { api, platform } = boot([{ id: records.climateSensor.id, name: 'Bedroom Climate' }], { mode: 'hybrid', hub });
  await platform.start();
  await new Promise((r) => setTimeout(r, 20));
  const acc = api.registered[0].accessory;
  const { Service: S, Characteristic: C } = api.hap;
  assert.deepEqual(acc.services.filter((s) => s.subtype).map((s) => s.displayName).sort(), ['Bedroom Climate Battery', 'Bedroom Climate Humidity', 'Bedroom Climate Temperature']);
  hub.report(records.climateSensor.id, [{ code: 'va_temperature', value: 254 }, { code: 'va_humidity', value: 51 }]);
  assert.equal(Math.round(acc.getServiceById(S.TemperatureSensor, 'sensor_va_temperature').getCharacteristic(C.CurrentTemperature).value * 10) / 10, 25.4);
  assert.equal(acc.getServiceById(S.HumiditySensor, 'sensor_va_humidity').getCharacteristic(C.CurrentRelativeHumidity).value, 51);
  assert.equal(acc.getServiceById(S.Battery, 'battery').getCharacteristic(C.StatusLowBattery).value, 1);
  platform.stop();
});

test('local first: a plug out of reach at home is switched through the cloud, and goes back to the home network by itself', async () => {
  const hub = new FakeHub({ [records.plug.id]: true });
  const b = boot([{ id: records.plug.id, name: 'Kitchen Boiler' }], { mode: 'hybrid', hub, seen: heard(records.plug), deviceOptions: { [records.plug.id]: { reachable: false } } });
  await b.platform.start();
  const link = () => b.platform.devices.get(records.plug.id).link;
  await waitFor(() => link().via === 'cloud');
  const acc = b.api.registered[0].accessory;
  const on = acc.getServiceById(b.api.hap.Service.Outlet, 'switch_1').getCharacteristic(b.api.hap.Characteristic.On);
  await on.setValue(true);
  await waitFor(() => hub.sent.length);
  assert.deepEqual(hub.sent, [[records.plug.id, [{ code: 'switch_1', value: true }]]]);
  // The cloud reports by data point for a device that also speaks on the home network.
  hub.report(records.plug.id, [{ dpId: 1, value: false }]);
  assert.equal(on.value, false);
  // Back on the home network: the next command stays at home.
  link().local.createDevice = (options) => { const d = new FakeTuya(options, { dps: { 1: false } }); b.made.push(d); return d; };
  await waitFor(() => link().via === 'local', 8000);
  await on.setValue(true);
  await waitFor(() => b.made.at(-1).sent.length);
  assert.deepEqual(b.made.at(-1).sent, [{ 1: true }]);
  assert.equal(hub.sent.length, 1);
  b.platform.stop();
});

test('in local-only mode the cloud is never used', async () => {
  const b = boot([{ id: records.plug.id, name: 'Kitchen Boiler' }], { mode: 'local', seen: heard(records.plug) });
  await b.platform.start();
  assert.equal(b.platform.hub, null);
  assert.equal(b.platform.devices.get(records.plug.id).link.hub, null);
  b.platform.stop();
});

test('local first: a link at home that drops for a moment is not said to have moved to the cloud', async () => {
  const { DeviceChannel } = await import('../src/channel.js');
  const { EventEmitter } = await import('node:events');
  const local = Object.assign(new EventEmitter(), { online: false, start() {}, stop() {} });
  const hub = new FakeHub({ dev1: true });
  hub.up();
  const channel = new DeviceChannel({ id: 'dev1', mode: 'hybrid', dps: { switch_1: 1 }, local, hub, holdMs: 80 });
  const moves = [];
  channel.on('via', (via) => moves.push(via));
  channel.start();
  assert.equal(channel.online, false, 'the home network is given its moment first');
  local.online = true; local.emit('online', true);
  assert.equal(channel.via, 'local');
  local.online = false; local.emit('online', false);
  assert.equal(channel.via, 'local', 'a drop is not shown at once');
  local.online = true; local.emit('online', true);
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(moves, []);
  local.online = false; local.emit('online', false);
  await waitFor(() => channel.via === 'cloud');
  assert.deepEqual(moves, ['cloud']);
  channel.stop();
});

test('a device added by hand can be more than a plug or a dimmer: switches with several buttons, lights and a curtain', async () => {
  const { MANUAL_TYPES, manualFields } = await import('../src/capabilities/templates.js');
  const { describeDevice } = await import('../src/capabilities/index.js');
  const as = (type) => describeDevice({ id: 'manual0000000000001', localKey: 'k'.repeat(16), name: 'x', sub: false, ...manualFields(type) });
  assert.deepEqual(MANUAL_TYPES.map((type) => as(type).kind), ['outlet', 'outlet', 'outlet', 'outlet', 'light', 'light', 'light', 'cover']);
  assert.deepEqual(as('switch3').dps, { switch_1: 1, switch_2: 2, switch_3: 3 });
  assert.deepEqual(as('light-colour').dps, { switch_led: 20, bright_value_v2: 22, temp_value_v2: 23, colour_data_v2: 24, work_mode: 21 });
  assert.deepEqual(as('curtain').dps, { control: 1, percent_control: 2, percent_state: 3 });
  // What is only assumed is marked as a trial; a plug and a dimmer are not.
  assert.deepEqual(MANUAL_TYPES.map((type) => as(type).trial), [false, false, false, false, false, true, true, true]);
  assert.equal(manualFields('aircon'), null);
});

test('with the cloud as a fallback, a command that fails on the home network goes through the cloud at once', async () => {
  const hub = new FakeHub({ [records.plug.id]: true });
  const b = boot([{ id: records.plug.id, name: 'Kitchen Boiler' }], { mode: 'hybrid', hub, seen: heard(records.plug) });
  await b.platform.start();
  await waitFor(() => b.made[0]?.connected);
  await new Promise((r) => setTimeout(r, 30));
  const { Service: S, Characteristic: C } = b.api.hap;
  const on = b.api.registered[0].accessory.getServiceById(S.Outlet, 'switch_1').getCharacteristic(C.On);
  b.made[0].set = async () => { throw new Error('Timeout waiting for status response'); };
  await on.setValue(true);
  await waitFor(() => hub.sent.length === 1);
  assert.deepEqual(hub.sent[0], [records.plug.id, [{ code: 'switch_1', value: true }]]);
  b.platform.stop();
});

test('on the home network alone, a command that fails is refused and nothing is sent elsewhere', async () => {
  const b = boot([{ id: records.plug.id, name: 'Kitchen Boiler' }], { seen: heard(records.plug) });
  await b.platform.start();
  await waitFor(() => b.made[0]?.connected);
  const { Service: S, Characteristic: C } = b.api.hap;
  const on = b.api.registered[0].accessory.getServiceById(S.Outlet, 'switch_1').getCharacteristic(C.On);
  b.made[0].set = async () => { throw new Error('Timeout waiting for status response'); };
  const before = quietLog.lines.length;
  on.setValue(true);
  await waitFor(() => quietLog.lines.slice(before).some(([, m]) => /command not carried out: Timeout waiting/.test(m)));
  b.platform.stop();
});

test('Adaptive Lighting: offered for a light with a warmth, and set up on it only when ticked', async () => {
  const described = describeDevice(records.bulb);
  assert.deepEqual(described.parts.find((p) => p.type === 'adaptive'), { key: 'adaptive', type: 'adaptive', label: 'Adaptive Lighting', of: 'light', optIn: true });
  assert.equal(describeDevice(records.dimmer).parts.some((p) => p.type === 'adaptive'), false, 'a dimmer has no warmth');

  const open = async (features) => {
    const b = boot([{ id: records.bulb.id, name: records.bulb.name, ...(features ? { features } : {}) }], { seen: heard(records.bulb), deviceOptions: { [records.bulb.id]: { dps: { 20: true, 22: 500, 23: 500 } } } });
    await b.platform.start();
    await waitFor(() => b.made[0]?.connected);
    return b;
  };
  const plain = await open(null);
  const acc = plain.api.registered[0].accessory;
  const controllersOf = (a) => Object.keys(a._associatedHAPAccessory.controllers ?? {});
  assert.deepEqual(controllersOf(acc), []);
  assert.equal(acc.services.filter((s) => s.subtype).length, 1, 'no service of its own');
  plain.platform.stop();

  const ticked = await open({ adaptive: true });
  const acc2 = ticked.api.registered[0].accessory;
  assert.equal(controllersOf(acc2).length, 1);
  assert.equal(acc2.services.filter((s) => s.subtype).length, 1);
  ticked.platform.stop();
  assert.deepEqual(controllersOf(acc2), [], 'taken off when the bridge stops');
});

test('a wireless button: each button a part, a press passed on as it comes and never held as a state', async () => {
  const described = describeDevice(records.button);
  assert.equal(described.kind, 'button');
  assert.equal(described.trial, true);
  assert.deepEqual(described.parts.map((p) => [p.key, p.type, p.label]), [['button_1', 'button', 'Button 1'], ['button_2', 'button', 'Button 2'], ['battery', 'battery', 'Battery']]);
  // A plug's own switch codes are never taken for buttons.
  assert.equal(describeDevice(records.toaster).parts.some((p) => p.type === 'button'), false);

  const hub = new FakeHub({ [records.button.id]: true });
  const { api, platform } = boot([{ id: records.button.id, name: 'Hall Button' }], { mode: 'hybrid', hub });
  await platform.start();
  await new Promise((r) => setTimeout(r, 20));
  const acc = api.registered[0].accessory;
  const { Service: S, Characteristic: C } = api.hap;
  const one = acc.getServiceById(S.StatelessProgrammableSwitch, 'button_1').getCharacteristic(C.ProgrammableSwitchEvent);
  const two = acc.getServiceById(S.StatelessProgrammableSwitch, 'button_2').getCharacteristic(C.ProgrammableSwitchEvent);
  assert.deepEqual(one.props.validValues, [0, 1, 2]);
  const heard = [];
  one.on('change', ({ newValue }) => heard.push(['1', newValue]));
  two.on('change', ({ newValue }) => heard.push(['2', newValue]));
  hub.report(records.button.id, [{ code: 'switch1_value', value: 'single_click' }]);
  hub.report(records.button.id, [{ code: 'switch1_value', value: 'single_click' }]); // the same press again is a press again
  hub.report(records.button.id, [{ code: 'switch2_value', value: 'double_click' }]);
  hub.report(records.button.id, [{ code: 'switch1_value', value: 'long_press' }]);
  assert.deepEqual(heard, [['1', 0], ['1', 0], ['2', 1], ['1', 2]]);
  // What the cloud answers when asked (not the device's own report) is no press.
  const asked = [{ code: 'switch1_value', value: 'single_click' }];
  asked.own = false;
  hub.report(records.button.id, asked);
  assert.equal(heard.length, 4);
  platform.stop();
});

test('an infrared remote: nothing to show until it is taught, then a switch for each button that sends its signal', async () => {
  const none = describeDevice(records.remote);
  assert.deepEqual([none.kind, none.supported, none.parts.length, none.dps.ir_send, none.dps.ir_learnt], ['remote', true, 0, 201, 202]);
  const taught = { ...records.remote, irButtons: [{ id: 'a1', name: 'TV Power', code: 'QUJDRA==' }, { id: 'b2', name: 'TV Mute', code: 'RUZHSA==' }] };
  assert.deepEqual(describeDevice(taught).parts.map((p) => [p.key, p.type, p.label]), [['ir_a1', 'irbutton', 'TV Power'], ['ir_b2', 'irbutton', 'TV Mute']]);

  const storage = tmpDir();
  const api = makeApi(storage);
  writeJson(pluginPaths(storage).devices, { devices: { [records.remote.id]: records.remote }, savedAt: 1 });
  writeJson(pluginPaths(storage).ir, { devices: { [records.remote.id]: taught.irButtons } });
  const made = [];
  const platform = new TuyaEasyPlatform(quietLog, { platform: 'TuyaEasy', name: 'Tuya Easy', mode: 'local', devices: [{ id: records.remote.id, name: 'Living IR Remote' }] }, api, {
    createScanner: () => new FakeScanner(heard(records.remote)),
    createDevice: (options) => { const d = new FakeTuya(options, { dps: {} }); made.push(d); return d; },
    graceMs: 40, watch: false,
  });
  await platform.start();
  await waitFor(() => made[0]?.connected);
  await new Promise((r) => setTimeout(r, 5));
  const acc = api.registered[0].accessory;
  const { Service: S, Characteristic: C } = api.hap;
  assert.deepEqual(acc.services.filter((s) => s.subtype).map((s) => s.displayName), ['TV Power', 'TV Mute'], 'named by what they do');
  const power = acc.getServiceById(S.Switch, 'ir_a1').getCharacteristic(C.On);
  await power.handleSetRequest(true);
  assert.deepEqual(made[0].sent, [{ 201: JSON.stringify({ control: 'send_ir', head: '', key1: '1QUJDRA==', type: 0, delay: 300 }) }]);
  await power.handleSetRequest(false);
  assert.equal(made[0].sent.length, 1, 'switching it off sends nothing');
  await waitFor(() => power.value === false);
  platform.stop();
});

test('a star projector: background, lasers and rotation, each a part of its own, on its own data points', async () => {
  const fnOf = (type, values = {}) => ({ type, values: JSON.stringify(values) });
  // As the account gives it: the light's functions only, nothing about the lasers or the rotation.
  records.projector = {
    id: 'prj00000000000000031', name: 'Galaxy Lamp', localKey: 'aaaabbbbccccdddd', category: 'dj', productName: 'Galaxy Projector ', productId: 'xyns744guzebtoit', sub: false,
    functions: { switch_led: fnOf('Boolean'), work_mode: fnOf('Enum', { range: ['white', 'colour', 'scene', 'music'] }), bright_value_v2: fnOf('Integer', { min: 10, max: 1000, scale: 0 }), colour_data_v2: fnOf('Json'), scene_data_v2: fnOf('Json'), countdown_1: fnOf('Integer', { min: 0, max: 86400 }) },
    statusRange: {}, dpMap: Object.fromEntries(Object.entries({ switch_led: 20, work_mode: 21, bright_value_v2: 22, colour_data_v2: 24, scene_data_v2: 25, countdown_1: 26 }).map(([c, dp]) => [c, { dp, local: true }])),
    status: {},
  };
  try {
    const described = describeDevice(records.projector);
    assert.equal(described.trial, true);
    assert.deepEqual(described.parts.map((p) => [p.key, p.type, p.label]), [['background', 'light', 'Background'], ['laser', 'light', 'Laser'], ['rotation', 'fan', 'Rotation']]);
    // What a real projector of this kind sent (from Home Assistant): background purple at 35%, lasers at 30%, slowest rotation.
    const { acc, S, C, sent, platform, made } = await local(records.projector, { 20: true, 21: 'white', 22: 304, 24: '010f032a015d', 25: '00', 26: 0, 101: 10, 102: true, 103: true });
    const background = acc.getServiceById(S.Lightbulb, 'background');
    const laser = acc.getServiceById(S.Lightbulb, 'laser');
    const rotation = acc.getServiceById(S.Fanv2, 'rotation');
    await waitFor(() => laser.getCharacteristic(C.Brightness).value === 30);
    assert.equal(background.getCharacteristic(C.On).value, true);
    assert.equal(background.getCharacteristic(C.Brightness).value, 35, 'the background takes its brightness from its colour');
    assert.equal(background.getCharacteristic(C.Hue).value, 271);
    assert.equal(rotation.getCharacteristic(C.Active).value, 1);
    assert.equal(rotation.getCharacteristic(C.RotationSpeed).value, 1, 'the slowest turn, as the Tuya app shows it');

    await laser.getCharacteristic(C.Brightness).setValue(100);
    await rotation.getCharacteristic(C.RotationSpeed).setValue(50);
    await background.getCharacteristic(C.Brightness).setValue(80);
    await laser.getCharacteristic(C.On).setValue(false);
    await waitFor(() => sent().length === 4);
    assert.deepEqual(sent().slice(0, 2), [{ 22: 1000 }, { 101: 500 }]);
    assert.deepEqual(readColour(sent()[2]['24'], true), { h: 271, s: 81, v: 80 });
    assert.deepEqual(sent()[3], { 102: false });

    // With the projector itself off, no part shows on; switching a light on switches the projector on.
    made[0].press({ 20: false });
    await waitFor(() => background.getCharacteristic(C.On).value === false);
    assert.equal(rotation.getCharacteristic(C.Active).value, 0);
    await background.getCharacteristic(C.On).setValue(true);
    await waitFor(() => sent().length === 5);
    assert.deepEqual(sent()[4], { 103: true, 20: true });
    platform.stop();
  } finally {
    delete records.projector;
  }
});

test('a star projector of category xktyd shows background, lasers and rotation; other xktyd devices are left as they were', () => {
  const fnOf = (type, values = {}) => ({ type, values: JSON.stringify(values) });
  const projector = {
    id: 'prj00000000000000032', name: 'Star Projector', localKey: '****************', category: 'xktyd', productName: 'Smart-Star-Projector', productId: '4sgpxbypfkfiveru', sub: false,
    functions: { switch_led: fnOf('Boolean'), work_mode: fnOf('Enum', { range: ['white', 'colour', 'scene', 'music'] }), bright_value_v2: fnOf('Integer', { min: 10, max: 1000, scale: 0, step: 1 }), colour_data_v2: fnOf('Json'), scene_data_v2: fnOf('Json'), countdown_1: fnOf('Integer', { min: 0, max: 86400, scale: 0, step: 1 }) },
    statusRange: {}, status: {},
    dpMap: Object.fromEntries(Object.entries({ switch_led: 20, work_mode: 21, bright_value_v2: 22, colour_data_v2: 24, scene_data_v2: 25, countdown_1: 26 }).map(([code, dp]) => [code, { dp, local: true }])),
  };
  const described = describeDevice(projector);
  assert.deepEqual(described.parts.map((p) => [p.key, p.type]), [['background', 'light'], ['laser', 'light'], ['rotation', 'fan']]);
  assert.equal(described.dps.star_speed, 101);
  assert.equal(described.dps.laser_switch, 102);
  assert.equal(described.dps.background_switch, 103);
  const other = describeDevice({ ...projector, id: 'prj00000000000000033', productId: 'someotherproduct' });
  assert.equal(other.parts.some((p) => p.key === 'laser'), false, 'another product of the same category gains no projector parts');
});

test('a device brought without all its details is not judged: neither cloud only nor unsupported', () => {
  const described = describeDevice({ ...records.plug, functions: {}, statusRange: {}, dpMap: {}, incomplete: ['functions', 'dataPoints'] });
  assert.equal(described.reason, 'incomplete');
  assert.equal(described.cloudOnly, false);
});

test('a shutter that tells no position: known only from a command that worked or the device\'s own report', async () => {
  records.shutter = {
    ...records.curtain, id: 'sht00000000000000031', name: 'Bedroom Shutter',
    functions: { control: records.curtain.functions.control }, statusRange: {}, dpMap: { control: { dp: 1, local: true } }, status: { control: 'stop' },
  };
  try {
    const { acc, S, C, sent, made, platform } = await local(records.shutter, { 1: 'stop' });
    const cover = acc.getServiceById(S.WindowCovering, 'cover');
    const current = () => cover.getCharacteristic(C.CurrentPosition).handleGetRequest();
    const target = () => cover.getCharacteristic(C.TargetPosition).handleGetRequest();
    await assert.rejects(current(), 'never known: not responding rather than "closed"');

    // A command that fails changes nothing.
    const send = made[0].set;
    made[0].set = async () => { throw new Error('no answer'); };
    await assert.rejects(cover.getCharacteristic(C.TargetPosition).handleSetRequest(0));
    await assert.rejects(current(), 'still not known after a command that failed');
    made[0].set = send;

    // Closed in Apple Home, then opened with the wall switch.
    await cover.getCharacteristic(C.TargetPosition).handleSetRequest(0);
    assert.deepEqual(sent().at(-1), { 1: 'close' });
    assert.equal(await current(), 0);
    made[0].press({ 1: 'open' });
    await waitFor(async () => (await current().catch(() => null)) === 100);
    assert.equal(await target(), 100, 'the wall switch wins over what Apple Home asked');
    // Stopped half way by the wall switch: the last report it gave still stands.
    made[0].press({ 1: 'stop' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(await current(), 100);
    platform.stop();
  } finally {
    delete records.shutter;
  }
});

test('a curtain that tells its position: offline, or before it gave its position, is "No Response", never open or closed', async () => {
  for (const reversed of [false, true]) {
    const b = boot([{ id: records.curtain.id, name: records.curtain.name, reversed }], { seen: heard(records.curtain), deviceOptions: { [records.curtain.id]: { dps: { 1: 'stop', 2: 0, 3: 0 } } } });
    await b.platform.start();
    await waitFor(() => b.made[0]?.connected);
    const { Service: S, Characteristic: C } = b.api.hap;
    const cover = b.api.registered[0].accessory.getServiceById(S.WindowCovering, 'cover');
    const current = () => cover.getCharacteristic(C.CurrentPosition).handleGetRequest();
    await waitFor(async () => (await current().catch(() => null)) === (reversed ? 0 : 100));
    b.made[0].reachable = false;
    b.made[0].drop();
    await new Promise((r) => setTimeout(r, 120));
    await assert.rejects(current(), `offline (reversed: ${reversed})`);
    await assert.rejects(cover.getCharacteristic(C.TargetPosition).handleGetRequest(), `offline target (reversed: ${reversed})`);
    b.platform.stop();
  }
});

test('a curtain that has not given its position yet is "No Response" even after its other values came', async () => {
  const b = boot([{ id: records.curtain.id, name: records.curtain.name, reversed: true }], { seen: heard(records.curtain), deviceOptions: { [records.curtain.id]: { dps: { 1: 'stop', 2: 100, 3: 100 }, quiet: true } } });
  await b.platform.start();
  await waitFor(() => b.made[0]?.connected);
  const { Service: S, Characteristic: C } = b.api.hap;
  const cover = b.api.registered[0].accessory.getServiceById(S.WindowCovering, 'cover');
  const current = () => cover.getCharacteristic(C.CurrentPosition).handleGetRequest();
  b.made[0].press({ 1: 'stop' }); // the control is heard, the position not yet
  await new Promise((r) => setTimeout(r, 40));
  await assert.rejects(current());
  b.made[0].press({ 3: 40 });
  await waitFor(async () => (await current().catch(() => null)) === 40);
  b.platform.stop();
});
