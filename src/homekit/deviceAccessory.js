/**
 * One Tuya device in Apple Home: a service for each of its parts (see parts.js).
 *
 * Names: the accessory shows the name exactly as typed in the settings. Each part of a device
 * with several parts carries the device's name first, then a short label ("Kitchen Toaster USB"),
 * so a voice command reaches one device. A name changed in Apple Home is kept: names are written
 * only when a part is first created, or when its name in the settings changes.
 */
import { inchingState, inchingWith, partName, withLabels } from '../capabilities/index.js';
import { eveCharacteristics } from './eve.js';
import { heard as heardValues, serviceType, wirePart } from './parts.js';

/** A link lost for less than this is not shown; after it the device shows "No Response". */
export const OFFLINE_GRACE_MS = 35_000;
const REFUSAL_ONCE_MS = 30_000;
/** Stamps this close, the home network's and the cloud's, are of one report. */
const ENERGY_SAME_STAMP_MS = 5_000;
/** Without a stamp: the same amount heard the other way within this long is taken as the same report. */
const ENERGY_TWICE_MS = 5_000;

/** Parts that are beside the main one: never what the accessory is drawn as. */
const SIDE_PARTS = new Set(['sensor', 'battery', 'timer', 'autooff', 'filter']);

/**
 * The parts the settings ask to show for one device. An opt-in part is shown only when ticked in
 * the settings; the others unless unticked. One rule, used when the accessory is built and when
 * a kept accessory is cleaned before Apple Home sees it.
 */
export function chosenParts(described, entry) {
  const hidden = entry.features ?? {};
  return withLabels(described.parts, entry.labels ?? {})
    .filter((part) => (part.optIn ? hidden[part.key] === true || hidden[part.key] === 'own' : hidden[part.key] !== false));
}

export class DeviceAccessory {
  /**
   * @param {{api: import('homebridge').API, log: object, accessory: import('homebridge').PlatformAccessory,
   *   entry: object, record: object, described: object, link: import('../channel.js').DeviceChannel, graceMs?: number}} options
   */
  constructor({ api, log, accessory, entry, record, described, link, graceMs = OFFLINE_GRACE_MS, satellites = null, onConnected = null }) {
    this.onConnected = onConnected;
    this.api = api;
    this.log = log;
    this.accessory = accessory;
    this.entry = entry;
    this.link = link;
    this.record = record;
    this.graceMs = graceMs;
    this.name = entry.name || record.name || 'Tuya device';
    this.shownOffline = false;
    this.answering = 0; // inside a read that answers Apple Home (see #read)
    this.everOnline = false;
    this.graceTimer = null;
    this.satellites = satellites ?? new Map();
    /** Parts taken away while building: Apple Home is then asked to read the devices again. */
    this.removed = 0;
    const { Service, Characteristic } = api.hap;
    this.Characteristic = Characteristic;

    accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'Tuya')
      .setCharacteristic(Characteristic.Model, String(record.productName || record.category || 'Tuya device').slice(0, 64))
      .setCharacteristic(Characteristic.SerialNumber, String(record.id).slice(0, 64));

    const hidden = entry.features ?? {};
    // A label typed in the settings replaces the part's own; an empty one leaves the device's name alone.
    const labels = entry.labels ?? {};
    // An opt-in part is shown only when ticked in the settings; the others unless unticked.
    const chosen = chosenParts(described, entry);
    this.readings = chosen.find((p) => p.type === 'readings')?.readings ?? null;
    // Adaptive Lighting is a choice on a light, not a control of its own: no service for it.
    const adaptive = new Set(chosen.filter((p) => p.type === 'adaptive').map((p) => p.of));
    this.parts = chosen.filter((p) => p.type !== 'readings' && p.type !== 'adaptive');
    this.controllers = [];
    this.heard = [];

    // What is kept from before: a service of a part that is gone, or of another kind now, goes.
    const wanted = new Map(this.parts.map((part) => [part.key, serviceType(api.hap, part, described.parts)]));
    // A part can live in an accessory of its own (a timer, put in another room): there, and not here.
    const homeOf = (key) => this.satellites.get(key) ?? accessory;
    for (const home of [accessory, ...this.satellites.values()]) {
      for (const service of [...home.services]) {
        if (service.subtype && (wanted.get(service.subtype)?.UUID !== service.UUID || homeOf(service.subtype) !== home)) {
          home.removeService(service);
          this.removed += 1;
        }
      }
      if (home !== accessory) {
        home.getService(Service.AccessoryInformation)
          .setCharacteristic(Characteristic.Manufacturer, 'Tuya')
          .setCharacteristic(Characteristic.Model, 'Timer')
          .setCharacteristic(Characteristic.SerialNumber, `${String(record.id).slice(0, 50)}-timer`);
        const its = this.parts.find((part) => homeOf(part.key) === home);
        if (its) {
          home.getService(Service.AccessoryInformation).setCharacteristic(Characteristic.Name, partName(this.name, its));
        }
      }
    }
    // The part the accessory is: the first one that is neither a choice to tick nor a sensor.
    // Made first and marked primary, as the Home app draws an accessory by its lowest-numbered part.
    this.mainPart = this.parts.find((part) => homeOf(part.key) === accessory && !part.optIn && !SIDE_PARTS.has(part.type)) ?? null;
    const order = this.mainPart ? [this.mainPart, ...this.parts.filter((part) => part !== this.mainPart)] : this.parts;
    /** Makes (or takes up again) every part's service and wires it; also run again by mainFirst(). */
    this.build = () => {
      // Names are written when a part is created and when its name in the settings changes (the
      // device's name or the part's label); a name changed in Apple Home is otherwise kept.
      const shownBefore = accessory.context.shown ?? {};
      const shownNow = {};
      this.services = new Map();
      this.shows = [];
      this.heard = [];
      const ctx = {
        hap: api.hap,
        options: entry,
        // Kept with the accessory, so it is still known after a restart (when a switch came on).
        keep: (accessory.context.kept ??= {}),
        read: (code, fallback, live) => this.#read(code, fallback, live),
        answer: (fn) => this.#answer(fn),
        send: (codes) => this.#send(codes),
        adaptive,
        // What the device says of its own accord (a button pressed): heard as it comes, not as a state.
        reported: (heard) => this.heard.push(heard),
        // A controller (Adaptive Lighting) belongs to the accessory; taken off again when this stops.
        control: (home, controller) => {
          try {
            home.configureController(controller);
            this.controllers.push([home, controller]);
          } catch (err) {
            log.debug?.(`[${this.name}] Adaptive Lighting was not set up: ${err.message}`);
          }
        },
      };
      for (const part of order) {
        const type = wanted.get(part.key);
        const home = homeOf(part.key);
        let service = home.getServiceById(type, part.key);
        const shown = partName(this.name, part);
        shownNow[part.key] = shown;
        if (!service) {
          service = home.addService(type, shown, part.key);
          if (type === Service.Outlet) {
            service.setCharacteristic(Characteristic.OutletInUse, true);
          }
          this.#name(service, shown);
        } else if (shownBefore[part.key] !== shown) {
          this.#name(service, shown);
        }
        this.services.set(part.key, service);
        if (part === this.mainPart && !service.isPrimaryService) {
          service.setPrimaryService(true);
        }
        if (part.type === 'inching') {
          const characteristic = service.getCharacteristic(Characteristic.On)
            .onGet(() => this.#answer(() => inchingState(this.#read(part.code, null)) === true))
            .onSet((value) => this.#setInching(part, Boolean(value)));
          this.shows.push(() => {
            const state = inchingState(this.link.state[part.code] ?? (this.link.heard === false ? undefined : this.record.status?.[part.code]));
            if (state !== null) {
              characteristic.updateValue(state);
            }
          });
        } else {
          this.shows.push(wirePart({ ...ctx, home }, part, service));
        }
      }
      accessory.context.shown = shownNow;
      accessory.context.deviceId = record.id;
      this.#readingsSetup();
    };
    this.build();

    this.onState = () => this.#show();
    this.onOnline = (online) => this.#reach(online);
    this.onReport = (codes, via, at) => {
      this.#energy(codes, via, at);
      for (const heard of this.heard) {
        try { heard(codes, via); } catch { /* one part's trouble is not another's */ }
      }
    };
    link.on('report', this.onReport);
    link.on('state', this.onState);
    link.on('online', this.onOnline);
    this.#reach(link.online);
  }

  /** Power readings for apps that understand Eve's characteristics, on the device's first part. */
  #readingsSetup() {
    const eve = eveCharacteristics(this.api.hap);
    // Counted afresh from 0.1.0-beta.4: before it, each answer to a question was added again.
    if (this.accessory.context.energyCount !== 2) {
      this.accessory.context.energyCount = 2;
      this.accessory.context.totalKWh = 0;
    }
    const host = this.services.get(this.parts[0]?.key);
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
  #energy(codes, via = 'local', at = null) {
    const r = this.readings?.energy;
    const amount = r ? Number(codes[r.code]) : NaN;
    if (!Number.isFinite(amount) || amount <= 0) {
      return;
    }
    // The same report can arrive both ways when the link moves between home and cloud: counted
    // once. It is the same report when it comes the other way with the same amount and the same
    // time stamped on it. Two reports that carry different times are two amounts, however alike.
    // Only when a report carries no time is arriving within a few seconds taken as the sign.
    const last = this.lastEnergy;
    const now = Date.now();
    this.lastEnergy = { amount, via, at, heard: now };
    if (last && last.via !== via && last.amount === amount) {
      const stamped = at !== null && last.at !== null;
      if (stamped ? Math.abs(at - last.at) <= ENERGY_SAME_STAMP_MS : now - last.heard < ENERGY_TWICE_MS) {
        return;
      }
    }
    this.accessory.context.totalKWh = Math.round(((this.accessory.context.totalKWh ?? 0) + amount / r.divide) * 1000) / 1000;
    this.readingChars.find(([name]) => name === 'energy')?.[1].updateValue(this.accessory.context.totalKWh);
  }

  async #setInching(part, on) {
    const next = inchingWith(this.#read(part.code, this.record.status?.[part.code] ?? null), on);
    if (next === null) {
      this.log.warn(`[${this.name}] the auto-off setting could not be read from the device, so it was not changed. Set it once in the Tuya app, then try again.`);
      throw this.#fault();
    }
    await this.#send({ [part.code]: next });
  }

  #name(service, shown) {
    const { Characteristic } = this;
    service.displayName = shown;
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

  /**
   * The value of one function code now. A code the device has not reported in this run takes what
   * the account had when the devices were brought, but only once the device or the cloud has given
   * its first values: before that, Apple Home is answered "No Response" and sent nothing, so an old
   * value (a plug shown on, a door shown shut) is never told as the present one. A command still
   * works from the kept values (they are only read to build it, not shown).
   * A `live` value (what a sensor measures or detects) is never answered from the kept values,
   * even once the device has given others: each waits for its own first value in this run.
   */
  #read(code, fallback, live = false) {
    if (this.shownOffline) {
      throw this.#fault();
    }
    const value = this.link.state[code];
    if (value !== undefined) {
      return value;
    }
    if (this.answering > 0 && (this.link.heard === false || live)) {
      throw this.#fault();
    }
    return this.record.status?.[code] ?? fallback;
  }

  /** Runs a read that answers Apple Home (a get, or a value pushed), as #read describes. */
  #answer(fn) {
    this.answering += 1;
    try {
      return fn();
    } finally {
      this.answering -= 1;
    }
  }

  async #send(codes) {
    try {
      await this.sendCodes(codes);
    } catch {
      throw this.#fault();
    }
  }

  /**
   * The one way a command leaves for this device, from Apple Home and from the Easy Bridge app:
   * through its link, on the connection already open. A refusal is written to the log once and
   * passed on as it is.
   */
  async sendCodes(codes) {
    try {
      await this.link.set(codes);
    } catch (err) {
      // A slider sends many commands in a row: the same refusal is written once, not for each.
      const now = Date.now();
      if (err.message !== this.refusal?.message || now - this.refusal.at > REFUSAL_ONCE_MS) {
        this.log.warn(`[${this.name}] command not carried out: ${err.message}`);
      }
      this.refusal = { message: err.message, at: now };
      throw err;
    }
  }

  /** The device's state → Apple Home. */
  #show() {
    if (this.shownOffline) {
      return;
    }
    for (const [name, characteristic] of this.readingChars ?? []) {
      const value = Number(this.link.state[this.readings[name].code]);
      if (name !== 'energy' && Number.isFinite(value)) {
        heardValues.add(characteristic); // a real reading: Matter may tell it now (matter/side.js)
        characteristic.updateValue(Math.max(0, Math.round((value / this.readings[name].divide) * 1000) / 1000));
      }
    }
    for (const show of this.shows) {
      try {
        show();
      } catch { /* a value the device has not sent yet */ }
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
        this.log.info(`[${this.name}] connected ${this.link.via === 'cloud' ? 'through the cloud' : 'on the home network'}.`);
        this.onConnected?.(this.link.via);
      }
      this.#show();
      return;
    }
    this.graceTimer = setTimeout(() => {
      if (this.link.online) {
        return;
      }
      if (!this.shownOffline) {
        const why = this.link.problemText?.({ note: true });
        this.log.warn(`[${this.name}] not reachable${why ? `: ${why}` : ''}. Shown as "No Response" until it answers.`);
      }
      this.shownOffline = true;
      const fault = this.#fault();
      for (const service of this.services.values()) {
        // The first thing a tile shows carries the fault: an outlet's switch, a sensor's reading.
        const first = service.characteristics.find((c) => c.UUID !== this.Characteristic.Name.UUID && c.UUID !== this.Characteristic.ConfiguredName?.UUID);
        first?.updateValue(fault);
      }
    }, this.graceMs);
    this.graceTimer.unref?.();
  }

  /**
   * Whether the Home app draws this accessory by another part. It was seen to take the part with
   * the lowest number, not the one marked primary; Homebridge numbers a part when it is first made
   * and keeps the number. A main part made after the others (unticked and ticked again, or of a
   * kind that changed between versions) leaves the accessory drawn as a switch or a sensor.
   * Known only once the bridge has numbered the parts.
   */
  get drawnByAnotherPart() {
    const main = this.mainPart && this.services.get(this.mainPart.key);
    return Boolean(main?.iid) && this.accessory.services.some((s) => s !== main && s.subtype && s.iid && s.iid < main.iid);
  }

  /**
   * Puts that right: the other parts are taken out, the bridge forgets their numbers (it does so
   * a second after a change), and they are made again with new numbers, all after the main part's.
   * The Home app then has the same parts as new ones: a name typed there for one of them, and an
   * automation using one, are gone. The main part, with the accessory's room and name, is not touched.
   * @returns {Promise<string[]>} the names of the parts made anew
   */
  async mainFirst(waitMs = 2500) {
    const main = this.mainPart && this.services.get(this.mainPart.key);
    if (!main || this.renumbering || !this.drawnByAnotherPart) {
      return [];
    }
    this.renumbering = true;
    try {
      const { Service } = this.api.hap;
      this.shows.forEach((show) => show.stop?.());
      this.shows = [];
      this.heard = [];
      for (const [home, controller] of this.controllers) {
        try { home.removeController(controller); } catch { /* gone already */ }
      }
      this.controllers = [];
      const others = this.accessory.services.filter((s) => s !== main && s.UUID !== Service.AccessoryInformation.UUID);
      const names = others.map((s) => s.displayName);
      for (const service of others) {
        this.accessory.removeService(service);
      }
      // The names this plugin gave are given again; a part made anew has no typed name to keep.
      for (const key of Object.keys(this.accessory.context.shown ?? {})) {
        if (key !== this.mainPart.key && !this.satellites.has(key)) {
          delete this.accessory.context.shown[key];
        }
      }
      await new Promise((resolve) => { setTimeout(resolve, waitMs); });
      if (this.stopped) {
        return names;
      }
      this.build();
      this.#show();
      return names;
    } finally {
      this.renumbering = false;
    }
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.graceTimer);
    this.shows.forEach((show) => show.stop?.());
    for (const [home, controller] of this.controllers ?? []) {
      try { home.removeController(controller); } catch { /* already gone with the accessory */ }
    }
    this.controllers = [];
    this.link.off('state', this.onState);
    this.link.off('online', this.onOnline);
    this.link.off('report', this.onReport);
  }
}
