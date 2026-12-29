import fs from 'node:fs';

import { describeDevice, partName, withLabels } from './capabilities/index.js';
import { DeviceChannel } from './channel.js';
import { CloudHub } from './cloudHub.js';
import { DeviceLink } from './deviceLink.js';
import { DeviceAccessory, chosenParts } from './homekit/deviceAccessory.js';
import { attachHost } from './hostControl.js';
import { MatterSide } from './matter/side.js';
import { rememberNames } from './names.js';
import { shortId } from './redact.js';
import { LanScanner } from './scan.js';
import { PLATFORM_NAME, PLUGIN_NAME, UUID_NAMESPACE } from './settings.js';
import { HEARTBEAT_MS, ensureDir, pluginPaths, readJson, readRecords, writeJson } from './storage.js';
import { TuyaCloud } from './tuyaCloud.js';
import { ViaNote } from './viaNote.js';

const START_GAP_MS = 300;
const TIMER_ASK_MS = 20_000;
/** A device found on the network that keeps refusing: its key is looked up again this often at most. */
const KEY_CHECK_AFTER = 3;
const KEY_CHECK_EVERY_MS = 6 * 60 * 60_000;
const KEY_CHECK_GAP_MS = 10 * 60_000;
/** When the account could not be asked (no internet): asked again sooner, a little later each time. */
const KEY_CHECK_FAILED_MS = [2 * 60_000, 10 * 60_000, 30 * 60_000, 60 * 60_000];
const MODES = ['local', 'hybrid', 'cloud'];
/** After a part is removed, Apple Home is asked to read the devices again this long after. */
const HOME_ASK_AFTER_MS = 15_000;
/** The mark that makes Apple Home read again is taken back off this long after it is put. */
const HOME_MARK_MS = 5_000;
/** A request to read again within this long of the last one is left out. */
const HOME_GAP_MS = 30_000;

/**
 * Homebridge dynamic platform. Glue only: it reads the settings and what was brought from the
 * account, listens for the devices on the home network, connects to the cloud when the owner
 * chose it as a fallback, and pairs each configured device with an accessory.
 */
export class TuyaEasyPlatform {
  /**
   * @param {import('homebridge').Logging} log
   * @param {import('homebridge').PlatformConfig} config
   * @param {import('homebridge').API} api
   * @param {{createScanner?: Function, createDevice?: Function, createHub?: Function, createCloud?: Function, graceMs?: number, configPath?: string, watch?: boolean, needAccount?: boolean, holdMs?: number}} [overrides] test seam
   */
  constructor(log, config, api, overrides = {}) {
    this.log = log;
    this.config = config ?? {};
    this.api = api;
    this.overrides = overrides;
    this.cached = new Map(); // uuid -> PlatformAccessory restored by Homebridge
    this.devices = new Map(); // deviceId -> {link, handler, accessory, entry}
    this.timers = new Set();
    this.paths = pluginPaths(api.user.storagePath());
    this.scanner = null;
    this.hub = null;
    this.stopping = false;
    this.said = new Set();
    this.keyChecked = new Map(); // deviceId -> the time before which its key is not looked up again
    this.keyFailures = new Map(); // deviceId -> lookups in a row that the account did not answer
    this.keyCheckedAt = 0;
    this.keyChecking = false;
    this.mode = 'local';
    this.addresses = {};
    this.watched = [];
    this.trimmed = 0; // parts taken out of kept accessories before the bridge was shown
    // Devices shown over Matter only: built like the others, but not handed to HomeKit.
    this.detached = new Map();
    // The Matter side exists only where Matter is switched on for this bridge in Homebridge.
    this.matterSide = null;
    try {
      if (api.matter && (typeof api.isMatterEnabled !== 'function' || api.isMatterEnabled())) {
        this.matterSide = new MatterSide({ api, log, plugin: PLUGIN_NAME, platform: PLATFORM_NAME, energyEveryMs: overrides.matterEnergyMs, retryMs: overrides.matterRetryMs });
      }
    } catch (err) {
      this.log.warn(`Matter could not be prepared: ${err.message} HomeKit is not affected.`);
    }
    this.homeTimer = null;
    this.homeAskedAt = 0;

    api.on('didFinishLaunching', () => {
      this.start().catch((err) => this.log.error(`Startup failed: ${err.message}`));
    });
    api.on('shutdown', () => {
      this.stop();
    });
  }

  /** Called by Homebridge for every Matter accessory it kept from the last run. */
  configureMatterAccessory(accessory) {
    this.matterSide?.configure(accessory);
  }

  /**
   * How a device is shown: 'homekit' (as always), 'both', or 'matter' alone. The device's own
   * choice comes first, then the one for all devices. Without Matter on this bridge it is HomeKit.
   */
  #via(entry) {
    if (!this.matterSide) {
      return 'homekit';
    }
    const pick = (v) => (v === 'both' || v === 'matter' || v === 'homekit' ? v : null);
    return pick(entry.via) ?? pick(this.config.via) ?? 'homekit';
  }

  /** Called by Homebridge for every accessory it kept from the last run. */
  configureAccessory(accessory) {
    this.cached.set(accessory.UUID, accessory);
    // Homebridge shows the kept accessories to Apple Home before this plugin has built its
    // devices. A part the owner switched off must be gone before that: shown and then taken
    // away a moment later, Apple Home can miss the second change and keep it as "No Response".
    try {
      this.trimmed += this.#trim(accessory);
    } catch { /* left as kept; the device's own build removes it a moment later */ }
  }

  /**
   * What each kept accessory should hold, from the settings and what is on the disk (no network):
   * accessory UUID -> the part keys that live there. Only devices that are known for certain.
   */
  #early() {
    if (this.earlyMap) {
      return this.earlyMap;
    }
    const map = new Map();
    const entries = (Array.isArray(this.config.devices) ? this.config.devices : []).filter((d) => d && d.id && d.enabled !== false);
    const records = readRecords(this.paths);
    for (const entry of entries) {
      const record = records[entry.id];
      if (!record) {
        continue;
      }
      const described = describeDevice(record);
      const known = new Set(described.parts.map((p) => p.key));
      const own = new Set(described.parts.filter((p) => (p.type === 'timer' || p.type === 'autooff') && entry.features?.[p.key] === 'own').map((p) => p.key));
      const here = new Set(chosenParts(described, entry).map((p) => p.key).filter((key) => !own.has(key)));
      map.set(this.api.hap.uuid.generate(UUID_NAMESPACE + entry.id), { known, here });
      for (const part of described.parts) {
        if (part.type === 'timer' || part.type === 'autooff') {
          map.set(this.api.hap.uuid.generate(`${UUID_NAMESPACE}${entry.id}:${part.key}`), { known: new Set([part.key]), here: new Set(own.has(part.key) ? [part.key] : []) });
        }
      }
    }
    this.earlyMap = map;
    return map;
  }

  /**
   * Takes out of a kept accessory the parts the owner plainly switched off. A part that is not
   * known for certain is left: removing a service and adding it back changes its identity and
   * breaks the automations tied to it. The accessory itself and its UUID are never touched here.
   * @returns {number} how many parts were removed
   */
  #trim(accessory) {
    const { Service, Characteristic } = this.api.hap;
    // A mark of this plugin's own, left by a refresh that a shutdown cut short. A hardware
    // revision that was there from the start is someone else's and is not touched.
    const info = accessory.getService(Service.AccessoryInformation);
    if (accessory.context?.homeMark) {
      delete accessory.context.homeMark;
      if (info?.testCharacteristic(Characteristic.HardwareRevision)) {
        info.removeCharacteristic(info.getCharacteristic(Characteristic.HardwareRevision));
      }
    }
    const plan = this.#early().get(accessory.UUID);
    if (!plan) {
      return 0;
    }
    let removed = 0;
    for (const service of [...accessory.services]) {
      if (service.subtype && plan.known.has(service.subtype) && !plan.here.has(service.subtype)) {
        accessory.removeService(service);
        removed += 1;
      }
    }
    return removed;
  }

  /** Apple Home is asked to read the devices again a little later; several reasons make one request. */
  #homeLater(reason) {
    if (this.stopping) {
      return;
    }
    clearTimeout(this.homeTimer);
    this.timers.delete(this.homeTimer);
    this.homeTimer = setTimeout(() => {
      this.timers.delete(this.homeTimer);
      // Asked a moment ago (the button): this one waits its turn, so the removal is still told.
      if (!this.refreshHome(reason)) {
        this.#homeLater(reason);
      }
    }, Math.max(this.overrides.homeAskMs ?? HOME_ASK_AFTER_MS, this.homeAskedAt + (this.overrides.homeGapMs ?? HOME_GAP_MS) - Date.now() + 50));
    this.homeTimer.unref?.();
    this.timers.add(this.homeTimer);
  }

  /**
   * Makes Apple Home read every device again, without a restart and with nothing shown: an
   * optional characteristic (the hardware revision) is added to each accessory's information and
   * taken off five seconds later. Both are real changes to the accessory, so the bridge raises
   * its configuration number twice and Apple Home fetches the list twice, ending on the right one.
   * The device, its UUID, its services, their values and its room in Apple Home do not change.
   * A request within thirty seconds of the last one is left out, so the changes do not pile up.
   * @param {string} why for the log
   * @returns {boolean} whether it was done
   */
  refreshHome(why) {
    const now = Date.now();
    if (this.stopping || now - this.homeAskedAt < (this.overrides.homeGapMs ?? HOME_GAP_MS)) {
      return false;
    }
    this.homeAskedAt = now;
    const { Service, Characteristic } = this.api.hap;
    const marked = [];
    for (const accessory of [...this.devices.values()].flatMap((d) => [d.accessory, ...(d.satellites ?? [])])) {
      const info = accessory.getService(Service.AccessoryInformation);
      // One that has a hardware revision from the start is not touched.
      if (info && !info.testCharacteristic(Characteristic.HardwareRevision)) {
        info.setCharacteristic(Characteristic.HardwareRevision, '1.0');
        accessory.context.homeMark = true;
        marked.push([accessory, info]);
      }
    }
    this.log.info(`Asking the Home app to read every accessory again (${why}).`);
    const back = setTimeout(() => {
      this.timers.delete(back);
      for (const [accessory, info] of marked) {
        delete accessory.context.homeMark;
        if (info.testCharacteristic(Characteristic.HardwareRevision)) {
          info.removeCharacteristic(info.getCharacteristic(Characteristic.HardwareRevision));
        }
      }
    }, this.overrides.homeMarkMs ?? HOME_MARK_MS);
    back.unref?.();
    this.timers.add(back);
    return true;
  }

  async start() {
    ensureDir(this.paths.root);
    this.host = attachHost(this); // desktop apps only (see hostControl.js); null in Homebridge
    this.#begin(this.#plan());
    if (this.trimmed) {
      this.#homeLater('a part switched off in the settings was removed at start');
    }
    this.#beat();
    const beat = setInterval(() => this.#beat(), HEARTBEAT_MS);
    beat.unref?.();
    this.timers.add(beat);
    this.#watch();
  }

  /** What the settings ask for now: how the devices are reached, and what each configured device is. */
  #plan() {
    const entries = (Array.isArray(this.config.devices) ? this.config.devices : []).filter((d) => d && d.id && d.enabled !== false);
    const records = readRecords(this.paths);
    try { rememberNames(this.paths.names, entries); } catch { /* names are best effort */ }

    if (!this.config.mode) {
      this.log.warn('Setup is not finished: open the plugin settings and choose how the devices are reached.');
    }
    let mode = MODES.includes(this.config.mode) ? this.config.mode : 'local';
    let account = null;
    if (mode !== 'local') {
      account = readJson(this.paths.account);
      if (!account && (!this.overrides.createHub || this.overrides.needAccount)) {
        this.log.warn('The cloud was chosen as a fallback but the account is not linked: open the plugin settings and link it. Control is local until then.');
        mode = 'local';
      }
    }

    const plans = new Map();
    for (const entry of entries) {
      const record = records[entry.id];
      const name = entry.name || record?.name || shortId(entry.id);
      if (!record) {
        this.#say(`[${name}] is not known yet: open the plugin settings and bring your devices from the account.`);
        continue;
      }
      const described = describeDevice(record);
      if (described.reason === 'incomplete') {
        this.#say(`[${name}] was brought without all its details (Tuya did not answer in time): open the plugin settings and bring your devices again. If it was in Apple Home, it stays there meanwhile.`);
        continue;
      }
      if (!described.parts.length) {
        this.#say(described.kind === 'remote'
          ? `[${name}] has not been taught a button yet: open its options in the plugin settings and teach it one.`
          : `[${name}] is of a kind this version does not show in Apple Home yet.`);
        continue;
      }
      const reachable = Boolean(record.localKey) && !record.sub && Object.values(described.dps).some((dp) => Number.isFinite(dp));
      if (mode === 'local' && (!reachable || described.cloudOnly)) {
        this.#say(!record.localKey
          ? `[${name}] has no local key yet: open the plugin settings and bring your devices from the account.`
          : `[${name}] cannot be reached on the home network alone (it works through a hub or the cloud): choose "Local first, cloud as a fallback" in the settings to use it. If it was in Apple Home, it stays there meanwhile.`);
        continue;
      }
      // What the device was when it was brought, without the values it had at that moment.
      const { status, ...lasting } = record;
      plans.set(entry.id, { entry, record, name, described, reachable, mark: JSON.stringify([entry, lasting, this.#via(entry)]) });
    }
    return { mode, account, plans, accountMark: mode === 'local' ? null : this.#accountMark(account) };
  }

  /** The tokens kept for this link of the account now; null once it was unlinked or linked again. */
  #keptSession(mark) {
    const kept = readJson(this.paths.account);
    return kept && this.#accountMark(kept) === mark ? kept : null;
  }

  /** Which link of which account: the same through every renewal of its tokens. */
  #accountMark(account) {
    return account ? `${account.uid ?? ''}:${account.linkedAt ?? ''}` : null;
  }

  /** A warning about a device is said once, not at every change of the settings. */
  #say(text) {
    if (!this.said.has(text)) {
      this.said.add(text);
      this.log.warn(text);
    }
  }

  /** Opens everything a plan asks for: the cloud when chosen, the listener, then each device. */
  #begin({ mode, account, plans, accountMark }) {
    this.mode = mode;
    this.accountMark = accountMark;
    this.addresses = readJson(this.paths.addresses) ?? {};
    // The cloud, only when the owner chose it: as a fallback, or alone.
    if (mode !== 'local') {
      const wanted = [...plans.values()].map((p) => ({ id: p.entry.id, local: Object.keys(p.record.dpMap ?? {}).length > 0 && Object.values(p.record.dpMap).every((d) => d.local !== false) }));
      this.hubMark = [...plans.keys()].sort().join();
      this.hub = this.overrides.createHub?.(wanted) ?? new CloudHub({
        cloud: new TuyaCloud(account, {
          // Renewed tokens are kept only while this is still the linked account: an account that
          // was unlinked, or linked again, is not written back by a session that is ending.
          onSession: (session) => {
            try {
              if (this.#accountMark(readJson(this.paths.account)) === accountMark) {
                writeJson(this.paths.account, session);
              }
            } catch { /* kept in memory */ }
          },
          // Renewed by the key check or the settings page: taken from there, not renewed again.
          readSession: () => this.#keptSession(accountMark),
        }),
        devices: wanted,
        log: this.log,
      });
      this.hub.start().catch((err) => this.log.warn(`The cloud could not be reached (${err.message}); it is tried again by itself. Devices on the home network are not affected.`));
    }
    if (mode !== 'cloud') {
      this.scanner = this.overrides.createScanner?.() ?? new LanScanner({ log: this.log });
      this.scanner.start();
    }
    let gap = 0;
    for (const plan of plans.values()) {
      // Opened one after another, so a small computer is not asked for everything at once.
      this.#open(plan, gap);
      gap += START_GAP_MS;
    }
    this.#prune();
    this.#sweepMatter();
    const how = mode === 'local' ? 'on the home network; control is local' : mode === 'hybrid' ? 'on the home network first, the cloud as a fallback' : 'through the cloud';
    this.log.info(`${this.devices.size} device${this.devices.size === 1 ? '' : 's'} ${how}.`);
  }

  /** One device: its accessory, its link, and the two paired. */
  #open({ entry, record, name, described, reachable, mark }, gap = 0) {
    const mode = this.mode;
    const uuid = this.api.hap.uuid.generate(UUID_NAMESPACE + entry.id);
    const via = this.#via(entry);
    let accessory = this.cached.get(uuid) ?? this.detached.get(uuid);
    this.#reachable(accessory);
    // "fresh" is: HomeKit does not have it yet.
    let fresh = !this.cached.has(uuid);
    if (!accessory) {
      accessory = new this.api.platformAccessory(name, uuid, this.#category(described.kind));
    }
    if (via === 'matter') {
      // Shown over Matter alone: taken from HomeKit if it was there, and kept aside.
      if (!fresh) {
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.cached.delete(uuid);
        this.#homeLater('a device was moved to Matter in the settings');
      }
      this.detached.set(uuid, accessory);
      fresh = false;
    } else {
      this.detached.delete(uuid);
      this.cached.set(uuid, accessory);
    }
    const last = this.addresses[entry.id] ?? {};
    const local = mode !== 'cloud' && reachable ? new DeviceLink({
      id: entry.id,
      key: record.localKey,
      host: entry.host || last.ip || null,
      version: entry.version || last.version || null,
      name,
      scanner: this.scanner,
      log: this.log,
      createDevice: this.overrides.createDevice,
      refresh: entry.features?.readings !== false && described.parts.some((p) => p.type === 'readings'),
      // The time left on a timer is shown: the device is asked, as it does not always say.
      askMs: described.parts.some((p) => (p.type === 'timer' || p.type === 'autooff') && (entry.features?.[p.key] === true || entry.features?.[p.key] === 'own')) ? (this.overrides.askMs ?? TIMER_ASK_MS) : 0,
    }) : null;
    const link = new DeviceChannel({ id: entry.id, name, mode, dps: described.dps, local, hub: this.hub, holdMs: this.overrides.holdMs });
    // A timer the owner asked for as an accessory of its own, so it can sit in another room
    // (Apple Home keeps a room for an accessory, not for one of its parts).
    const satellites = new Map();
    const born = [];
    for (const part of withLabels(described.parts, entry.labels ?? {})) {
      if ((part.type !== 'timer' && part.type !== 'autooff') || entry.features?.[part.key] !== 'own') {
        continue;
      }
      const id = this.api.hap.uuid.generate(`${UUID_NAMESPACE}${entry.id}:${part.key}`);
      let own = this.cached.get(id);
      this.#reachable(own);
      if (!own) {
        own = new this.api.platformAccessory(partName(name, part), id, this.api.hap.Categories.SENSOR);
        this.cached.set(id, own);
        born.push(own);
      }
      satellites.set(part.key, own);
    }
    const viaNote = new ViaNote((text) => this.log.info(`[${name}] ${text}`), this.overrides.viaSettleMs, () => local?.problemNote?.() ?? '');
    const handler = new DeviceAccessory({ api: this.api, log: this.log, accessory, entry: { ...entry, name }, record, described, link, graceMs: this.overrides.graceMs, satellites, onConnected: (at) => viaNote.said(at) });
    if (handler.removed) {
      this.#homeLater('a part was removed in the settings');
    }
    local?.on('address', (address) => this.#keepAddress(entry.id, address));
    local?.on('fault', (err) => this.log.error(`[${name}] ${err.message}`));
    local?.on('trouble', (trouble) => { this.#keyCheck(entry.id, name, record, trouble).catch(() => {}); });
    // The settings page shows who is connected: told at once, not at the next minute.
    link.on('online', () => this.#beat());
    link.on('via', (via) => {
      viaNote.heard(via);
      this.#beat();
    });
    if (via === 'matter') {
      // nothing for HomeKit
    } else if (fresh) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
    } else {
      this.api.updatePlatformAccessories([accessory]);
    }
    // The same parts, names and options over Matter, when the device is to be shown there.
    // A remote's buttons are each an accessory of their own: one taught later then adds itself,
    // where a whole made of them would be another whole (and be added again) with every new button.
    const showMatter = () => this.matterSide?.show(entry.id, via === 'homekit' ? null : { name, accessory, record, online: () => link.online, group: entry.matterGroup !== false && described.kind !== 'remote' })
      .catch((err) => this.log.warn(`[${name}] Matter: ${err.message} HomeKit is not affected.`));
    showMatter();
    if (born.length) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, born);
    }
    const old = [...satellites.values()].filter((a) => !born.includes(a));
    if (old.length) {
      this.api.updatePlatformAccessories(old);
    }
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      link.start();
    }, gap);
    timer.unref?.();
    this.timers.add(timer);
    this.devices.set(entry.id, { link, handler, viaNote, accessory, entry, name, via, mark, timer, showMatter, satellites: [...satellites.values()] });
  }

  /**
   * A device that was reset and paired again in the Tuya app has a new local key: it is heard on
   * the network but no longer lets the plugin in. After a few refusals the key is looked up again
   * in the linked account, by itself and seldom, and only the key is replaced when it changed.
   */
  async #keyCheck(id, name, record, { failures, problem }) {
    const now = Date.now();
    if (this.stopping || this.keyChecking || failures < KEY_CHECK_AFTER || !problem || problem.kind === 'unheard'
      || (record.source ?? 'account') !== 'account'
      || now < (this.keyChecked.get(id) ?? 0) || now < this.keyCheckedAt) {
      return;
    }
    const account = readJson(this.paths.account);
    if (!account && !this.overrides.createCloud) {
      return;
    }
    this.keyChecking = true;
    try {
      const mark = this.#accountMark(account);
      const cloud = this.overrides.createCloud?.(account) ?? new TuyaCloud(account, {
        onSession: (session) => {
          try {
            if (this.#accountMark(readJson(this.paths.account)) === mark) {
              writeJson(this.paths.account, session);
            }
          } catch { /* kept in memory */ }
        },
        readSession: () => this.#keptSession(mark),
      });
      const fresh = (await cloud.devices()).find((d) => d.id === id);
      // The account answered: this device is not asked about again for a long while, whatever it said.
      this.keyFailures.delete(id);
      this.keyChecked.set(id, Date.now() + (this.overrides.keyEveryMs ?? KEY_CHECK_EVERY_MS));
      this.keyCheckedAt = Date.now() + (this.overrides.keyGapMs ?? KEY_CHECK_GAP_MS);
      if (this.stopping || !fresh?.localKey) {
        return;
      }
      const saved = readJson(this.paths.devices) ?? {};
      const kept = saved.devices?.[id];
      if (!kept || kept.localKey === fresh.localKey) {
        this.log.debug?.(`[${name}] its local key in the account is the one already used.`);
        return;
      }
      saved.devices[id] = { ...kept, localKey: fresh.localKey };
      writeJson(this.paths.devices, saved);
      this.log.info(`[${name}] its local key changed (the device was paired again in the Tuya app): the new key was brought from the account and the device is opened again.`);
      this.apply(this.config);
    } catch (err) {
      // The account did not answer (no internet, most often): not counted as a look, so it is
      // asked again soon, a little later each time, and not after the long wait.
      const failed = this.keyFailures.get(id) ?? 0;
      this.keyFailures.set(id, failed + 1);
      const steps = this.overrides.keyFailedMs ?? KEY_CHECK_FAILED_MS;
      const wait = steps[Math.min(failed, steps.length - 1)];
      this.keyChecked.set(id, Date.now() + wait);
      this.keyCheckedAt = Date.now() + Math.min(wait, steps[0]);
      this.log.debug?.(`[${name}] its key could not be looked up again (${err.message}); asked again in ${Math.round(wait / 60_000)} min.`);
    } finally {
      this.keyChecking = false;
    }
  }

  #close(id) {
    const device = this.devices.get(id);
    if (!device) {
      return;
    }
    clearTimeout(device.timer);
    this.timers.delete(device.timer);
    device.handler.stop();
    device.viaNote?.stop();
    this.matterSide?.release(id);
    device.link.removeAllListeners();
    device.link.stop();
    this.devices.delete(id);
  }

  /** Matter accessories of devices no longer shown there are removed, once the opens have settled. */
  #sweepMatter() {
    if (!this.matterSide) {
      return;
    }
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      // Devices still in the settings keep their Matter accessories too, like in HomeKit.
      this.matterSide.sweep(new Set([...this.#listedIds()].filter((id) => !this.devices.has(id)))).catch(() => {});
    }, this.overrides.matterSweepMs ?? 3000);
    timer.unref?.();
    this.timers.add(timer);
  }

  /** The ids of the devices the owner has in the settings now (switched off ones left out). */
  #listedIds() {
    return new Set((Array.isArray(this.config.devices) ? this.config.devices : []).filter((d) => d && d.id && d.enabled !== false).map((d) => d.id));
  }

  /**
   * Accessories of devices that are no longer in the settings leave Apple Home. A device still in
   * the settings that cannot be opened now (the account link ended, the cloud is off, a detail is
   * missing) keeps its accessory, shown as not responding, until the owner removes it.
   */
  #prune() {
    const listed = this.#listedIds();
    const kept = new Set([...this.devices.values()].flatMap((d) => [d.accessory.UUID, ...(d.satellites ?? []).map((a) => a.UUID)]));
    const { uuid } = this.api.hap;
    const waiting = [];
    for (const entry of (Array.isArray(this.config.devices) ? this.config.devices : [])) {
      if (!entry?.id || !listed.has(entry.id) || this.devices.has(entry.id)) {
        continue;
      }
      // The device's own accessory, and those of its parts it was asked to show on their own.
      const own = [uuid.generate(UUID_NAMESPACE + entry.id), ...Object.entries(entry.features ?? {}).filter(([, v]) => v === 'own').map(([key]) => uuid.generate(`${UUID_NAMESPACE}${entry.id}:${key}`))];
      for (const id of own) {
        kept.add(id);
        const accessory = this.cached.get(id);
        if (accessory) {
          waiting.push(accessory);
        }
      }
    }
    waiting.forEach((accessory) => this.#unreachable(accessory));
    const stale = [...this.cached.values()].filter((a) => !kept.has(a.UUID));
    if (stale.length) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      stale.forEach((a) => this.cached.delete(a.UUID));
      this.#homeLater('an accessory was removed in the settings');
    }
  }

  /** A kept accessory that no device answers for now: Apple Home shows it as not responding. */
  #unreachable(accessory) {
    const { Service, HapStatusError, HAPStatus } = this.api.hap;
    const fail = () => { throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE); };
    this.failing ??= new Set();
    this.failing.add(accessory.UUID);
    for (const service of accessory.services) {
      if (service.UUID === Service.AccessoryInformation.UUID) {
        continue;
      }
      for (const characteristic of service.characteristics) {
        if (characteristic.UUID === this.api.hap.Characteristic.Name.UUID || characteristic.UUID === this.api.hap.Characteristic.ConfiguredName?.UUID) {
          continue;
        }
        characteristic.onGet(fail);
        if (characteristic.props?.perms?.includes('pw')) {
          characteristic.onSet(fail);
        }
      }
    }
  }
  /**
   * Its device answers again: the "No Response" handlers #unreachable put on are taken off, so a
   * value no part wires (an outlet's "In Use", say) answers as it did, not failing until a restart.
   */
  #reachable(accessory) {
    if (!accessory || !this.failing?.has(accessory.UUID)) {
      return;
    }
    this.failing.delete(accessory.UUID);
    for (const service of accessory.services) {
      for (const characteristic of service.characteristics) {
        characteristic.removeOnGet?.();
        characteristic.removeOnSet?.();
        // HAP keeps the last failure as the answer of a characteristic without a handler: cleared
        // here with its own value, which tells Apple Home nothing (an unchanged value is not sent).
        if (characteristic.statusCode) {
          characteristic.updateValue(characteristic.value);
        }
      }
    }
  }

  /**
   * The settings changed while the bridge runs: only what changed is opened again. A device whose
   * options are as before keeps its connection; a change of how devices are reached opens all anew.
   * @param {object} config this platform's block as it is now in config.json
   */
  apply(config) {
    if (this.stopping) {
      return;
    }
    this.config = config ?? {};
    const next = this.#plan();
    const hubMark = [...next.plans.keys()].sort().join();
    const relinked = next.accountMark !== this.accountMark;
    if (next.mode !== this.mode || relinked || (next.mode !== 'local' && hubMark !== this.hubMark)) {
      this.log.info(relinked && next.mode === this.mode
        ? 'The linked account changed: the cloud is connected again with it, and every device is opened again.'
        : 'The settings changed how the devices are reached: every device is opened again.');
      for (const id of [...this.devices.keys()]) {
        this.#close(id);
      }
      this.scanner?.stop();
      this.hub?.stop();
      this.scanner = null;
      this.hub = null;
      this.#begin(next);
      this.#beat();
      return;
    }
    let changed = 0;
    for (const id of [...this.devices.keys()]) {
      if (!next.plans.has(id)) {
        this.#close(id);
        changed += 1;
      }
    }
    this.addresses = readJson(this.paths.addresses) ?? {};
    for (const [id, plan] of next.plans) {
      if (this.devices.get(id)?.mark !== plan.mark) {
        this.#close(id);
        this.#open(plan, changed * START_GAP_MS);
        changed += 1;
      }
    }
    this.#prune();
    this.#sweepMatter();
    if (changed) {
      this.log.info(`The settings changed: ${changed} device${changed === 1 ? '' : 's'} updated without a restart.`);
    }
    this.#beat();
  }

  /** The devices shown in HomeKit that the Home app draws by another part than their main one. */
  #drawnWrong() {
    return [...this.devices].filter(([, d]) => this.cached.has(d.accessory.UUID) && d.handler.drawnByAnotherPart);
  }

  /**
   * For every such device: its other parts are made anew, so the main part is the lowest-numbered
   * one. Asked for by the owner with the button, never by itself: what the Home app holds about
   * those other parts (a name typed there, an automation) goes with it.
   * @returns {Promise<number>} how many devices were put right
   */
  async mainFirst() {
    const wrong = this.#drawnWrong();
    if (!wrong.length || this.stopping) {
      return 0;
    }
    await Promise.all(wrong.map(async ([id, device]) => {
      const parts = await device.handler.mainFirst(this.overrides.mainFirstMs);
      if (this.stopping || this.devices.get(id) !== device || !parts.length) {
        return;
      }
      this.api.updatePlatformAccessories([device.accessory]);
      // The same parts over Matter follow the new ones (its accessories are told by shape, and stay).
      if (device.via !== 'homekit') {
        device.showMatter();
      }
      this.log.info(`[${device.name}] its ${parts.length} other part${parts.length === 1 ? ' was' : 's were'} made anew, so the Home app draws it by its main part. Close the Home app and open it again if the tile still shows the old picture.`);
    }));
    const beat = setTimeout(() => { this.timers.delete(beat); this.#beat(); }, 1500); // the page stops listing them once the new parts are numbered
    beat.unref?.();
    this.timers.add(beat);
    return wrong.length;
  }

  /** Looks at config.json and at what was brought from the account; a change is applied by itself. */
  #watch() {
    const configPath = this.overrides.configPath ?? this.api.user.configPath?.();
    if (!configPath || this.overrides.watch === false) {
      return;
    }
    const mine = () => {
      const all = readJson(configPath)?.platforms;
      const blocks = (Array.isArray(all) ? all : []).filter((p) => p?.platform === PLATFORM_NAME);
      return blocks.find((p) => p.name === this.config.name) ?? blocks[0] ?? null;
    };
    let seen = JSON.stringify(mine());
    let wait = null;
    this.onFile = () => {
      clearTimeout(wait);
      // A moment, so the page's two writes (the devices, then the settings) are read together.
      wait = setTimeout(() => {
        this.timers.delete(wait);
        try {
          const block = mine();
          if (!block) {
            return; // removed from the settings: Homebridge stops the plugin at its next start
          }
          seen = JSON.stringify(block);
          this.apply(block);
        } catch (err) {
          this.log.warn(`The changed settings could not be applied (${err.message}); they are applied at the next restart.`);
        }
      }, 1500);
      wait.unref?.();
      this.timers.add(wait);
    };
    // The button in the settings page: its file changes, Apple Home is asked to read again.
    fs.watchFile(this.paths.homeRefresh, { interval: 2000, persistent: false }, (now, before) => {
      if (now.mtimeMs !== before.mtimeMs && now.mtimeMs > 0) {
        this.refreshHome('asked from the settings page');
      }
    });
    // The same button, when it lists devices drawn by another part: their other parts are made anew.
    fs.watchFile(this.paths.mainFirst, { interval: 2000, persistent: false }, (now, before) => {
      if (now.mtimeMs !== before.mtimeMs && now.mtimeMs > 0) {
        this.mainFirst().catch((err) => this.log.warn(`Putting the main part first failed: ${err.message}`));
      }
    });
    // The account too: unlinked or linked again in the settings page, the cloud follows at once.
    this.watched = [configPath, this.paths.devices, this.paths.account, this.paths.homeRefresh, this.paths.ir, this.paths.mainFirst];
    for (const file of this.watched) {
      fs.watchFile(file, { interval: 2000, persistent: false }, (now, before) => {
        if (now.mtimeMs !== before.mtimeMs && (file !== configPath || JSON.stringify(mine()) !== seen)) {
          this.onFile();
        }
      });
    }
  }

  #category(kind) {
    const { Categories } = this.api.hap;
    return {
      light: Categories.LIGHTBULB, outlet: Categories.OUTLET, switch: Categories.SWITCH, fan: Categories.FAN, cover: Categories.WINDOW_COVERING,
      climate: Categories.AIR_CONDITIONER, air: Categories.AIR_PURIFIER, sensor: Categories.SENSOR, valve: Categories.FAUCET,
    }[kind] ?? Categories.OTHER;
  }

  #keepAddress(id, address) {
    try {
      const all = readJson(this.paths.addresses) ?? {};
      if (all[id]?.ip !== address.ip || all[id]?.version !== address.version) {
        all[id] = { ip: address.ip, version: address.version, at: Date.now() };
        writeJson(this.paths.addresses, all);
      }
    } catch { /* the address is found again by listening */ }
  }

  #beat() {
    if (this.stopping) {
      return;
    }
    try {
      const all = [...this.devices.entries()];
      const online = all.filter(([, d]) => d.link.online).map(([id]) => id);
      const cloud = all.filter(([, d]) => d.link.online && d.link.via === 'cloud').map(([id]) => id);
      const problems = Object.fromEntries(all.filter(([, d]) => !d.link.online && d.link.problem).map(([id, d]) => [id, d.link.problem]));
      // "live" tells the settings page that this bridge applies changed settings by itself.
      // "matter" tells it whether Matter is switched on for this bridge in Homebridge.
      // Devices the Home app draws by another part than their main one (known once numbered).
      const drawn = this.#drawnWrong();
      for (const [, d] of drawn) {
        this.#say(`[${d.name}] is drawn in the Home app by another of its parts: its main part was made after them. "Refresh the Home app" in the plugin settings puts that right; what it changes is listed above the button.`);
      }
      // What each device sends at home that its account does not list, for the support report.
      const unlisted = Object.fromEntries(all.map(([id, d]) => [id, d.link.unlisted?.() ?? {}]).filter(([, dps]) => Object.keys(dps).length));
      writeJson(this.paths.running, { at: Date.now(), live: true, matter: Boolean(this.matterSide), online, cloud, problems, drawn: drawn.map(([id]) => id), unlisted });
    } catch { /* best effort */ }
  }

  stop() {
    this.stopping = true;
    for (const file of this.watched) {
      fs.unwatchFile(file);
    }
    for (const timer of this.timers) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    for (const id of [...this.devices.keys()]) {
      this.#close(id);
    }
    this.matterSide?.stop();
    this.scanner?.stop();
    this.hub?.stop();
    try {
      writeJson(this.paths.running, { at: 0, online: [] });
    } catch { /* best effort */ }
  }
}
