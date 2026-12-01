/**
 * One device as the accessory sees it: its function codes, whichever way they travel.
 *
 * On the home network a value goes by data point number (deviceLink.js); through the cloud it
 * goes by function code (cloudHub.js). The channel keeps one state by code, sends each command the
 * best way open at that moment, and says whether the device is reachable at all.
 *
 *   local   only the home network
 *   hybrid  the home network first; the cloud when the device cannot be reached there
 *   cloud   only the cloud
 */
import { EventEmitter } from 'node:events';

export class DeviceChannel extends EventEmitter {
  /**
   * @param {{id: string, name?: string, mode?: 'local'|'hybrid'|'cloud', dps: Record<string, number|null>,
   *   local?: import('./deviceLink.js').DeviceLink|null, hub?: import('./cloudHub.js').CloudHub|null}} options
   */
  constructor({ id, name = id, mode = 'local', dps, local = null, hub = null }) {
    super();
    this.id = id;
    this.name = name;
    this.mode = mode;
    this.dps = dps;
    this.codeOf = new Map(Object.entries(dps).filter(([, dp]) => Number.isFinite(dp)).map(([code, dp]) => [String(dp), code]));
    this.local = mode === 'cloud' ? null : local;
    this.hub = mode === 'local' ? null : hub;
    this.state = {}; // function code -> last value
    this.online = false;
    this.via = null; // 'local' | 'cloud' | null
    this.started = false;

    this.onLocalState = (state, changed) => this.#take(this.#codes(changed));
    this.onLocalReport = (dps) => this.emit('report', this.#codes(dps));
    this.onLocalOnline = () => this.#reach();
    this.onHubReport = (id, items) => {
      if (id !== this.id) {
        return;
      }
      const codes = {};
      for (const item of items) {
        const code = item.code ?? this.codeOf.get(String(item.dpId));
        if (code) {
          codes[code] = item.value;
        }
      }
      this.#take(codes);
      // Heard on the home network too while that link is up: an amount of energy is counted once.
      if (!this.local?.online && items.own !== false) {
        this.emit('report', codes);
      }
    };
    this.onHubChange = (id) => {
      if (id === undefined || id === this.id) {
        this.#reach();
      }
    };
  }

  start() {
    if (this.started) {
      return;
    }
    this.started = true;
    if (this.local) {
      this.local.on('state', this.onLocalState);
      this.local.on('report', this.onLocalReport);
      this.local.on('online', this.onLocalOnline);
      this.local.start();
    }
    if (this.hub) {
      this.hub.on('report', this.onHubReport);
      this.hub.on('online', this.onHubChange);
      this.hub.on('ready', this.onHubChange);
    }
    this.#reach();
  }

  stop() {
    this.started = false;
    if (this.local) {
      this.local.off('state', this.onLocalState);
      this.local.off('report', this.onLocalReport);
      this.local.off('online', this.onLocalOnline);
      this.local.stop();
    }
    if (this.hub) {
      this.hub.off('report', this.onHubReport);
      this.hub.off('online', this.onHubChange);
      this.hub.off('ready', this.onHubChange);
    }
    this.#reach();
  }

  /** Data points → function codes; a data point no part uses is left out. */
  #codes(dps) {
    const out = {};
    for (const [dp, value] of Object.entries(dps ?? {})) {
      const code = this.codeOf.get(String(dp));
      if (code) {
        out[code] = value;
      }
    }
    return out;
  }

  #take(codes) {
    const changed = {};
    for (const [code, value] of Object.entries(codes)) {
      if (this.state[code] !== value) {
        this.state[code] = value;
        changed[code] = value;
      }
    }
    if (Object.keys(changed).length) {
      this.emit('state', this.state, changed);
    }
  }

  #cloudUp() {
    return Boolean(this.started && this.hub?.ready && this.hub.isOnline(this.id));
  }

  #reach() {
    const local = Boolean(this.started && this.local?.online);
    const via = local ? 'local' : this.#cloudUp() ? 'cloud' : null;
    const online = via !== null;
    const moved = via !== this.via;
    this.via = via;
    if (online !== this.online) {
      this.online = online;
      this.emit('online', online);
    } else if (moved && online) {
      this.emit('via', via);
    }
  }

  /** Why the device is not reachable, in a sentence for the log. */
  problemText() {
    const local = this.local?.problemText?.() ?? '';
    if (!this.hub) {
      return local;
    }
    const cloud = !this.hub.ready ? `the cloud is not connected${this.hub.problem ? ` (${this.hub.problem})` : ''}` : 'the cloud says the device is offline';
    return local ? `${local}; ${cloud}` : cloud;
  }

  get problem() {
    return this.online ? null : (this.local?.problem ?? (this.hub ? { kind: 'cloud', message: this.hub.problem ?? null } : null));
  }

  /**
   * Send function codes to the device. A value that differs between the two ways (a light's
   * colour) is given as {local, cloud}. Rejects when the device cannot be reached either way.
   */
  async set(codes) {
    const pick = (value, way) => (value && typeof value === 'object' && 'local' in value && 'cloud' in value ? value[way] : value);
    const entries = Object.entries(codes);
    const localOk = this.local?.online && entries.every(([code]) => Number.isFinite(this.dps[code]));
    if (localOk) {
      await this.local.set(Object.fromEntries(entries.map(([code, value]) => [this.dps[code], pick(value, 'local')])));
      return;
    }
    if (!this.#cloudUp()) {
      throw new Error(this.hub ? 'The device is not reachable on the home network or through the cloud.' : 'The device is not reachable.');
    }
    const commands = entries.map(([code, value]) => ({ code, value: pick(value, 'cloud') }));
    await this.hub.send(this.id, commands);
    // Shown at once; the device's own report follows and wins.
    this.#take(Object.fromEntries(commands.map((c) => [c.code, c.value])));
  }
}
