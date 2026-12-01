import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { LanScanner, parseBroadcast } from '../src/scan.js';
import { waitFor } from './support.js';

const require = createRequire(import.meta.url);
const { MessageParser, CommandType } = require('tuyapi/lib/message-parser');
const { UDP_KEY } = require('tuyapi/lib/config');

const announce = (payload) => new MessageParser({ key: UDP_KEY, version: '3.3' }).encode({ data: payload, commandByte: CommandType.UDP_NEW, sequenceN: 0 });

test('a device announcing itself is read: its ID, address and protocol version', () => {
  const found = parseBroadcast(announce({ ip: '192.168.1.41', gwId: 'plug0000000000000001', version: '3.4', productKey: 'pk' }));
  assert.deepEqual(found, { id: 'plug0000000000000001', ip: '192.168.1.41', version: '3.4', productKey: 'pk' });
});

test('anything else heard on the port is ignored', () => {
  assert.equal(parseBroadcast(Buffer.from('not a tuya packet')), null);
  assert.equal(parseBroadcast(Buffer.alloc(0)), null);
});

test('the listener keeps where each device is and says when it moves', async () => {
  const port = 46000 + Math.floor(Math.random() * 1000);
  const scanner = new LanScanner({ ports: [port] });
  const moves = [];
  scanner.on('seen', (entry, before) => moves.push([entry.ip, before?.ip ?? null]));
  scanner.start();
  const sender = dgram.createSocket('udp4');
  const send = (ip) => new Promise((resolve) => { sender.send(announce({ ip, gwId: 'dev1', version: '3.3' }), port, '127.0.0.1', resolve); });
  await send('192.168.1.41');
  await waitFor(() => scanner.get('dev1'));
  await send('192.168.1.41');
  await send('192.168.1.99');
  await waitFor(() => scanner.get('dev1')?.ip === '192.168.1.99');
  assert.deepEqual(moves, [['192.168.1.41', null], ['192.168.1.99', '192.168.1.41']]);
  sender.close();
  scanner.stop();
});
