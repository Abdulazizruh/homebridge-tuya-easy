/**
 * One Tuya device in Apple Home: an outlet, a switch or a light for each of its parts.
 *
 * Names: the accessory shows the name exactly as typed in the settings. Each part of a device
 * with several parts carries the device's name first, then a short label ("Kitchen Toaster USB"),
 * so a voice command reaches one device. A name changed in Apple Home is kept: names are written
 * only when a part is first created, or when the name in the settings changes.
 */
import { eveCharacteristics } from './eve.js';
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
    // A label typed in the settings replaces the part's own; an empty one leaves the device's name alone.
    const labels = entry.labels ?? {};
    this.parts = described.parts.filter((part) => (part.trial ? hidden[part.key] === true : hidden[part.key] !== false))
      .map((part) => (part.key in labels ? { ...part, label: String(labels[part.key] ?? '').trim() || null } : part));
    this.record = record;
    // Names are written when a part is created and when its name in the settings changes (the
    // device's name or the part's label); a name changed in Apple Home is otherwise kept.
    const shownBefore = accessory.context.shown ?? {};
    const shownNow = {};
    this.readings = this.parts.find((p) => p.type === 'readings')?.readings ?? null;
    this.parts = this.parts.filter((p) => p.type !== 'readings');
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
      shownNow[part.key] = shown;
      if (!service) {
        service = accessory.addService(type, shown, part.key);
        if (type === Service.Outlet) {
          service.setCharacteristic(Characteristic.OutletInUse, true);
        }
        this.#name(service, shown);
      } else if (shownBefore[part.key] !== shown) {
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
    accessory.context.shown = shownNow;
    this.#readingsSetup();
    accessory.context.deviceId = record.id;

    this.onState = () => this.#show();
    this.onOnline = (online) => this.#reach(online);
    this.onReport = (dps) => this.#energy(dps);
    link.on('report', this.onReport);
    link.on('state', this.onState);
    link.on('online', this.onOnline);
    this.#reach(link.online);
  }

  /** Power readings for apps that understand Eve's characteristics, on the device's first part. */
  #readingsSetup() {
    const eve = eveCharacteristics(this.api.hap);
    const host = this.services.get(this.parts[0]?.key);
    // Counted afresh from 0.1.0-beta.4: before it, each answer to a question was added again.
    if (this.accessory.context.energyCount !== 2) {
      this.accessory.context.energyCount = 2;
      this.accessory.context.totalKWh = 0;
    }
    const kinds = [['power', eve.Consumption], ['voltage', eve.Voltage], ['current', eve.ElectricCurrent], ['energy', eve.TotalConsumption]];
    this.readingChars = [];
    for (const service of this.services.values()) {
      for (const [name, kind] of kinds) {
        const wanted = service === host && Boolean(this.readings?.[name]);
        if (wanted && !service.testCharacteristic(kind)) {
          service.addOptionalCharacteristic(kind);
        } else if (!wanted && service.testCharacteristic(kind)) {
          service.removeCharacteristic(service.getCharacteristic(kind));
        }
        if (wanted) {
          const characteristic = service.getCharacteristic(kind);
          this.readingChars.push([name, characteristic]);
          if (name === 'energy') {
            characteristic.updateValue(this.accessory.context.totalKWh ?? 0);
          }
        }
      }
    }
  }

  /** Energy arrives as amounts used since the last report: added up here and kept with the accessory. */
  #energy(dps) {
    const r = this.readings?.energy;
    const amount = r ? Number(dps[String(r.dp)]) : NaN;
    if (!Number.isFinite(amount) || amount <= 0) {
      return;
    }
    this.accessory.context.totalKWh = Math.round(((this.accessory.context.totalKWh ?? 0) + amount / r.divide) * 1000) / 1000;
    this.readingChars.find(([name]) => name === 'energy')?.[1].updateValue(this.accessory.context.totalKWh);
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
    for (const [name, characteristic] of this.readingChars ?? []) {
      const value = Number(this.link.state[String(this.readings[name].dp)]);
      if (name !== 'energy' && Number.isFinite(value)) {
        characteristic.updateValue(Math.max(0, Math.round((value / this.readings[name].divide) * 1000) / 1000));
      }
    }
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
    this.link.off('report', this.onReport);
    this.link.off('online', this.onOnline);
  }
}
