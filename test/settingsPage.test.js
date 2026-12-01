import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { linkCodeSvg, manualFromOther, otherPluginEntries } from '../homebridge-ui/server.js';
import { tmpDir } from './support.js';

test('the code to scan scales with its box, so it is never cut off', () => {
  const svg = linkCodeSvg('tuyaSmart--qrLogin?token=abc');
  assert.match(svg, /^<svg[^>]* viewBox="0 0 256 256"/);
  assert.doesNotMatch(svg, /<svg[^>]* width="/);
});

test('another local Tuya plugin is read from the settings file only, and this plugin is skipped', () => {
  const file = path.join(tmpDir(), 'config.json');
  fs.writeFileSync(file, JSON.stringify({ platforms: [
    { platform: 'TuyaLan', devices: [{ type: 'Outlet', name: 'Plug', id: 'a', key: '0123456789abcdef', ip: '10.0.0.2' }, { type: 'Fan', name: 'Fan', id: 'b', key: '0123456789abcdef' }, { name: 'no key', id: 'c' }] },
    { platform: 'TuyaEasy', devices: [{ id: 'mine' }] },
    { platform: 'TuyaPlatform', options: {} },
  ] }));
  const list = otherPluginEntries(file);
  assert.deepEqual(list.map((e) => e.id), ['a', 'b']);
  assert.deepEqual(manualFromOther(list[0]), { type: 'outlet', dpPower: 1 });
  assert.equal(manualFromOther(list[1]), null);
  assert.deepEqual(otherPluginEntries(path.join(tmpDir(), 'missing.json')), []);
});
