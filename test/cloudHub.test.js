import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { CloudHub } from '../src/cloudHub.js';
import { waitFor } from './support.js';

class FakeMqtt extends EventEmitter {
  constructor() { super(); this.subscribed = []; this.ended = false; }
  subscribe(topics, options, done) { this.subscribed.push(...topics); done?.(); }
  end() { this.ended = true; }
}
const cloudOf = (extra = {}) => ({
  sent: [],
  async status(ids) { return ids.map((id) => ({ id, online: true, status: { switch_1: false } })); },
  async commands(id, commands) { this.sent.push([id, commands]); },
  async homes() { return [{ id: '77', name: 'Home' }]; },
  async messageConfig() { return { url: 'ssl://m1.tuyaeu.com:8883', clientId: 'c', username: 'u', password: 'p', expireTime: 7200, ownerTopic: 'cloud/token/in/{ownerId}', deviceTopic: 'cloud/dev/{devId}' }; },
  ...extra,
});

test('the state of every device is read at start, then changes are listened for on the right topics', async () => {
  const clients = [];
  const urls = [];
  const hub = new CloudHub({ cloud: cloudOf(), devices: [{ id: 'd1', local: true }, { id: 'd2', local: false }], connect: (url) => { urls.push(url); const c = new FakeMqtt(); clients.push(c); return c; } });
  const reports = [];
  hub.on('report', (id, items) => reports.push([id, items.map((i) => ({ ...i })), items.own]));
  await hub.start();
  assert.equal(hub.ready, true);
  assert.equal(hub.isOnline('d1'), true);
  assert.deepEqual(reports[0], ['d1', [{ code: 'switch_1', value: false }], false]);
  await waitFor(() => clients.length);
  assert.equal(urls[0], 'mqtts://m1.tuyaeu.com:8883');
  clients[0].emit('connect');
  assert.deepEqual(clients[0].subscribed, ['cloud/token/in/77', 'cloud/dev/d1/pen', 'cloud/dev/d2/sta']);
  reports.length = 0;
  clients[0].emit('message', 't', Buffer.from(JSON.stringify({ protocol: 4, data: { devId: 'd1', status: [{ dpId: 1, value: true, t: 1 }] } })));
  clients[0].emit('message', 't', Buffer.from(JSON.stringify({ protocol: 20, data: { bizCode: 'offline', bizData: { devId: 'd2' } } })));
  clients[0].emit('message', 't', Buffer.from('not json'));
  assert.deepEqual(reports.find(([id]) => id === 'd1')[1], [{ dpId: 1, value: true, t: 1 }]);
  assert.equal(hub.isOnline('d2'), false);
  hub.stop();
  assert.equal(clients[0].ended, true);
});

test('a command goes to the cloud by function code', async () => {
  const cloud = cloudOf();
  const hub = new CloudHub({ cloud, devices: [{ id: 'd1', local: true }], connect: () => new FakeMqtt() });
  await hub.start();
  await hub.send('d1', [{ code: 'switch_1', value: true }]);
  assert.deepEqual(cloud.sent, [['d1', [{ code: 'switch_1', value: true }]]]);
  hub.stop();
});

test('a cloud that does not answer leaves the hub not ready and says why', async () => {
  const hub = new CloudHub({ cloud: cloudOf({ async status() { throw new Error('Tuya did not answer in time.'); } }), devices: [{ id: 'd1', local: true }], connect: () => new FakeMqtt() });
  await assert.rejects(hub.start(), /did not answer/);
  assert.equal(hub.ready, false);
  assert.match(hub.problem, /did not answer/);
  hub.stop();
});
