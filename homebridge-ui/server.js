import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { HomebridgePluginUiServer, RequestError } from '@homebridge/plugin-ui-utils';
import QRCode from 'qrcode-svg';
import { describeDevice, tempStep, overMatter } from '../src/capabilities/index.js';
import { rememberNames } from '../src/names.js';
import { scanNetwork } from '../src/scan.js';
import { OTHER_LOCAL_PLATFORMS, PLATFORM_NAME } from '../src/settings.js';
import { settingShown, settingsOf, settingValue } from '../src/deviceSettings.js';
import { buildReport } from '../src/diagnostics.js';
import { manualFields } from '../src/capabilities/templates.js';
import { bridgeRunning, ensureDir, pluginPaths, readJson, readRecords, wipePluginData, writeJson } from '../src/storage.js';
import { addButton, learnSignal, playSignal, removeButton, taughtButtons } from '../src/irRemote.js';
import { TuyaCloud, pollLink, startLink } from '../src/tuyaCloud.js';

const PLUGIN_VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/**
 * What another local Tuya plugin holds in the Homebridge settings (name, ID, key, address).
 * Read only, and only when the owner presses the button for it; nothing is ever written there.
 */
export function otherPluginEntries(configPath) {
  let config;
  try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    return [];
  }
  const out = [];
  for (const platform of config.platforms ?? []) {
    if (!platform || platform.platform === PLATFORM_NAME || !OTHER_LOCAL_PLATFORMS.includes(platform.platform)) {
      continue;
    }
    for (const d of platform.devices ?? []) {
      if (d?.id && d?.key) {
        out.push({ id: String(d.id), key: String(d.key), name: d.name ?? null, host: d.ip ?? null, version: d.version ? String(d.version) : null, type: d.type ?? null, raw: d });
      }
    }
  }
  return out;
}

/** What the other plugin called the device → what it is here; null when only the account can say. */
function manualFromOther(entry) {
  const type = String(entry.type ?? '').toLowerCase();
  if (type === 'outlet' || type === 'switch') {
    return { type: 'outlet', dpPower: Number(entry.raw?.dpPower) || 1 };
  }
  if (type === 'multioutlet') {
    return { type: 'outlet', count: Number(entry.raw?.outletCount) || (entry.raw?.outlets?.length ?? 2) };
  }
  if (type === 'simpledimmer') {
    return { type: 'dimmer', dpPower: Number(entry.raw?.dpPower) || 1, dpBrightness: Number(entry.raw?.dpBrightness) || 2, min: 10, max: Number(entry.raw?.scaleBrightness) || 1000 };
  }
  return null;
}

/**
 * The code to scan, as a drawing that scales with its box: without a view box it was cut off at the
 * right and the bottom when shown smaller than it was drawn, and the app could not read it (0.1.0-beta.1).
 */
export function linkCodeSvg(text) {
  return new QRCode({ content: text, padding: 4, width: 256, height: 256, ecl: 'M', join: true, container: 'svg-viewbox', xmlDeclaration: false }).svg();
}

class UiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.paths = pluginPaths(this.homebridgeStoragePath);
    this.progress = null;
    this.onRequest('/status', () => this.status());
    this.onRequest('/link-start', (payload) => this.linkStart(payload));
    this.onRequest('/link-poll', (payload) => this.linkPoll(payload));
    this.onRequest('/unlink', () => { fs.rmSync(this.paths.account, { force: true }); return { ok: true }; });
    this.onRequest('/bring', () => this.bring());
    this.onRequest('/progress', () => this.progress);
    this.onRequest('/scan', (payload) => this.scan(payload));
    this.onRequest('/other-plugins', () => otherPluginEntries(this.homebridgeConfigPath).map((e) => ({ id: e.id, name: e.name, type: e.type, usable: Boolean(manualFromOther(e)) })));
    this.onRequest('/other-import', () => this.otherImport());
    this.onRequest('/manual-add', (payload) => this.manualAdd(payload));
    this.onRequest('/remember-names', (payload) => ({ ok: Boolean(rememberNames(this.paths.names, payload?.devices ?? [])) }));
    this.onRequest('/wipe', (payload) => this.wipe(payload));
    this.onRequest('/diagnose', () => this.diagnose());
    // The bridge watches this file and asks Apple Home to read the devices again.
    this.onRequest('/home-refresh', () => {
      if (!bridgeRunning(this.paths)) {
        return { ok: false, running: false };
      }
      ensureDir(this.paths.root);
      // Devices drawn by another of their parts are put right by the same press (the page lists them first).
      const drawn = readJson(this.paths.running)?.drawn ?? [];
      if (drawn.length) {
        writeJson(this.paths.mainFirst, { at: Date.now() });
      }
      writeJson(this.paths.homeRefresh, { at: Date.now() });
      return { ok: true, running: true, drawn: drawn.length };
    });
    this.onRequest('/device-settings', (payload) => this.deviceSettings(payload));
    this.onRequest('/device-setting', (payload) => this.deviceSetting(payload));
    this.onRequest('/ir-learn', (payload) => this.irLearn(payload));
    this.onRequest('/ir-test', (payload) => this.irTest(payload));
    this.onRequest('/ir-delete', (payload) => this.irDelete(payload));
    this.ready();
  }

  fail(err) {
    throw new RequestError(err.message, { code: err.code ?? 'error' });
  }

  #records() {
    return readJson(this.paths.devices) ?? { devices: {}, savedAt: null };
  }

  /** What the page may see of a device: never its key. */
  #summary(record, addresses, names) {
    const described = describeDevice(record);
    const seen = addresses[record.id] ?? null;
    return {
      id: record.id,
      name: record.name,
      remembered: names[record.id]?.name ?? null,
      room: record.room ?? null,
      home: record.home ?? null,
      model: record.productName ?? null,
      kind: described.kind,
      parts: described.parts.map((p) => ({ key: p.key, type: p.type, label: p.label, dim: Boolean(p.bright), optIn: Boolean(p.optIn), matter: overMatter(p), kinds: p.kinds ?? null })),
      supported: described.supported,
      trial: described.trial,
      cloudOnly: described.cloudOnly,
      reason: described.reason,
      guessed: described.guessed,
      // How finely its set temperature moves, and whether there is anything to choose.
      temp: (() => {
        const target = described.parts.find((p) => p.type === 'climate')?.target;
        if (!target) {
          return null;
        }
        const { own, fahrenheit, choice } = tempStep(target, null);
        return { own, fahrenheit, choice };
      })(),
      // An infrared remote: the buttons it was taught, by name (never the signals themselves).
      ir: described.kind === 'remote' ? (record.irButtons ?? []).map((b) => ({ id: b.id, name: b.name })) : null,
      settings: record.source === 'account' || !record.source ? settingsOf(record).map((s) => s.code) : [],
      source: record.source ?? 'account',
      ip: seen?.ip ?? null,
      version: seen?.version ?? null,
      seenAt: seen?.at ?? null,
    };
  }

  status() {
    const account = readJson(this.paths.account);
    const addresses = readJson(this.paths.addresses) ?? {};
    const names = readJson(this.paths.names) ?? {};
    const saved = this.#records();
    const running = readJson(this.paths.running);
    return {
      version: PLUGIN_VERSION,
      account: account ? { linked: true, username: account.username ?? null, userCode: account.userCode ?? null, linkedAt: account.linkedAt ?? null } : { linked: false },
      devices: Object.values(readRecords(this.paths)).map((r) => this.#summary(r, addresses, names)),
      broughtAt: saved.savedAt ?? null,
      bridgeRunning: bridgeRunning(this.paths),
      live: running?.live === true,
      // Whether Matter is switched on for this plugin's bridge in Homebridge (said by the bridge).
      matter: running?.matter === true,
      // Devices the Home app draws by another part than their main one, as the bridge found them.
      drawn: bridgeRunning(this.paths) && Array.isArray(running?.drawn) ? running.drawn : [],
      online: Array.isArray(running?.online) ? running.online : [],
      cloud: Array.isArray(running?.cloud) ? running.cloud : [],
      problems: running?.problems && typeof running.problems === 'object' ? running.problems : {},
    };
  }

  async linkStart({ userCode } = {}) {
    try {
      const { token, qrText } = await startLink(userCode);
      const svg = linkCodeSvg(qrText);
      return { token, svg };
    } catch (err) {
      return this.fail(err);
    }
  }

  async linkPoll({ token, userCode } = {}) {
    try {
      const session = await pollLink(token, userCode);
      if (!session) {
        return { linked: false };
      }
      ensureDir(this.paths.credentials);
      writeJson(this.paths.account, session);
      return { linked: true, username: session.username };
    } catch (err) {
      return this.fail(err);
    }
  }

  /** Bring the devices of the linked account, then listen for them on the home network. */
  async bring() {
    const account = readJson(this.paths.account);
    if (!account) {
      return this.fail(Object.assign(new Error('Link your account first.'), { code: 'not_linked' }));
    }
    try {
      this.progress = { stage: 'connect', done: 0, total: 0, startedAt: Date.now() };
      const mark = `${account.uid ?? ''}:${account.linkedAt ?? ''}`;
      const cloud = new TuyaCloud(account, {
        onSession: (session) => writeJson(this.paths.account, session),
        // Renewed by the running bridge meanwhile: taken from there, not renewed again.
        readSession: () => {
          const now = readJson(this.paths.account);
          return now && `${now.uid ?? ''}:${now.linkedAt ?? ''}` === mark ? now : null;
        },
      });
      const list = await cloud.devices({
        onProgress: (p) => { this.progress = { ...this.progress, stage: p.stage === 'homes' ? 'connect' : 'bring', done: p.done, total: p.total }; },
      });
      // Joined with what was kept: a device added by hand or from another plugin is not lost.
      const saved = this.#records();
      const devices = { ...(saved.devices ?? {}) };
      for (const record of list) {
        devices[record.id] = { ...record, source: 'account', broughtAt: Date.now() };
      }
      writeJson(this.paths.devices, { devices, savedAt: Date.now() });
      this.progress = { ...this.progress, stage: 'scan', done: 0, total: 0 };
      await this.scan({});
      this.progress = { ...this.progress, stage: 'match' };
      const out = this.status();
      this.progress = null;
      return out;
    } catch (err) {
      this.progress = null;
      if (err.code === 'link_ended') {
        fs.rmSync(this.paths.account, { force: true });
      }
      return this.fail(err);
    }
  }

  /** Listen for the devices on the home network and keep where each one is. */
  async scan({ seconds } = {}) {
    const found = await scanNetwork({ seconds: Math.max(3, Math.min(20, Number(seconds) || 8)) });
    const addresses = readJson(this.paths.addresses) ?? {};
    for (const f of found) {
      addresses[f.id] = { ip: f.ip, version: f.version, at: f.at };
    }
    ensureDir(this.paths.root);
    writeJson(this.paths.addresses, addresses);
    return { found: found.length, status: this.status() };
  }

  /** Only on the owner's press: join what another local Tuya plugin holds with what is kept here. */
  otherImport() {
    const entries = otherPluginEntries(this.homebridgeConfigPath);
    const saved = this.#records();
    const devices = { ...(saved.devices ?? {}) };
    const addresses = readJson(this.paths.addresses) ?? {};
    let added = 0;
    let skipped = 0;
    for (const e of entries) {
      if (devices[e.id]?.source === 'account') {
        continue; // the account already says more
      }
      const manual = manualFromOther(e);
      if (!manual) {
        skipped += 1;
        continue;
      }
      devices[e.id] = { id: e.id, name: e.name ?? e.id, localKey: e.key, category: null, productName: e.type, sub: false, manual, source: 'other-plugin', broughtAt: Date.now() };
      if (e.host && !addresses[e.id]) {
        addresses[e.id] = { ip: e.host, version: e.version ?? null, at: 0 };
      }
      added += 1;
    }
    ensureDir(this.paths.credentials);
    writeJson(this.paths.devices, { devices, savedAt: saved.savedAt ?? Date.now() });
    writeJson(this.paths.addresses, addresses);
    return { added, skipped, status: this.status() };
  }

  manualAdd({ id, key, name, type } = {}) {
    const deviceId = String(id ?? '').trim();
    const localKey = String(key ?? '').trim();
    if (!deviceId || localKey.length !== 16) {
      return this.fail(Object.assign(new Error('A device ID and a 16-character local key are needed.'), { code: 'bad_manual' }));
    }
    const fields = manualFields(type ?? 'outlet');
    if (!fields) {
      return this.fail(Object.assign(new Error('This kind of device cannot be added by hand; bring it from the account instead.'), { code: 'bad_manual' }));
    }
    const saved = this.#records();
    const devices = { ...(saved.devices ?? {}) };
    devices[deviceId] = {
      id: deviceId,
      name: String(name ?? '').trim() || deviceId,
      localKey,
      productName: null,
      sub: false,
      ...fields,
      source: 'manual',
      broughtAt: Date.now(),
    };
    ensureDir(this.paths.credentials);
    writeJson(this.paths.devices, { devices, savedAt: saved.savedAt ?? Date.now() });
    return this.status();
  }

  /** The report for support (see diagnostics.js): nothing in it opens or identifies a home. */
  diagnose() {
    let block = null;
    try {
      const all = JSON.parse(fs.readFileSync(this.homebridgeConfigPath, 'utf8')).platforms;
      block = (Array.isArray(all) ? all : []).find((p) => p?.platform === 'TuyaEasy') ?? null;
    } catch { /* the report says what it can */ }
    const report = buildReport({
      version: PLUGIN_VERSION,
      node: process.version,
      mode: block?.mode ?? null,
      linked: Boolean(readJson(this.paths.account)),
      records: Object.values(this.#records().devices ?? {}),
      entries: Array.isArray(block?.devices) ? block.devices : [],
      addresses: readJson(this.paths.addresses) ?? {},
      running: readJson(this.paths.running),
      bridgeRunning: bridgeRunning(this.paths),
    });
    return { text: JSON.stringify(report, null, 2) };
  }

  #cloud() {
    const account = readJson(this.paths.account);
    if (!account) {
      throw Object.assign(new Error('Link your account first.'), { code: 'not_linked' });
    }
    const mark = `${account.uid ?? ''}:${account.linkedAt ?? ''}`;
    const kept = () => {
      const now = readJson(this.paths.account);
      return now && `${now.uid ?? ''}:${now.linkedAt ?? ''}` === mark ? now : null;
    };
    return new TuyaCloud(account, {
      onSession: (session) => {
        if (kept()) {
          writeJson(this.paths.account, session);
        }
      },
      // Renewed by the running bridge meanwhile: taken from there, not renewed again.
      readSession: kept,
    });
  }

  /** This plugin's own block of the Homebridge settings, as saved (null when it cannot be read). */
  #block() {
    try {
      const all = JSON.parse(fs.readFileSync(this.homebridgeConfigPath, 'utf8')).platforms;
      return (Array.isArray(all) ? all : []).find((p) => p?.platform === PLATFORM_NAME) ?? null;
    } catch {
      return null;
    }
  }

  /** Where an infrared remote is reached now: where the bridge last found it, else as typed in its options. */
  #irHub(id) {
    const record = this.#records().devices?.[id];
    if (!record || describeDevice(record).kind !== 'remote') {
      throw Object.assign(new Error('This device is not an infrared remote.'), { code: 'not_remote' });
    }
    const seen = (readJson(this.paths.addresses) ?? {})[id] ?? {};
    const entry = (this.#block()?.devices ?? []).find((d) => d?.id === id) ?? {};
    return { record, address: { ip: entry.host || seen.ip || null, version: entry.version || seen.version || null } };
  }

  /** Teach the remote one button: it listens, the owner presses the original remote, the signal is kept. */
  async irLearn({ id, name } = {}) {
    try {
      const label = String(name ?? '').trim();
      if (!label) {
        throw Object.assign(new Error('Give the button a name first.'), { code: 'no_name' });
      }
      const code = await learnSignal(this.#irHub(id));
      ensureDir(this.paths.root);
      const button = addButton(this.paths, id, label, code);
      return { ok: true, button: { id: button.id, name: button.name } };
    } catch (err) {
      return this.fail(err);
    }
  }

  async irTest({ id, button } = {}) {
    try {
      const found = taughtButtons(this.paths, id).find((b) => b.id === button);
      if (!found) {
        throw Object.assign(new Error('That button is no longer kept.'), { code: 'gone' });
      }
      await playSignal(this.#irHub(id), found.code);
      return { ok: true };
    } catch (err) {
      return this.fail(err);
    }
  }

  irDelete({ id, button } = {}) {
    return { ok: removeButton(this.paths, id, button) };
  }

  /** A device's own settings and what each is set to now, asked from the account's cloud. */
  async deviceSettings({ id } = {}) {
    try {
      const record = this.#records().devices?.[id];
      const settings = settingsOf(record);
      if (!settings.length) {
        return { settings: [] };
      }
      const [now] = await this.#cloud().status([id]);
      return { online: now?.online !== false, settings: settings.map((s) => ({ ...s, value: settingShown(s, now?.status?.[s.code]) })) };
    } catch (err) {
      return this.fail(err);
    }
  }

  async deviceSetting({ id, code, value } = {}) {
    try {
      const record = this.#records().devices?.[id];
      const cloud = this.#cloud();
      // The auto-off time is changed in place: what the device holds now is read first.
      const now = code === 'switch_inching' ? (await cloud.status([id]))[0]?.status?.[code] ?? null : null;
      const send = settingValue(record, code, value, now);
      if (send === undefined) {
        throw Object.assign(new Error(code === 'switch_inching' && now === null
          ? 'The auto-off setting could not be read from the device. Set it once in the Tuya app, then try again.'
          : 'This device does not have that setting, or the value is outside what it accepts.'), { code: 'bad_setting' });
      }
      await cloud.commands(id, [{ code, value: send }]);
      return { ok: true, code };
    } catch (err) {
      return this.fail(err);
    }
  }

  wipe({ confirm } = {}) {
    if (confirm !== 'DELETE') {
      return this.fail(Object.assign(new Error('Type DELETE to confirm.'), { code: 'confirm' }));
    }
    return { removed: wipePluginData(this.homebridgeStoragePath) };
  }
}

// Started by Homebridge; not when the file is imported by a test.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  (() => new UiServer())();
}

export { UiServer, manualFromOther };
