/**
 * One Tuya device in Apple Home: an outlet, a switch or a light for each of its parts.
 *
 * Names: the accessory shows the name exactly as typed in the settings. Each part of a device
 * with several parts carries the device's name first, then a short label ("Kitchen Toaster USB"),
 * so a voice command reaches one device. A name changed in Apple Home is kept: names are written
 * only when a part is first created, or when the name in the settings changes.
 */
import { inchingState, inchingWith, levelToPercent, partName, percentToLevel } from '../capabilities/index.js';

/** A link lost for less than this is not shown; after it the device shows "No Response". */
export const OFFLINE_GRACE_MS = 20_000;

export class DeviceAccessory {
  /**
   * @param {{api: import('homebridge').API, log: object, accessory: import('homebridge').PlatformAccessory,
   *   entry: object, record: object, described: object, link: import('../deviceLink.js').DeviceLink, graceMs?: number}} options
   */
  constructor({ api, log, accessory, entry, record, described, link, graceMs = OFFLINE_GRACE_MS }) {
    this.api = api;
    this.log = log;
    this.accessory = accessory;
    this.entry = entry;
    this.link = link;
    this.graceMs = graceMs;
    this.name = entry.name || record.name || 'Tuya device';
    this.shownOffline = false;
    this.everOnline = false;
    this.graceTimer = null;
    const { Service, Characteristic } = api.hap;
    this.Characteristic = Characteristic;

    accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'Tuya')
      .setCharacteristic(Characteristic.Model, String(record.productName || record.category || 'Tuya device').slice(0, 64))
      .setCharacteristic(Characteristic.SerialNumber, String(record.id).slice(0, 64));

    const hidden = entry.features ?? {};
    // A trial part is shown only when ticked in the settings; the others unless unticked.
    this.parts = described.parts.filter((part) => (part.trial ? hidden[part.key] === true : hidden[part.key] !== false));
    this.record = record;
    const renamed = accessory.context.settingsName !== undefined && accessory.context.settingsName !== this.name;
    const keep = new Set(this.parts.map((p) => p.key));
    for (const service of [...accessory.services]) {
      if (service.subtype && !keep.has(service.subtype)) {
        accessory.removeService(service);
      }
    }
    this.services = new Map();
    for (const part of this.parts) {
      // The auto-off switch takes the shape of the parts beside it, so the round buttons stay round.
      const asOutlet = part.type === 'outlet' || (part.type === 'inching' && described.parts.some((p) => p.type === 'outlet'));
      const type = part.type === 'light' ? Service.Lightbulb : asOutlet ? Service.Outlet : Service.Switch;
      let service = accessory.getServiceById(type, part.key);
      const shown = partName(this.name, part);
      if (!service) {
        service = accessory.addService(type, shown, part.key);
        if (type === Service.Outlet) {
          service.setCharacteristic(Characteristic.OutletInUse, true);
        }
        this.#name(service, shown);
      } else if (renamed) {
        this.#name(service, shown);
      }
      this.services.set(part.key, service);
      if (part.type === 'inching') {
        service.getCharacteristic(Characteristic.On)
          .onGet(() => inchingState(this.#inching(part)) === true)
          .onSet((value) => this.#setInching(part, Boolean(value)));
        continue;
      }
      service.getCharacteristic(Characteristic.On)
        .onGet(() => this.#read(part.dp, false) === true)
        .onSet((value) => this.#send({ [part.dp]: Boolean(value) }));
      if (part.bright) {
        service.getCharacteristic(Characteristic.Brightness)
          .onGet(() => levelToPercent(Number(this.#read(part.bright.dp, part.bright.max)), part.bright))
          .onSet((value) => this.#send({ [part.bright.dp]: percentToLevel(Number(value), part.bright) }));
      }
      this.services.set(part.key, service);
    }
    accessory.context.settingsName = this.name;
    accessory.context.deviceId = record.id;

    this.onState = () => this.#show();
    this.onOnline = (online) => this.#reach(online);
    link.on('state', this.onState);
    link.on('online', this.onOnline);
    this.#reach(link.online);
  }

  #name(service, shown) {
    const { Characteristic } = this;
    service.setCharacteristic(Characteristic.Name, shown);
    if (Characteristic.ConfiguredName) {
      if (!service.testCharacteristic(Characteristic.ConfiguredName)) {
        service.addOptionalCharacteristic(Characteristic.ConfiguredName);
      }
      service.setCharacteristic(Characteristic.ConfiguredName, shown);
    }
  }

  #fault() {
    const { HapStatusError, HAPStatus } = this.api.hap;
    return new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  #read(dp, fallback) {
    if (this.shownOffline) {
      throw this.#fault();
    }
    const value = this.link.state[String(dp)];
    return value === undefined ? fallback : value;
  }

  /** The inching setting now: what the device reported, else what the account had when the devices were brought. */
  #inching(part) {
    return this.#read(part.dp, this.record.status?.[part.code] ?? null);
  }

  async #setInching(part, on) {
    const next = inchingWith(this.#inching(part), on);
    if (next === null) {
      this.log.warn(`[${this.name}] the auto-off setting could not be read from the device, so it was not changed. Set it once in the Tuya app, then try again.`);
      throw this.#fault();
    }
    await this.#send({ [part.dp]: next });
  }

  async #send(dps) {
    try {
      await this.link.set(dps);
    } catch (err) {
      this.log.warn(`[${this.name}] command not carried out: ${err.message}`);
      throw this.#fault();
    }
  }

  /** The device's state → Apple Home. */
  #show() {
    if (this.shownOffline) {
      return;
    }
    const { Characteristic } = this;
    for (const part of this.parts) {
      const service = this.services.get(part.key);
      if (part.type === 'inching') {
        const state = inchingState(this.link.state[String(part.dp)] ?? this.record.status?.[part.code]);
        if (state !== null) {
          service.updateCharacteristic(Characteristic.On, state);
        }
        continue;
      }
      const on = this.link.state[String(part.dp)];
      if (typeof on === 'boolean') {
        service.updateCharacteristic(Characteristic.On, on);
      }
      if (part.bright) {
        const level = Number(this.link.state[String(part.bright.dp)]);
        if (Number.isFinite(level)) {
          service.updateCharacteristic(Characteristic.Brightness, levelToPercent(level, part.bright));
        }
      }
    }
  }

  /** Reachable or not: a short loss is not shown, a longer one shows "No Response". */
  #reach(online) {
    clearTimeout(this.graceTimer);
    if (online) {
      const was = this.shownOffline || !this.everOnline;
      this.shownOffline = false;
      this.everOnline = true;
      if (was) {
        this.log.info(`[${this.name}] connected on the home network.`);
      }
      this.#show();
      return;
    }
    this.graceTimer = setTimeout(() => {
      if (this.link.online) {
        return;
      }
      if (!this.shownOffline) {
        const why = this.link.problemText?.();
        this.log.warn(`[${this.name}] not reachable on the home network${why ? `: ${why}` : ''}. Shown as "No Response" until it answers.`);
      }
      this.shownOffline = true;
      for (const service of this.services.values()) {
        service.getCharacteristic(this.Characteristic.On).updateValue(this.#fault());
      }
    }, this.graceMs);
    this.graceTimer.unref?.();
  }

  stop() {
    clearTimeout(this.graceTimer);
    this.link.off('state', this.onState);
    this.link.off('online', this.onOnline);
  }
}
