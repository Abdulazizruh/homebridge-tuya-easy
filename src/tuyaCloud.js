/**
 * The account link: the same one Home Assistant uses, with no Tuya developer account.
 *
 * The owner types the "User Code" shown in the Tuya or Smart Life app, scans a code with that app
 * and confirms. Tuya then answers with a session, and the devices of the account can be read:
 * names, rooms, kinds, data points and the local key each device needs for control on the home
 * network. After that the cloud is not needed for control.
 *
 * A JavaScript port of the request signing and encryption of Tuya's own tuya-device-sharing-sdk
 * (see THIRD_PARTY_NOTICES.md). Nothing here is stored: the caller keeps the session in the
 * plugin's own folder.
 */
import crypto from 'node:crypto';
import { LINK_CLIENT_ID, LINK_HOST, LINK_QR_PREFIX, LINK_SCHEMA } from './settings.js';

const TIMEOUT_MS = 10_000;
const NONCE_CHARS = 'ABCDEFGHJKMNPQRSTWXYZabcdefhijkmnprstwxyz2345678';

export class TuyaCloudError extends Error {
  constructor(message, code = 'tuya_error') {
    super(message);
    this.code = code;
  }
}

async function fetchJson(fetchImpl, url, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      throw new TuyaCloudError(`Tuya answered HTTP ${res.status}.`, 'http_error');
    }
    return await res.json();
  } catch (err) {
    if (err instanceof TuyaCloudError) {
      throw err;
    }
    throw new TuyaCloudError(err.name === 'AbortError' ? 'Tuya did not answer in time.' : `Could not reach Tuya: ${err.message}`, 'network');
  } finally {
    clearTimeout(timer);
  }
}

/** Step 1: ask for a code to scan. Returns the token and the text the app expects in the code. */
export async function startLink(userCode, { fetchImpl = fetch } = {}) {
  const code = String(userCode ?? '').trim();
  if (!code) {
    throw new TuyaCloudError('The User Code is missing.', 'no_user_code');
  }
  const url = `https://${LINK_HOST}/v1.0/m/life/home-assistant/qrcode/tokens?clientid=${LINK_CLIENT_ID}&usercode=${encodeURIComponent(code)}&schema=${LINK_SCHEMA}`;
  const res = await fetchJson(fetchImpl, url, { method: 'POST' });
  const token = res?.result?.qrcode;
  if (!res?.success || !token) {
    throw new TuyaCloudError(res?.msg ? `Tuya refused the User Code: ${res.msg}` : 'Tuya refused the User Code.', 'bad_user_code');
  }
  return { token, qrText: `${LINK_QR_PREFIX}${token}` };
}

/** Step 2: has the owner scanned and confirmed? Returns the session when they have, else null. */
export async function pollLink(token, userCode, { fetchImpl = fetch } = {}) {
  const url = `https://${LINK_HOST}/v1.0/m/life/home-assistant/qrcode/tokens/${encodeURIComponent(token)}?clientid=${LINK_CLIENT_ID}&usercode=${encodeURIComponent(String(userCode).trim())}`;
  const res = await fetchJson(fetchImpl, url, { method: 'GET' });
  if (!res?.success) {
    return null;
  }
  const r = res.result ?? {};
  return {
    userCode: String(userCode).trim(),
    endpoint: r.endpoint,
    terminalId: r.terminal_id,
    username: r.username ?? null,
    uid: r.uid,
    accessToken: r.access_token,
    refreshToken: r.refresh_token,
    expiresAt: (res.t ?? Date.now()) + (r.expire_time ?? 0) * 1000,
    linkedAt: Date.now(),
  };
}

// --- request signing and encryption (as tuya_sharing/customerapi.py) -------------------------

export function requestSecret(requestId, refreshToken) {
  const hashKey = crypto.createHash('md5').update(requestId + refreshToken, 'utf8').digest('hex');
  const secret = crypto.createHmac('sha256', requestId).update(hashKey, 'utf8').digest('hex').slice(0, 16);
  return { hashKey, secret };
}

function randomNonce(length = 12) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += NONCE_CHARS[crypto.randomInt(NONCE_CHARS.length)];
  }
  return out;
}

export function encryptData(text, secret, nonce = randomNonce()) {
  const cipher = crypto.createCipheriv('aes-128-gcm', Buffer.from(secret, 'utf8'), Buffer.from(nonce, 'utf8'));
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return Buffer.from(nonce, 'utf8').toString('base64') + body.toString('base64');
}

export function decryptData(data, secret) {
  const raw = Buffer.from(data, 'base64');
  const nonce = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const decipher = crypto.createDecipheriv('aes-128-gcm', Buffer.from(secret, 'utf8'), nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString('utf8');
}

export function signRequest(hashKey, headers, queryData = '', bodyData = '') {
  const parts = ['X-appKey', 'X-requestId', 'X-sid', 'X-time', 'X-token']
    .filter((k) => headers[k] !== undefined && headers[k] !== '')
    .map((k) => `${k}=${headers[k]}`);
  return crypto.createHmac('sha256', hashKey).update(parts.join('||') + queryData + bodyData, 'utf8').digest('hex');
}

/**
 * One linked account. `onSession` is called when the tokens are renewed, so the caller can keep them.
 * `readSession` gives the tokens as kept now (null for another account): several parts of the
 * plugin use the same link (the cloud connection, the key check, the settings page), and each
 * renewal replaces the tokens for all of them. So before renewing, and once after the account
 * refuses a token, the kept tokens are taken when they are newer than the ones held here.
 */
export class TuyaCloud {
  constructor(session, { fetchImpl = fetch, onSession = null, readSession = null, now = () => Date.now(), retryMs = 1500 } = {}) {
    if (!session?.endpoint || !session?.refreshToken) {
      throw new TuyaCloudError('The account is not linked.', 'not_linked');
    }
    this.session = { ...session };
    this.fetchImpl = fetchImpl;
    this.onSession = onSession;
    this.readSession = readSession;
    this.retryMs = retryMs;
    this.now = now;
    this.renewing = null;
  }

  #fresh(session) {
    return (session.expiresAt ?? 0) - 60_000 > this.now();
  }

  /** Takes the kept tokens when another part of the plugin renewed them after these. */
  #adopt() {
    let kept = null;
    try {
      kept = this.readSession?.() ?? null;
    } catch { /* what is held here is used */ }
    if (!kept?.refreshToken || kept.refreshToken === this.session.refreshToken || kept.endpoint !== this.session.endpoint
      || (kept.expiresAt ?? 0) < (this.session.expiresAt ?? 0)) {
      return false;
    }
    this.session = { ...kept };
    return true;
  }

  /** `refused`: the account has just refused the token held here, though it looked valid. */
  async #renewIfNeeded(refused = false) {
    if (!refused && this.#fresh(this.session)) {
      return;
    }
    this.renewing ??= (async () => {
      try {
        if (this.#adopt() && (refused || this.#fresh(this.session))) {
          return;
        }
        const res = await this.#send('GET', `/v1.0/m/token/${this.session.refreshToken}`);
        const r = res.result ?? {};
        if (!r.accessToken || !r.refreshToken) {
          throw new TuyaCloudError('The account link has ended. Link the account again.', 'link_ended');
        }
        this.session = {
          ...this.session,
          uid: r.uid ?? this.session.uid,
          accessToken: r.accessToken,
          refreshToken: r.refreshToken,
          expiresAt: (res.t ?? this.now()) + (r.expireTime ?? 0) * 1000,
        };
        this.onSession?.(this.session);
      } finally {
        this.renewing = null;
      }
    })();
    await this.renewing;
  }

  async #send(method, path, params = null, body = null) {
    const requestId = crypto.randomUUID();
    const { hashKey, secret } = requestSecret(requestId, this.session.refreshToken);
    let queryData = '';
    let bodyData = '';
    let url = this.session.endpoint + path;
    if (params && Object.keys(params).length) {
      queryData = encryptData(JSON.stringify(params), secret);
      url += `?encdata=${encodeURIComponent(queryData)}`;
    }
    const init = { method, headers: {} };
    if (body && Object.keys(body).length) {
      bodyData = encryptData(JSON.stringify(body), secret);
      init.body = JSON.stringify({ encdata: bodyData });
      init.headers['Content-Type'] = 'application/json';
    }
    const headers = { 'X-appKey': LINK_CLIENT_ID, 'X-requestId': requestId, 'X-sid': '', 'X-time': String(this.now()) };
    if (this.session.accessToken) {
      headers['X-token'] = this.session.accessToken;
    }
    headers['X-sign'] = signRequest(hashKey, headers, queryData, bodyData);
    Object.assign(init.headers, headers);
    const res = await fetchJson(this.fetchImpl, url, init);
    if (!res?.success) {
      const ended = /token|sign|session/i.test(`${res?.code} ${res?.msg}`);
      throw new TuyaCloudError(res?.msg ? `Tuya: ${res.msg}` : 'Tuya refused the request.', ended ? 'link_ended' : `tuya_${res?.code ?? 'error'}`);
    }
    if (typeof res.result === 'string' && res.result) {
      const plain = decryptData(res.result, secret);
      try {
        res.result = JSON.parse(plain);
      } catch {
        res.result = plain;
      }
    }
    return res;
  }

  /** A request; when the account refuses the token, it is renewed (or taken as kept) and asked once more. */
  async #call(method, path, params, body) {
    await this.#renewIfNeeded();
    try {
      return await this.#send(method, path, params, body);
    } catch (err) {
      if (err?.code !== 'link_ended') {
        throw err;
      }
      await this.#renewIfNeeded(true);
      return this.#send(method, path, params, body);
    }
  }

  async get(path, params = null) {
    return this.#call('GET', path, params, null);
  }

  async post(path, params = null, body = null) {
    return this.#call('POST', path, params, body);
  }

  /** The state of the given devices as the cloud knows it: [{id, online, status: {code: value}}]. */
  async status(ids) {
    const out = [];
    for (let i = 0; i < ids.length; i += 20) {
      const res = await this.get('/v1.0/m/life/ha/devices/detail', { devIds: ids.slice(i, i + 20).join(',') });
      for (const item of res.result ?? []) {
        out.push({
          id: item.id,
          online: Boolean(item.online),
          status: Object.fromEntries((item.status ?? []).filter((s) => s && 'code' in s).map((s) => [s.code, s.value])),
        });
      }
    }
    return out;
  }

  /** Send function codes to one device through the cloud. */
  async commands(id, commands) {
    await this.post(`/v1.1/m/thing/${id}/commands`, null, { commands });
  }

  /** Where to listen for the devices' own reports (Tuya's message service), with credentials that last about two hours. */
  async messageConfig(linkId) {
    const r = (await this.post('/v1.0/m/life/ha/access/config', null, { linkId })).result ?? {};
    if (!r.url || !r.topic?.devId?.sub) {
      throw new TuyaCloudError('Tuya gave no address for its message service.', 'no_messages');
    }
    return { url: r.url, clientId: r.clientId, username: r.username, password: r.password, expireTime: Number(r.expireTime) || 7200, ownerTopic: r.topic.ownerId?.sub ?? '', deviceTopic: r.topic.devId.sub };
  }

  /** Homes of the account. */
  async homes() {
    const res = await this.get('/v1.0/m/life/users/homes');
    return (res.result ?? []).map((h) => ({ id: String(h.ownerId), name: h.name }));
  }

  /**
   * One read of a device's details, tried again a few times when it fails (a busy moment at Tuya),
   * so a passing failure is not saved as a device without functions. An ended link is not retried.
   */
  async #detail(path) {
    let last;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.get(path);
      } catch (err) {
        if (err?.code === 'link_ended') {
          throw err;
        }
        last = err;
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, this.retryMs * (attempt + 1)));
        }
      }
    }
    throw last;
  }

  /**
   * Every device of the account with what local control needs. A detail that still cannot be
   * read after a few tries is named in record.incomplete, so the details kept from before stay.
   * @param {{onProgress?: (p: {stage: string, done: number, total: number}) => void}} [options]
   */
  async devices({ onProgress = () => {} } = {}) {
    onProgress({ stage: 'homes', done: 0, total: 0 });
    const homes = await this.homes();
    const list = [];
    for (const home of homes) {
      const res = await this.get('/v1.0/m/life/ha/home/devices', { homeId: home.id });
      for (const item of res.result ?? []) {
        list.push({ home, item });
      }
    }
    const out = [];
    let done = 0;
    for (const { home, item } of list) {
      onProgress({ stage: 'details', done, total: list.length });
      const record = {
        id: item.id,
        name: item.name,
        localKey: item.local_key ?? null,
        category: item.category ?? null,
        productId: item.product_id ?? null,
        productName: item.product_name ?? null,
        uuid: item.uuid ?? null,
        sub: Boolean(item.sub),
        online: Boolean(item.online),
        home: home.name,
        room: null,
        status: Object.fromEntries((item.status ?? []).filter((s) => s && 'code' in s).map((s) => [s.code, s.value])),
        functions: {},
        statusRange: {},
        dpMap: {},
      };
      const incomplete = [];
      try {
        const spec = (await this.#detail(`/v1.1/m/life/${item.id}/specifications`)).result ?? {};
        for (const f of spec.functions ?? []) {
          record.functions[f.code] = { type: f.type, values: f.values, name: f.name ?? null, desc: f.desc ?? null };
        }
        for (const s of spec.status ?? []) {
          record.statusRange[s.code] = { type: s.type, values: s.values };
        }
      } catch (err) {
        if (err?.code === 'link_ended') {
          throw err;
        }
        incomplete.push('functions');
      }
      try {
        const rel = (await this.#detail(`/v1.0/m/life/devices/${item.id}/status`)).result ?? {};
        for (const dto of rel.dpStatusRelationDTOS ?? []) {
          if (dto?.statusCode && dto.dpId !== undefined && dto.dpId !== null) {
            record.dpMap[dto.statusCode] = { dp: Number(dto.dpId), local: dto.supportLocal !== false };
          }
        }
      } catch (err) {
        if (err?.code === 'link_ended') {
          throw err;
        }
        incomplete.push('dataPoints');
      }
      if (incomplete.length) {
        record.incomplete = incomplete;
      }
      try {
        const room = (await this.get(`/v1.0/m/thing/ha/${item.id}/room`)).result;
        record.room = room?.name ?? null;
      } catch { /* no room */ }
      out.push(record);
      done += 1;
    }
    onProgress({ stage: 'details', done, total: list.length });
    return out;
  }
}
