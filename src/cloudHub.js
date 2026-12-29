/**
 * The cloud side of a linked account, shared by every device of the bridge: used only when the
 * owner chose "local first, cloud as a fallback" or "cloud only".
 *
 * It reads each device's state once at start, then listens to Tuya's message service (MQTT) for
 * changes, as Home Assistant's Tuya integration does. If that service cannot be reached the state
 * is asked for every half minute instead, so a device still follows, only slower.
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import mqtt from 'mqtt';

const POLL_MS = 30_000;
const RETRY_STEPS_MS = [2_000, 5_000, 15_000, 60_000];
const DEVICE_REPORT = 4;
const OTHER = 20;

export class CloudHub extends EventEmitter {
  /**
   * @param {{cloud: import('./tuyaCloud.js').TuyaCloud, devices: {id: string, local: boolean}[], log?: object,
   *   connect?: Function, pollMs?: number}} options
   */
  constructor({ cloud, devices, log = null, connect = null, pollMs = POLL_MS }) {
    super();
    this.setMaxListeners(0);
    this.cloud = cloud;
    this.devices = devices;
    this.log = log;
    this.connect = connect ?? ((url, options) => mqtt.connect(url, options));
    this.pollMs = pollMs;
    this.ready = false; // the cloud answered: state is known and commands can be sent
    this.problem = null;
    this.onlineById = new Map();
    // The last value of each function, by device, as the cloud last gave it: a device opened again
    // (a name or an option saved in the settings) starts from these, not from an empty state.
    this.lastById = new Map();
    this.client = null;
    this.live = false; // changes arrive by themselves (MQTT connected)
    this.failures = 0;
    this.timers = new Set();
    this.stopped = true;
    this.renewTimer = null; // one at a time: a reconnection replaces it
    // Each start is a run of its own. An answer that arrives after a stop, or after the next
    // start, belongs to a run that is over and is dropped: it opens nothing and changes nothing.
    this.run = 0;
  }

  isOnline(id) {
    return this.onlineById.get(id) === true;
  }

  /** The last values the cloud gave for one device, as report items (an empty list when none came yet). */
  lastOf(id) {
    return [...(this.lastById.get(id)?.values() ?? [])];
  }

  #remember(id, items) {
    const last = this.lastById.get(id) ?? new Map();
    for (const item of items) {
      last.set('code' in item && item.code !== undefined ? `c:${item.code}` : `d:${item.dpId}`, { ...item });
    }
    this.lastById.set(id, last);
  }

  /** Ask the cloud for one device's present state: when that device is opened again. */
  async refreshDevice(id) {
    const run = this.run;
    const [dev] = await this.cloud.status([id]);
    if (!dev || run !== this.run || this.stopped) {
      return;
    }
    const before = this.onlineById.get(dev.id);
    this.onlineById.set(dev.id, dev.online);
    const items = Object.entries(dev.status).map(([code, value]) => ({ code, value }));
    items.own = false;
    this.#remember(dev.id, items);
    this.emit('report', dev.id, items);
    if (before !== dev.online) {
      this.emit('online', dev.id);
    }
  }

  async start() {
    this.stopped = false;
    this.run += 1;
    // Set going before the first answer: a start without internet is tried again by itself.
    const poll = setInterval(() => {
      // Asked for only while changes do not arrive by themselves.
      if (!this.live) {
        this.refresh().catch(() => {});
      }
    }, this.pollMs);
    poll.unref?.();
    this.timers.add(poll);
    this.#listen().catch(() => {});
    await this.refresh();
  }

  stop() {
    this.stopped = true;
    this.run += 1;
    for (const timer of this.timers) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    this.timers.clear();
    clearTimeout(this.renewTimer);
    this.renewTimer = null;
    this.#hangUp();
    this.#setReady(false);
  }

  #setReady(ready, problem = null) {
    this.problem = ready ? null : problem;
    if (this.ready !== ready) {
      this.ready = ready;
      this.emit('ready', undefined);
    }
  }

  /** Ask the cloud for the state of every device. */
  async refresh() {
    const run = this.run;
    try {
      const list = await this.cloud.status(this.devices.map((d) => d.id));
      if (run !== this.run || this.stopped) {
        return;
      }
      for (const dev of list) {
        const before = this.onlineById.get(dev.id);
        this.onlineById.set(dev.id, dev.online);
        // An answer to a question, not the device's own report: an amount of energy is not counted from it.
        const items = Object.entries(dev.status).map(([code, value]) => ({ code, value }));
        items.own = false;
        this.#remember(dev.id, items);
        this.emit('report', dev.id, items);
        if (before !== dev.online) {
          this.emit('online', dev.id);
        }
      }
      this.#setReady(true);
    } catch (err) {
      if (run !== this.run || this.stopped) {
        return;
      }
      this.log?.debug?.(`Cloud state: ${err.message}`);
      this.#setReady(false, err.message);
      throw err;
    }
  }

  async send(id, commands) {
    await this.cloud.commands(id, commands);
  }

  #hangUp() {
    const client = this.client;
    this.client = null;
    this.live = false;
    if (client) {
      client.removeAllListeners();
      client.on('error', () => {});
      try { client.end(true); } catch { /* already closed */ }
    }
  }

  #again() {
    if (this.stopped) {
      return;
    }
    const wait = RETRY_STEPS_MS[Math.min(this.failures, RETRY_STEPS_MS.length - 1)];
    this.failures += 1;
    const timer = setTimeout(() => { this.timers.delete(timer); this.#listen().catch(() => {}); }, wait);
    timer.unref?.();
    this.timers.add(timer);
  }

  /** Connect to Tuya's message service with fresh credentials; they last about two hours. */
  async #listen() {
    if (this.stopped) {
      return;
    }
    const run = this.run;
    clearTimeout(this.renewTimer);
    this.renewTimer = null;
    this.#hangUp();
    let config;
    let homes;
    try {
      config = await this.cloud.messageConfig(`homebridge-tuya-easy.${crypto.randomUUID()}`);
      homes = await this.cloud.homes();
    } catch (err) {
      if (run === this.run && !this.stopped) {
        this.log?.debug?.(`Cloud messages: ${err.message}`);
        this.#again();
      }
      return;
    }
    if (run !== this.run || this.stopped) {
      return; // stopped, or started anew, while the cloud was answering
    }
    const client = this.connect(config.url.replace(/^ssl:/, 'mqtts:').replace(/^tcp:/, 'mqtt:'), {
      clientId: config.clientId, username: config.username, password: config.password, reconnectPeriod: 0, connectTimeout: 15_000,
    });
    this.client = client;
    client.on('connect', () => {
      if (this.client !== client) {
        return;
      }
      const topics = homes.map((h) => config.ownerTopic.replace('{ownerId}', h.id));
      for (const d of this.devices) {
        topics.push(`${config.deviceTopic.replace('{devId}', d.id)}${d.local ? '/pen' : '/sta'}`);
      }
      // Changes are counted on only once every subscription was accepted; until then, and if one
      // is refused, the state keeps being asked for.
      let waiting = Math.ceil(topics.length / 20);
      const done = (err, granted) => {
        if (this.client !== client) {
          return;
        }
        if (err || (Array.isArray(granted) && granted.some((g) => g.qos === 128))) {
          this.log?.debug?.(`Cloud messages: subscription refused${err ? ` (${err.message})` : ''}`);
          this.#hangUp();
          this.#again();
          return;
        }
        waiting -= 1;
        if (waiting <= 0) {
          this.live = true;
          this.failures = 0;
          // What changed while nothing was heard.
          this.refresh().catch(() => {});
        }
      };
      if (!topics.length) {
        done(null, []);
      }
      for (let i = 0; i < topics.length; i += 20) {
        client.subscribe(topics.slice(i, i + 20), { qos: 0 }, done);
      }
    });
    client.on('message', (topic, payload) => {
      if (this.client === client) {
        this.#message(payload);
      }
    });
    client.on('error', (err) => { this.log?.debug?.(`Cloud messages: ${err.message}`); });
    client.on('close', () => {
      if (this.client === client) {
        this.#hangUp();
        this.#again();
      }
    });
    // Renewed a minute before the credentials end.
    clearTimeout(this.renewTimer);
    this.renewTimer = setTimeout(() => { this.#listen().catch(() => {}); }, Math.max(60, (config.expireTime || 7200) - 60) * 1000);
    this.renewTimer.unref?.();
  }

  #message(payload) {
    let msg;
    try {
      msg = JSON.parse(payload.toString('utf8'));
    } catch {
      return;
    }
    const data = msg?.data ?? {};
    if (msg.protocol === DEVICE_REPORT && data.devId && Array.isArray(data.status)) {
      const items = data.status.filter((s) => s && 'value' in s && ('code' in s || 'dpId' in s));
      this.#remember(data.devId, items);
      this.emit('report', data.devId, items);
    } else if (msg.protocol === OTHER && data.bizData?.devId && (data.bizCode === 'online' || data.bizCode === 'offline')) {
      this.onlineById.set(data.bizData.devId, data.bizCode === 'online');
      this.emit('online', data.bizData.devId);
    }
  }
}
