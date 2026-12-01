import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeDevice, levelToPercent, partName, percentToLevel } from '../src/capabilities/index.js';
import { records } from './support.js';

test('a plug is one outlet on the data point the account gave', () => {
  const d = describeDevice(records.plug);
  assert.equal(d.kind, 'outlet');
  assert.equal(d.supported, true);
  assert.deepEqual(d.parts.map((p) => [p.key, p.type, p.dp, p.label]), [['switch_1', 'outlet', 1, null]]);
  assert.equal(partName('Kitchen Boiler', d.parts[0]), 'Kitchen Boiler');
});

test('a socket with a USB port is two parts, each named after the device', () => {
  const d = describeDevice(records.toaster);
  assert.deepEqual(d.parts.map((p) => [p.key, p.dp, partName('Kitchen Toaster', p)]), [
    ['switch_1', 1, 'Kitchen Toaster Switch'],
    ['switch_usb1', 7, 'Kitchen Toaster USB'],
  ]);
});

test('a dimmer is a light with its level and range', () => {
  const d = describeDevice(records.dimmer);
  assert.equal(d.kind, 'light');
  assert.equal(d.parts.length, 1);
  assert.deepEqual(d.parts[0].bright, { code: 'bright_value_1', dp: 2, min: 10, max: 1000 });
  assert.equal(d.parts[0].dp, 1);
  assert.equal(levelToPercent(350, d.parts[0].bright), 35);
  assert.equal(percentToLevel(35, d.parts[0].bright), 350);
  assert.equal(percentToLevel(0, d.parts[0].bright), 10);
});

test('what is not covered yet says why and is not offered', () => {
  const d = describeDevice(records.sensor);
  assert.equal(d.supported, false);
  assert.equal(d.reason, 'unsupported_kind');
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
