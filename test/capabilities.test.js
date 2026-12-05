import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeDevice, levelToPercent, overMatter, partName, percentToLevel } from '../src/capabilities/index.js';
import { records } from './support.js';

test('a plug is one outlet on the data point the account gave', () => {
  const d = describeDevice(records.plug);
  assert.equal(d.kind, 'outlet');
  assert.equal(d.supported, true);
  assert.deepEqual(d.parts.filter((p) => p.type !== 'readings' && p.type !== 'timer').map((p) => [p.key, p.type, p.dp, p.label]), [['switch_1', 'outlet', 1, null]]);
  // Its own timer is offered too, unticked: the time left as a number in Apple Home.
  assert.deepEqual(d.parts.filter((p) => p.type === 'timer').map((p) => [p.key, p.dp, p.optIn]), [['timer_1', 9, true]]);
  // It also reports its power: a reading, with the scale the account gave (tenths of a watt here).
  assert.deepEqual(d.parts.find((p) => p.type === 'readings').readings, { power: { code: 'cur_power', dp: 19, divide: 10 } });
  assert.equal(partName('Kitchen Boiler', d.parts[0]), 'Kitchen Boiler');
});

test('a socket with a USB port is two parts, each named after the device', () => {
  const d = describeDevice(records.toaster);
  assert.deepEqual(d.parts.map((p) => [p.key, p.dp, partName('Kitchen Toaster', p)]), [
    ['switch_1', 1, 'Kitchen Toaster'],
    ['switch_usb1', 7, 'Kitchen Toaster USB'],
  ]);
});

test('a dimmer is a light with its level and range', () => {
  const d = describeDevice(records.dimmer);
  assert.equal(d.kind, 'light');
  assert.equal(d.parts.length, 1);
  // The one light carries the device's name alone: no "Light 1" after it.
  assert.equal(partName('Down Light', d.parts[0]), 'Down Light');
  assert.deepEqual(d.parts[0].bright, { code: 'bright_value_1', dp: 2, min: 10, max: 1000 });
  assert.equal(d.parts[0].dp, 1);
  assert.equal(levelToPercent(350, d.parts[0].bright), 35);
  assert.equal(percentToLevel(35, d.parts[0].bright), 350);
  assert.equal(percentToLevel(0, d.parts[0].bright), 10);
});

test('what is not covered yet says why and is not offered', () => {
  const d = describeDevice(records.camera);
  assert.equal(d.supported, false);
  assert.equal(d.reason, 'unsupported_kind');
  // A sensor behind a hub is known, but not reachable on the home network alone.
  const s = describeDevice(records.sensor);
  assert.equal(s.kind, 'sensor');
  assert.equal(s.reason, 'through_hub');
  assert.equal(s.cloudOnly, true);
  assert.equal(s.supported, false);
  assert.equal(describeDevice({ ...records.plug, localKey: null }).reason, 'no_key');
  assert.equal(describeDevice({ ...records.plug, sub: true }).reason, 'through_hub');
});

test('without data point numbers from the account the usual ones are used and marked', () => {
  const d = describeDevice({ ...records.toaster, dpMap: {} });
  assert.equal(d.guessed, true);
  assert.deepEqual(d.parts.map((p) => p.dp), [1, 7]);
});

test('a device added by hand is what the owner said it is', () => {
  const d = describeDevice({ id: 'x', localKey: '0123456789abcdef', manual: { type: 'dimmer' } });
  assert.equal(d.kind, 'light');
  assert.equal(d.parts[0].bright.dp, 2);
});

test('several switches in one device are round buttons (outlets) whatever its kind', () => {
  const d = describeDevice({ ...records.toaster, category: 'kg' });
  assert.deepEqual(d.parts.map((p) => p.type), ['outlet', 'outlet']);
  assert.equal(describeDevice({ ...records.plug, category: 'kg' }).parts[0].type, 'switch');
});

test('a USB port the account names but codes as a plain switch is still a USB port', () => {
  const d = describeDevice({ ...records.toaster,
    functions: { switch_1: { type: 'Boolean', name: 'Switch 1' }, switch_2: { type: 'Boolean', name: 'USB 1' } },
    dpMap: { switch_1: { dp: 1, local: true }, switch_2: { dp: 2, local: true } } });
  assert.deepEqual(d.parts.map((p) => [p.key, p.label]), [['switch_1', null], ['switch_2', 'USB']]);
});

test('two plain switches with nothing to tell them apart are numbered', () => {
  const d = describeDevice({ ...records.toaster, functions: { switch_1: { type: 'Boolean' }, switch_2: { type: 'Boolean' } }, dpMap: { switch_1: { dp: 1, local: true }, switch_2: { dp: 2, local: true } } });
  assert.deepEqual(d.parts.map((p) => p.label), ['Switch 1', 'Switch 2']);
});

test('each part says whether it is shown over Matter: the plug and its readings are, time left is not', () => {
  const d = describeDevice(records.plug);
  const by = Object.fromEntries(d.parts.map((p) => [p.type, overMatter(p)]));
  assert.equal(by.outlet, true);
  assert.equal(by.readings, true);
  assert.equal(by.timer, false);
  assert.equal(overMatter({ type: 'sensor', sensor: 'smoke' }), false);
  assert.equal(overMatter({ type: 'sensor', sensor: 'motion' }), true);
});
