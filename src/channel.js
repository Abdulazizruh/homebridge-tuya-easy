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

/**
 * A device that can be reached at home is given this long to answer there before the cloud is
 * said to carry it: a start, or a link dropped for a moment, does not show as a move to the cloud.
 * Commands do not wait: one sent meanwhile goes through the cloud at once.
 */
export const CLOUD_HOLD_MS = 5000;
/** How long a command waits for a device that dropped a moment ago. Apple Home gives a command about ten seconds. */
export const COMMAND_WAIT_MS = 6_000;

/** When a report was made, as the device or the cloud stamped it, in milliseconds; null when it carries no time. */
function deviceTime(t) {
  const n = Number(t);
  if (t === null || t === undefined || !Number.isFinite(n) || n <= 0) {
    return null;
  }
  return n < 1e11 ? n * 1000 : n; // seconds on the home network, milliseconds from the cloud
}

export class DeviceChannel extends EventEmitter {
  /**
   * @param {{id: string, name?: string, mode?: 'local'|'hybrid'|'cloud', dps: Record<string, number|null>,
   *   local?: import('./deviceLink.js').DeviceLink|null, hub?: import('./cloudHub.js').CloudHub|null, holdMs?: number}} options
   */
  constructor({ id, name = id, mode = 'local', dps, local = null, hub = null, holdMs = CLOUD_HOLD_MS }) {
    super();
    this.id = id;
    this.name = name;
    this.mode = mode;
    this.dps = dps;
    this.codeOf = new Map(Object.entries(dps).filter(([, dp]) => Number.isFinite(dp)).map(([code, dp]) => [String(dp), code]));
    this.more = {}; // see knowAlso(); empty in Homebridge
    this.local = mode === 'cloud' ? null : local;
    this.hub = mode === 'local' ? null : hub;
    this.state = {}; // function code -> last value
    // Each command is numbered per function code: a command that a newer one for the same code has
    // overtaken is never sent again through the cloud, nor shown (see set()).
    this.sent = 0;
    this.latest = {}; // function code -> number of the newest command for it
    // True once the device or the cloud has given values in this run: until then nothing is
    // answered from the values kept from when the devices were brought (deviceAccessory.js).
    this.heard = false;
    this.online = false;
    this.via = null; // 'local' | 'cloud' | null
    this.started = false;
    this.holdMs = holdMs;
    this.holdTimer = null;
    this.holdUntil = 0;

    this.onLocalState = (state, changed) => this.#take(this.#codes(changed));
    this.onLocalReport = (dps, t) => this.emit('report', this.#codes(dps), 'local', deviceTime(t));
    this.onLocalOnline = () => this.#reach();
    this.onHubReport = (id, items) => {
      if (id !== this.id) {
        return;
      }
      const codes = {};
      let t = null;
      for (const item of items) {
        const code = item.code ?? this.codeOf.get(String(item.dpId));
        if (code) {
          codes[code] = item.value;
          t ??= item.t ?? null;
        }
      }
      // The home network says first and last: while that link is up, what the cloud says about a
      // value the device also reports at home is not taken (it can be older), only what the cloud
      // alone knows. An amount of energy is counted once for the same reason.
      const atHome = Boolean(this.local?.online);
      this.#take(atHome ? Object.fromEntries(Object.entries(codes).filter(([code]) => !Number.isFinite(this.dps[code]))) : codes);
      if (!atHome && items.own !== false) {
        this.emit('report', codes, 'cloud', deviceTime(t));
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
      // Opened again (a name or an option saved): start from the last values the cloud gave, and
      // ask the cloud for the present ones, so nothing old from when the devices were brought shows.
      const last = this.hub.lastOf?.(this.id) ?? [];
      if (last.length) {
        const items = [...last];
        items.own = false;
        this.onHubReport(this.id, items);
      }
      if (this.hub.ready && this.hub.refreshDevice) {
        this.hub.refreshDevice(this.id).catch(() => {});
      }
    }
    this.#reach();
  }

  stop() {
    this.started = false;
    clearTimeout(this.holdTimer);
    this.holdUntil = 0;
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

  /**
   * Data points of the device's own settings that no part uses (its child lock, what it does when
   * power returns), for a desktop app's controls (hostControl.js). They are not followed as part of
   * the state; they can be read with value() and sent with set(), on the same link.
   */
  knowAlso(dps) {
    this.more = Object.fromEntries(Object.entries(dps ?? {}).filter(([code, dp]) => Number.isFinite(dp) && !Number.isFinite(this.dps[code])));
  }

  /**
   * Data points the device sends on the home network that its account does not list (a star
   * projector's lasers, say), by number, with a text given by its length only. For the support
   * report: what to map for a kind the account describes only in part.
   */
  unlisted() {
    const listed = new Set([...this.codeOf.keys(), ...Object.values(this.more).map(String)]);
    const out = {};
    for (const [dp, value] of Object.entries(this.local?.state ?? {})) {
      if (!listed.has(String(dp))) {
        out[dp] = typeof value === 'string' ? `text(${value.length})` : (typeof value === 'object' && value !== null ? typeof value : value);
      }
    }
    return out;
  }

  /** The data point of a function code on the home network: a part's, else one of the device's settings. */
  #dpOf(code) {
    return Number.isFinite(this.dps[code]) ? this.dps[code] : this.more[code];
  }

  /**
   * The last value known for a function code, without asking the device: what the home network
   * said last, or the cloud; undefined when neither has said it yet.
   */
  value(code) {
    const dp = this.more[code];
    if (Number.isFinite(dp) && this.local && String(dp) in this.local.state) {
      return this.local.state[String(dp)];
    }
    return this.state[code];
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
    if (Object.keys(codes).length) {
      this.heard = true;
    }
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
    const candidate = local ? 'local' : this.#cloudUp() ? 'cloud' : null;
    let via = candidate;
    clearTimeout(this.holdTimer);
    if (candidate === 'cloud' && this.local && this.via !== 'cloud' && this.holdMs > 0) {
      const now = Date.now();
      this.holdUntil ||= now + this.holdMs;
      if (now < this.holdUntil) {
        this.holdTimer = setTimeout(() => this.#reach(), this.holdUntil - now + 5);
        this.holdTimer.unref?.();
        via = this.via; // as it was, until the home network has had its moment
      }
    }
    if (via === candidate) {
      this.holdUntil = 0;
    }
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
  problemText({ note = false } = {}) {
    const local = (note ? this.local?.problemNote?.() : null) ?? this.local?.problemText?.() ?? '';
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
    const number = ++this.sent;
    for (const code of Object.keys(codes)) {
      this.latest[code] = number;
    }
    // Only the codes this command is still the newest for: a later "off" is never undone by an
    // earlier "on" that comes late or is sent again through the cloud.
    const current = (list) => list.filter(([code]) => this.latest[code] === number);
    let entries = Object.entries(codes);
    // A short loss on the home network with no cloud to fall back on: the command waits a few
    // seconds for the device to come back rather than being refused at once.
    if (this.local && !this.local.online && !this.#cloudUp()) {
      await this.local.waitOnline?.(COMMAND_WAIT_MS);
      entries = current(entries);
      if (!entries.length) {
        return;
      }
    }
    const localOk = this.local?.online && entries.every(([code]) => Number.isFinite(this.#dpOf(code)));
    if (localOk) {
      try {
        const codeAt = new Map(entries.map(([code]) => [String(this.#dpOf(code)), code]));
        await this.local.set(Object.fromEntries(entries.map(([code, value]) => [this.#dpOf(code), pick(value, 'local')])), {
          still: (dp) => this.latest[codeAt.get(String(dp))] === number,
        });
        return;
      } catch (err) {
        // The home network looked open but the command did not go through. With the cloud as a
        // fallback it is sent that way now, in the same breath. Every command is a value to hold
        // (on, off, a level), never "the other way round", so sending it twice changes nothing,
        // unless a newer command for the same code came meanwhile: that one decides, and the
        // older one is left out.
        if (!this.#cloudUp()) {
          throw err;
        }
        entries = current(entries);
        if (!entries.length) {
          return;
        }
      }
    }
    if (!this.#cloudUp()) {
      throw new Error(this.hub ? 'The device is not reachable on the home network or through the cloud.' : 'The device is not reachable.');
    }
    const commands = entries.map(([code, value]) => ({ code, value: pick(value, 'cloud') }));
    await this.hub.send(this.id, commands);
    // Shown at once, unless a newer command came while this one went; the device's own report follows and wins.
    this.#take(Object.fromEntries(current(commands.map((c) => [c.code, c.value]))));
  }
}
