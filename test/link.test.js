import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DeviceLink } from '../src/deviceLink.js';
import { FakeScanner, FakeTuya, waitFor } from './support.js';

const make = (extra = {}, device = {}) => {
  const made = [];
  const link = new DeviceLink({
    id: 'dev1', key: '0123456789abcdef', retrySteps: [20, 20], ...extra,
    createDevice: (options) => { const d = new FakeTuya(options, device.next?.() ?? device); made.push(d); return d; },
  });
  return { link, made };
};

test('it connects at the address the device announced and reports its state', async () => {
  const scanner = new FakeScanner({ dev1: { id: 'dev1', ip: '192.168.1.41', version: '3.4' } });
  const { link, made } = make({ scanner }, { dps: { 1: true } });
  link.start();
  await waitFor(() => link.online && link.state['1'] === true);
  assert.equal(made[0].options.ip, '192.168.1.41');
  assert.equal(made[0].options.version, '3.4');
  assert.deepEqual(link.address, { ip: '192.168.1.41', version: '3.4' });
  link.stop();
});

test('a command is sent as data points and shows at once', async () => {
  const { link, made } = make({ host: '10.0.0.5', version: '3.3' });
  link.start();
  await waitFor(() => link.online);
  await link.set({ 1: true });
  assert.deepEqual(made[0].sent, [{ 1: true }]);
  assert.equal(link.state['1'], true);
  link.stop();
});

test('a change made at the device itself is passed on', async () => {
  const { link, made } = make({ host: '10.0.0.5', version: '3.3' });
  const changes = [];
  link.on('state', (state, changed) => changes.push(changed));
  link.start();
  await waitFor(() => link.online && changes.length);
  made[0].press({ 1: true });
  assert.deepEqual(changes.at(-1), { 1: true });
  link.stop();
});

test('a lost link is opened again by itself, at the new address when the device moved', async () => {
  const scanner = new FakeScanner({ dev1: { id: 'dev1', ip: '192.168.1.41', version: '3.3' } });
  const { link, made } = make({ scanner });
  link.start();
  await waitFor(() => link.online);
  scanner.seen.set('dev1', { id: 'dev1', ip: '192.168.1.99', version: '3.3' });
  made[0].drop();
  assert.equal(link.online, false);
  await waitFor(() => link.online);
  assert.equal(made.at(-1).options.ip, '192.168.1.99');
  link.stop();
});

test('with no address yet it waits, and connects as soon as the device is heard', async () => {
  const scanner = new FakeScanner();
  const { link, made } = make({ scanner, retrySteps: [60_000] });
  link.start();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(made.length, 0);
  scanner.hear({ id: 'dev1', ip: '192.168.1.50', version: '3.5' });
  await waitFor(() => link.online);
  assert.equal(made[0].options.version, '3.5');
  link.stop();
});

test('an address typed by hand with no version tries the versions in turn', async () => {
  let n = 0;
  const { link, made } = make({ host: '10.0.0.5' }, { next: () => ({ reachable: (n += 1) >= 3 }) });
  link.start();
  await waitFor(() => link.online);
  assert.deepEqual(made.map((d) => d.options.version), ['3.3', '3.4', '3.5']);
  link.stop();
});

test('a command to a device that is not reachable is refused', async () => {
  const { link } = make({ host: '10.0.0.5' }, { reachable: false });
  await assert.rejects(link.set({ 1: true }), /not reachable/);
});

test('a device that does not connect says why', async () => {
  const scanner = new FakeScanner();
  const unheard = make({ scanner, retrySteps: [60_000] });
  unheard.link.start();
  await waitFor(() => unheard.link.problem);
  assert.equal(unheard.link.problem.kind, 'unheard');
  assert.match(unheard.link.problemText(), /has not announced itself/);
  unheard.link.stop();

  const refused = make({ host: '10.0.0.5', version: '3.4', retrySteps: [60_000] }, { reachable: false });
  refused.link.start();
  await waitFor(() => refused.link.problem);
  assert.deepEqual(refused.link.problem, { kind: 'refused', ip: '10.0.0.5', version: '3.4', message: 'connection timed out' });
  assert.match(refused.link.problemText(), /found at 10\.0\.0\.5 \(protocol 3\.4\) but the connection failed: the device did not answer in time \(connection timed out\)/);
  refused.link.stop();
});

test('a command sent during a short loss can wait for the device to come back', async () => {
  let n = 0;
  const { link } = make({ host: '10.0.0.5', version: '3.3', retrySteps: [60_000] }, { next: () => ({ reachable: (n += 1) >= 2 }) });
  link.start();
  await waitFor(() => link.problem); // the first try failed; the next is a minute away
  const [first, second] = [link.waitOnline(2000), link.waitOnline(2000)];
  assert.equal(first, second, 'commands in a row share one wait');
  assert.equal(await first, true, 'asked again at once, not a minute later');
  await link.set({ 1: true });
  link.stop();
});

test('the wait for a device that stays away ends without it', async () => {
  const { link } = make({ host: '10.0.0.5', version: '3.3', retrySteps: [60_000] }, { reachable: false });
  link.start();
  await waitFor(() => link.problem);
  assert.equal(await link.waitOnline(60), false);
  assert.equal(await link.waitOnline(60), false);
  link.stop();
  assert.equal(await link.waitOnline(60), false);
});

test('a device that does not connect says whether it is still heard on the network', async () => {
  const heard = new FakeScanner({ dev1: { id: 'dev1', ip: '10.0.0.5', version: '3.3', at: Date.now() } });
  const a = make({ scanner: heard, retrySteps: [60_000] }, { reachable: false });
  a.link.start();
  await waitFor(() => a.link.problem);
  // No answer at all (the fake's "connection timed out"): the way to the device is cut.
  assert.match(a.link.problemText(), /still announces itself.*gets no answer.*Possible causes, none of them certain.*reconnect the device from the router, or switch it off and on/);
  // Said in full once; the same problem again is said in a few words, until it has been back.
  assert.match(a.link.problemNote(), /Possible causes, none of them certain/);
  assert.equal(a.link.problemNote(), 'no connection at 10.0.0.5 (protocol 3.3): the device did not answer in time');
  assert.equal(a.link.problemNote(), 'no connection at 10.0.0.5 (protocol 3.3): the device did not answer in time');
  a.link.toldProblem = null; // what a connection on the home network does
  assert.match(a.link.problemNote(), /Possible causes, none of them certain/);
  // Turned away: something else holds its few connections.
  a.link.problem = { ...a.link.problem, message: 'connect ECONNREFUSED 10.0.0.5:6668' };
  assert.match(a.link.problemText(), /turns the connection away.*another plugin or app/);
  a.link.stop();

  const silent = new FakeScanner({ dev1: { id: 'dev1', ip: '10.0.0.5', version: '3.3', at: Date.now() - 10 * 60_000 } });
  const b = make({ scanner: silent, retrySteps: [60_000] }, { reachable: false });
  b.link.start();
  await waitFor(() => b.link.problem);
  assert.match(b.link.problemText(), /has not announced itself for 10 min/);
  b.link.stop();
});

test('the link is patient with a device that answers late, and a command is not kept waiting', async () => {
  const scanner = new FakeScanner({ dev1: { id: 'dev1', ip: '192.168.1.41', version: '3.3' } });
  const made = [];
  const link = new DeviceLink({
    id: 'dev1', key: '0123456789abcdef', scanner, retrySteps: [20, 20], commandWaitMs: 40,
    createDevice: (options) => {
      const d = new FakeTuya(options, { dps: { 1: false } });
      d._connectTimeout = 5; // the library's own waits, in seconds
      d._responseTimeout = 2;
      made.push(d);
      return d;
    },
  });
  link.start();
  await waitFor(() => link.online);
  assert.equal(made[0]._connectTimeout, 15);
  assert.equal(made[0]._responseTimeout, 8);
  // A command the device takes too long to answer is given up, so it can go through the cloud.
  made[0].set = () => new Promise((resolve) => { setTimeout(resolve, 300); });
  const began = Date.now();
  await assert.rejects(link.set({ 1: true }), /did not answer the command in time/);
  assert.ok(Date.now() - began < 200);
  // One that is answered in time goes through as before.
  made[0].set = async ({ data }) => ({ dps: data });
  await link.set({ 1: true });
  assert.equal(link.state['1'], true);
  link.stop();
});
