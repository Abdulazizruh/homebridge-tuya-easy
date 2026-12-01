import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TuyaCloud, decryptData, encryptData, pollLink, requestSecret, signRequest, startLink } from '../src/tuyaCloud.js';

const json = (body) => ({ ok: true, status: 200, json: async () => body });

test('the link asks for a code with the user code and gives the text to scan', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push([url, init.method]); return json({ success: true, result: { qrcode: 'tok123' } }); };
  const r = await startLink(' CxVtest ', { fetchImpl });
  assert.equal(r.token, 'tok123');
  assert.equal(r.qrText, 'tuyaSmart--qrLogin?token=tok123');
  assert.match(calls[0][0], /qrcode\/tokens\?clientid=HA_3y9q4ak7g4ephrvke&usercode=CxVtest&schema=haauthorize$/);
  assert.equal(calls[0][1], 'POST');
});

test('a refused user code says so', async () => {
  await assert.rejects(startLink('bad', { fetchImpl: async () => json({ success: false, msg: 'user code invalid' }) }), /user code invalid/);
  await assert.rejects(startLink(''), /missing/);
});

test('polling gives nothing until the owner confirms, then the session', async () => {
  assert.equal(await pollLink('tok', 'code', { fetchImpl: async () => json({ success: false }) }), null);
  const s = await pollLink('tok', 'code', { fetchImpl: async () => json({ success: true, t: 1000, result: { endpoint: 'https://apigw.tuyaeu.com', terminal_id: 't1', username: 'me@example.com', uid: 'u1', access_token: 'a', refresh_token: 'r', expire_time: 7200 } }) });
  assert.equal(s.endpoint, 'https://apigw.tuyaeu.com');
  assert.equal(s.expiresAt, 1000 + 7200 * 1000);
  assert.equal(s.refreshToken, 'r');
});

test('what is encrypted for a request can be read back, and a wrong secret is refused', () => {
  const { secret, hashKey } = requestSecret('11111111-2222-3333-4444-555555555555', 'refreshTOKEN123');
  assert.equal(secret.length, 16);
  assert.equal(hashKey.length, 32);
  const data = encryptData('{"homeId":"12345"}', secret, 'ABCDEFGHJKMN');
  // The nonce is sent as its own base64 block, then the ciphertext with its tag.
  assert.equal(data.slice(0, 16), Buffer.from('ABCDEFGHJKMN').toString('base64'));
  const wire = Buffer.concat([Buffer.from('ABCDEFGHJKMN'), Buffer.from(data.slice(16), 'base64')]).toString('base64');
  assert.equal(decryptData(wire, secret), '{"homeId":"12345"}');
  assert.throws(() => decryptData(wire, 'xxxxxxxxxxxxxxxx'));
});

test('the signature covers the headers that have a value, then the encrypted data', () => {
  const a = signRequest('k', { 'X-appKey': 'app', 'X-requestId': 'rid', 'X-sid': '', 'X-time': '1', 'X-token': 'tok' }, 'Q', 'B');
  const b = signRequest('k', { 'X-appKey': 'app', 'X-requestId': 'rid', 'X-time': '1', 'X-token': 'tok' }, 'Q', 'B');
  assert.equal(a, b);
  assert.notEqual(a, signRequest('k', { 'X-appKey': 'app', 'X-requestId': 'rid', 'X-time': '2', 'X-token': 'tok' }, 'Q', 'B'));
});

/** A stand-in for Tuya: checks each signature and answers encrypted, as the service does. */
function fakeTuya(session, routes) {
  const seen = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const h = init.headers;
    const { hashKey, secret } = requestSecret(h['X-requestId'], session.refreshToken);
    const query = u.searchParams.get('encdata') ?? '';
    assert.equal(h['X-sign'], signRequest(hashKey, h, query, ''), 'signature');
    const params = query ? JSON.parse(decryptData(Buffer.concat([Buffer.from(query.slice(0, 16), 'base64'), Buffer.from(query.slice(16), 'base64')]).toString('base64'), secret)) : null;
    seen.push([u.pathname, params]);
    const result = routes(u.pathname, params);
    if (result === undefined) {
      return json({ success: false, code: 1106, msg: 'permission deny' });
    }
    const nonce = 'ZYXWTSRQPNMK';
    const enc = encryptData(JSON.stringify(result), secret, nonce);
    const wire = Buffer.concat([Buffer.from(nonce), Buffer.from(enc.slice(16), 'base64')]).toString('base64');
    return json({ success: true, t: Date.now(), result: wire });
  };
  return { fetchImpl, seen };
}

test('the devices of the account come with their keys, data points and rooms', async () => {
  const session = { endpoint: 'https://apigw.example', accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 };
  const { fetchImpl, seen } = fakeTuya(session, (path, params) => {
    if (path === '/v1.0/m/life/users/homes') { return [{ ownerId: 77, name: 'Home' }]; }
    if (path === '/v1.0/m/life/ha/home/devices') { assert.deepEqual(params, { homeId: '77' }); return [{ id: 'd1', name: 'Kitchen Boiler', local_key: '0123456789abcdef', category: 'cz', product_name: 'Plug', sub: false, online: true, status: [{ code: 'switch_1', value: true }] }]; }
    if (path === '/v1.1/m/life/d1/specifications') { return { functions: [{ code: 'switch_1', type: 'Boolean', values: '{}' }], status: [{ code: 'switch_1', type: 'Boolean', values: '{}' }] }; }
    if (path === '/v1.0/m/life/devices/d1/status') { return { productKey: 'pk', dpStatusRelationDTOS: [{ dpId: 1, statusCode: 'switch_1', supportLocal: true }] }; }
    if (path === '/v1.0/m/thing/ha/d1/room') { return { id: 5, name: 'Kitchen' }; }
    return undefined;
  });
  const progress = [];
  const list = await new TuyaCloud(session, { fetchImpl }).devices({ onProgress: (p) => progress.push(p.stage) });
  assert.equal(list.length, 1);
  assert.equal(list[0].localKey, '0123456789abcdef');
  assert.deepEqual(list[0].dpMap, { switch_1: { dp: 1, local: true } });
  assert.equal(list[0].room, 'Kitchen');
  assert.equal(list[0].home, 'Home');
  assert.deepEqual(list[0].status, { switch_1: true });
  assert.ok(progress.includes('homes') && progress.includes('details'));
  assert.equal(seen.length, 5);
});

test('a session about to end is renewed first and the new one handed to the caller', async () => {
  const session = { endpoint: 'https://apigw.example', accessToken: 'old', refreshToken: 'r-old', expiresAt: Date.now() - 1 };
  let kept = null;
  let live = session;
  const fetchImpl = async (url, init) => {
    const inner = fakeTuya(live, (path) => {
      if (path === '/v1.0/m/token/r-old') { return { accessToken: 'new', refreshToken: 'r-new', expireTime: 7200, uid: 'u' }; }
      if (path === '/v1.0/m/life/users/homes') { return []; }
      return undefined;
    });
    const res = await inner.fetchImpl(url, init);
    if (new URL(url).pathname.startsWith('/v1.0/m/token/')) { live = { ...session, refreshToken: 'r-new' }; }
    return res;
  };
  const cloud = new TuyaCloud(session, { fetchImpl, onSession: (s) => { kept = s; } });
  assert.deepEqual(await cloud.homes(), []);
  assert.equal(kept.accessToken, 'new');
  assert.equal(kept.refreshToken, 'r-new');
});

test('an account that is not linked is refused before anything is sent', () => {
  assert.throws(() => new TuyaCloud(null), /not linked/);
});
