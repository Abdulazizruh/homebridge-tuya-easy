import { describeDevice } from './capabilities/index.js';
import { DeviceLink } from './deviceLink.js';
import { DeviceAccessory } from './homekit/deviceAccessory.js';
import { rememberNames } from './names.js';
import { shortId } from './redact.js';
import { LanScanner } from './scan.js';
import { PLATFORM_NAME, PLUGIN_NAME, UUID_NAMESPACE } from './settings.js';
import { HEARTBEAT_MS, ensureDir, pluginPaths, readJson, writeJson } from './storage.js';

const START_GAP_MS = 300;

/**
 * Homebridge dynamic platform. Glue only: it reads the settings and what was brought from the
 * account, listens for the devices on the home network, and pairs each configured device with
 * an accessory.
 */
export class TuyaEasyPlatform {
  /**
   * @param {import('homebridge').Logging} log
   * @param {import('homebridge').PlatformConfig} config
   * @param {import('homebridge').API} api
   * @param {{createScanner?: Function, createDevice?: Function, graceMs?: number}} [overrides] test seam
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
    this.stopping = false;

    api.on('didFinishLaunching', () => {
      this.start().catch((err) => this.log.error(`Startup failed: ${err.message}`));
    });
    api.on('shutdown', () => {
      this.stop();
    });
  }

  /** Called by Homebridge for every accessory it kept from the last run. */
  configureAccessory(accessory) {
    this.cached.set(accessory.UUID, accessory);
  }

  async start() {
    ensureDir(this.paths.root);
    const entries = (Array.isArray(this.config.devices) ? this.config.devices : []).filter((d) => d && d.id && d.enabled !== false);
    const records = readJson(this.paths.devices)?.devices ?? {};
    const addresses = readJson(this.paths.addresses) ?? {};
    try { rememberNames(this.paths.names, entries); } catch { /* names are best effort */ }

    if (!this.config.mode) {
      this.log.warn('Setup is not finished: open the plugin settings and choose how the devices are reached.');
    }
    this.scanner = this.overrides.createScanner?.() ?? new LanScanner({ log: this.log });
    this.scanner.start();

    const wanted = new Set();
    let gap = 0;
    for (const entry of entries) {
      const record = records[entry.id];
      const name = entry.name || record?.name || shortId(entry.id);
      if (!record?.localKey) {
        this.log.warn(`[${name}] has no local key yet: open the plugin settings and bring your devices from the account.`);
        continue;
      }
      const described = describeDevice(record);
      if (!described.parts.length) {
        this.log.warn(`[${name}] is of a kind this version does not show in Apple Home yet.`);
        continue;
      }
      const uuid = this.api.hap.uuid.generate(UUID_NAMESPACE + entry.id);
      wanted.add(uuid);
      let accessory = this.cached.get(uuid);
      const fresh = !accessory;
      if (fresh) {
        accessory = new this.api.platformAccessory(name, uuid, this.#category(described.kind));
      }
      const last = addresses[entry.id] ?? {};
      const link = new DeviceLink({
        id: entry.id,
        key: record.localKey,
        host: entry.host || last.ip || null,
        version: entry.version || last.version || null,
        name,
        scanner: this.scanner,
        log: this.log,
        createDevice: this.overrides.createDevice,
        refresh: entry.features?.readings !== false && described.parts.some((p) => p.type === 'readings'),
      });
      const handler = new DeviceAccessory({ api: this.api, log: this.log, accessory, entry: { ...entry, name }, record, described, link, graceMs: this.overrides.graceMs });
      link.on('address', (address) => this.#keepAddress(entry.id, address));
      // The settings page shows who is connected: told at once, not at the next minute.
      link.on('online', () => this.#beat());
      link.on('fault', (err) => this.log.error(`[${name}] ${err.message}`));
      if (fresh) {
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      } else {
        this.api.updatePlatformAccessories([accessory]);
      }
      this.devices.set(entry.id, { link, handler, accessory, entry });
      // Opened one after another, so a small computer is not asked for everything at once.
      const timer = setTimeout(() => link.start(), gap);
      timer.unref?.();
      this.timers.add(timer);
      gap += START_GAP_MS;
    }

    // Accessories of devices removed from the settings.
    const stale = [...this.cached.values()].filter((a) => !wanted.has(a.UUID));
    if (stale.length) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      stale.forEach((a) => this.cached.delete(a.UUID));
    }

    this.log.info(`${this.devices.size} device${this.devices.size === 1 ? '' : 's'} on the home network; control is local.`);
    this.#beat();
    const beat = setInterval(() => this.#beat(), HEARTBEAT_MS);
    beat.unref?.();
    this.timers.add(beat);
  }

  #category(kind) {
    const { Categories } = this.api.hap;
    return kind === 'light' ? Categories.LIGHTBULB : kind === 'outlet' ? Categories.OUTLET : Categories.SWITCH;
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
    try {
      const online = [...this.devices.entries()].filter(([, d]) => d.link.online).map(([id]) => id);
      const problems = Object.fromEntries([...this.devices.entries()].filter(([, d]) => !d.link.online && d.link.problem).map(([id, d]) => [id, d.link.problem]));
      writeJson(this.paths.running, { at: Date.now(), online, problems });
    } catch { /* best effort */ }
  }

  stop() {
    this.stopping = true;
    for (const timer of this.timers) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    for (const { link, handler } of this.devices.values()) {
      handler.stop();
      link.stop();
    }
    this.scanner?.stop();
    try {
      writeJson(this.paths.running, { at: 0, online: [] });
    } catch { /* best effort */ }
  }
}
