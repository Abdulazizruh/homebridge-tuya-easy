/**
 * The link to one device on the home network (Tuya local protocol 3.1 to 3.5, through tuyapi).
 *
 * It stays connected, so a change made at the device or in the Tuya app shows in Apple Home at
 * once. When the link is lost it is opened again by itself, at the address the device last
 * announced: an IP address that changes is followed.
 */
import { EventEmitter } from 'node:events';
import TuyAPI from 'tuyapi';

/** The Tuya command a device uses for a report of its own (a change, or an amount of energy used). */
const STATUS_REPORT = 8;
const RETRY_STEPS_MS = [2_000, 5_000, 10_000, 30_000, 60_000];
const HASTEN_EVERY_MS = 10_000;
/**
 * How patient the link is. The library's own waits (5 s to connect, 2 s for the answer to a
 * keep-alive) suit a device with a good signal; one on a weak Wi-Fi answers late now and then,
 * and was dropped and reconnected for it, over and over. A late answer is waited for instead.
 * The keep-alive goes every 10 s, so its answer is waited for less than that.
 */
const CONNECT_WAIT_S = 15;
const ANSWER_WAIT_S = 8;
/** A command is not kept waiting that long: given up after this, so it can go another way. */
const COMMAND_WAIT_MS = 5_000;
/** A device announces itself every few seconds; silent for longer than this, it is not heard. */
const HEARD_LATELY_MS = 60_000;
/** Tried in turn when the device has not announced its version (for example across a VLAN). */
const VERSIONS = ['3.3', '3.4', '3.5', '3.1'];

export class DeviceLink extends EventEmitter {
  /**
   * @param {{id: string, key: string, host?: string|null, version?: string|null, name?: string,
   *   scanner?: import('./scan.js').LanScanner|null, log?: object, createDevice?: Function, retrySteps?: number[]}} options
   */
  constructor({ id, key, host = null, version = null, name = id, scanner = null, log = null, createDevice = null, retrySteps = RETRY_STEPS_MS, refresh = false, askMs = 0, commandWaitMs = COMMAND_WAIT_MS }) {
    super();
    this.commandWaitMs = commandWaitMs;
    this.id = id;
    this.key = key;
    this.host = host || null;
    this.version = version ? String(version) : null;
    this.name = name;
    this.scanner = scanner;
    this.log = log;
    this.createDevice = createDevice ?? ((options) => new TuyAPI(options));
    this.retrySteps = retrySteps;
    /** Ask the device for fresh power readings with every keep-alive (about every 10 s). */
    this.refresh = refresh;
    // Some values a device changes by itself without saying so (the time left on its timer):
    // when one of them is shown, the device is asked for its state this often.
    this.askMs = askMs;
    this.askTimer = null;
    this.state = {}; // data point -> last value
    this.online = false;
    this.address = null; // {ip, version} in use now
    this.device = null;
    this.failures = 0;
    this.versionTurn = 0;
    this.timer = null;
    this.stopped = true;
    this.opening = false;
    /** Why the device is not connected now, for the log and the settings page; null while it is. */
    this.problem = null;
    this.onSeen = (entry) => {
      // Announced at a new address while the link is down: opened again at once.
      if (entry.id === this.id && !this.online && !this.stopped) {
        this.#schedule(200);
      }
    };
  }

  start() {
    if (!this.stopped) {
      return;
    }
    this.stopped = false;
    this.scanner?.on('seen', this.onSeen);
    this.#schedule(0);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.scanner?.off('seen', this.onSeen);
    this.#close();
    this.#setOnline(false);
    this.endWait?.(); // a command waiting for the device is answered now
  }

  #schedule(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.#open().catch(() => {}); }, ms);
    this.timer.unref?.();
  }

  #close() {
    clearInterval(this.askTimer);
    this.askTimer = null;
    const dev = this.device;
    this.device = null;
    if (dev) {
      dev.removeAllListeners();
      dev.on('error', () => {});
      try { dev.disconnect(); } catch { /* already closed */ }
    }
  }

  #setOnline(online) {
    if (this.online !== online) {
      this.online = online;
      this.emit('online', online);
    }
  }

  /** Where to connect: what the device announced last, else what the settings say. */
  #target() {
    const seen = this.scanner?.get(this.id);
    const ip = seen?.ip ?? this.host;
    if (!ip) {
      return null;
    }
    const version = seen?.version ?? this.version ?? VERSIONS[this.versionTurn % VERSIONS.length];
    return { ip, version: String(version), announced: Boolean(seen?.version) || Boolean(this.version) };
  }

  async #open() {
    if (this.stopped || this.opening) {
      return;
    }
    const target = this.#target();
    if (!target) {
      // Not announced yet and no address in the settings: asked again shortly.
      this.problem = { kind: 'unheard' };
      this.#schedule(this.retrySteps[Math.min(this.failures, this.retrySteps.length - 1)]);
      this.failures += 1;
      return;
    }
    this.opening = true;
    this.#close();
    let dev;
    try {
      dev = this.createDevice({ id: this.id, key: this.key, ip: target.ip, version: target.version, issueGetOnConnect: true, issueRefreshOnConnect: this.refresh, issueRefreshOnPing: this.refresh });
    } catch (err) {
      this.opening = false;
      this.emit('fault', err);
      return; // a key of the wrong length: nothing to retry until the settings change
    }
    this.device = dev;
    if ('_connectTimeout' in dev) {
      dev._connectTimeout = CONNECT_WAIT_S;
    }
    if ('_responseTimeout' in dev) {
      dev._responseTimeout = ANSWER_WAIT_S;
    }
    dev.on('data', (data, command) => this.#onData(dev, data, command === STATUS_REPORT));
    dev.on('dp-refresh', (data) => this.#onData(dev, data, false));
    dev.on('error', (err) => { this.log?.debug?.(`[${this.name}] ${err?.message ?? err}`); });
    dev.on('disconnected', () => {
      if (this.device === dev) {
        this.problem ??= { kind: 'dropped', ip: target.ip, version: target.version };
        this.#lost();
      }
    });
    try {
      await dev.connect();
      if (this.device !== dev || this.stopped) {
        return;
      }
      // Small packets go at once, and a link that has died silently is noticed by the system.
      try {
        dev.client?.setNoDelay?.(true);
        dev.client?.setKeepAlive?.(true, 10_000);
      } catch { /* the socket is the library's; the link works without these */ }
      this.address = { ip: target.ip, version: target.version };
      this.failures = 0;
      this.problem = null;
      this.toldProblem = null; // back on the home network: a later problem is explained again
      this.#setOnline(true);
      this.emit('address', this.address);
      if (this.askMs > 0 && typeof dev.get === 'function') {
        this.askTimer = setInterval(() => {
          Promise.resolve().then(() => dev.get({ schema: true })).then((data) => this.#onData(dev, data, false)).catch(() => {});
        }, this.askMs);
        this.askTimer.unref?.();
      }
    } catch (err) {
      if (this.device === dev) {
        this.problem = { kind: 'refused', ip: target.ip, version: target.version, message: String(err?.message ?? err).slice(0, 160) };
        this.log?.debug?.(`[${this.name}] could not connect at ${target.ip} (protocol ${target.version}): ${err?.message ?? err}`);
        if (!target.announced) {
          this.versionTurn += 1;
        }
        this.#lost();
      }
    } finally {
      this.opening = false;
    }
  }

  #lost() {
    this.#close();
    this.#setOnline(false);
    if (this.stopped) {
      return;
    }
    const wait = this.retrySteps[Math.min(this.failures, this.retrySteps.length - 1)];
    this.failures += 1;
    this.emit('trouble', { failures: this.failures, problem: this.problem });
    this.#schedule(wait);
  }

  #onData(dev, data, own = false) {
    if (this.device !== dev || !data || typeof data !== 'object' || !data.dps || typeof data.dps !== 'object') {
      return;
    }
    // What the device says of its own accord (not its answer to a question): an amount of energy
    // used is sent once this way, while an answer repeats the last amount every time it is asked.
    if (own) {
      this.emit('report', data.dps, Number.isFinite(Number(data.t)) ? Number(data.t) : null);
    }
    const changed = {};
    for (const [dp, value] of Object.entries(data.dps)) {
      if (this.state[dp] !== value) {
        this.state[dp] = value;
        changed[dp] = value;
      }
    }
    this.emit('state', this.state, changed);
  }

  /**
   * Whether the device still announces itself, which tells two causes apart: a device that is
   * heard but does not accept the connection is busy or stuck; one that is not heard is cut off
   * from this computer, whatever the router lists.
   */
  #heardText() {
    const at = this.scanner?.get(this.id)?.at;
    if (!Number.isFinite(at)) {
      return '';
    }
    const ago = Date.now() - at;
    if (ago <= HEARD_LATELY_MS) {
      // Its announcements arrive here, yet nothing sent to it is answered. That narrows the cause
      // but does not name it: the log lists what it may be and what to try, without claiming one.
      if (/EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|timed out|timeout/i.test(this.problem?.message ?? '')) {
        return '. It still announces itself, so it is powered and on the Wi-Fi: what it sends arrives here, but what is sent to it gets no answer. Possible causes, none of them certain from here: the Wi-Fi no longer passes traffic to it (after it moved between access points, for example), the device is busy or stuck, or something between this computer and the device blocks the connection. Things to try: reconnect the device from the router, or switch it off and on';
      }
      return '. It still announces itself, so it is powered and on the Wi-Fi, but it turns the connection away: a Tuya device accepts very few local connections, and another plugin or app that talks to it on the home network (a second Tuya plugin, Home Assistant) can hold them. Switching the device off and on frees it';
    }
    return `. It has not announced itself for ${Math.max(1, Math.round(ago / 60_000))} min: this computer does not hear it at all, even if the router lists it as connected (the Wi-Fi keeps its devices apart from this computer, or the access point stopped passing its traffic)`;
  }

  /**
   * The problem for the log, said in full once: the same problem met again before the device has
   * been back on the home network is said in a few words, since the explanation is already there.
   */
  problemNote() {
    const p = this.problem;
    if (!p) {
      return '';
    }
    const key = `${p.kind}|${p.ip ?? ''}|${p.version ?? ''}|${p.kind === 'refused' ? this.#plain(p.message) ?? p.message : ''}`;
    if (this.toldProblem === key) {
      return this.problemText({ brief: true });
    }
    this.toldProblem = key;
    return this.problemText();
  }

  #plain(message) {
    return /EHOSTUNREACH|ENETUNREACH/.test(message) ? 'this computer cannot reach that address at all'
      : /ECONNREFUSED/.test(message) ? 'the device refused the connection'
        : /ETIMEDOUT|timed out|timeout/i.test(message) ? 'the device did not answer in time' : null;
  }

  /** The problem in a sentence, for the log; `brief` leaves out the explanation and the advice. */
  problemText({ brief = false } = {}) {
    const p = this.problem;
    if (!p) {
      return '';
    }
    if (brief) {
      return p.kind === 'unheard' ? 'it has not announced itself on this network'
        : p.kind === 'refused' ? `no connection at ${p.ip} (protocol ${p.version}): ${this.#plain(p.message) ?? p.message}`
          : `the connection at ${p.ip} (protocol ${p.version}) was closed by the device`;
    }
    if (p.kind === 'unheard') {
      return 'it has not announced itself on this network (is it on the same network as Homebridge?)';
    }
    if (p.kind === 'refused') {
      const plain = /EHOSTUNREACH|ENETUNREACH/.test(p.message) ? 'this computer cannot reach that address at all: the device is not answering on the network (asleep, isolated by the Wi-Fi, or blocked)'
        : /ECONNREFUSED/.test(p.message) ? 'the device refused the connection'
          : /ETIMEDOUT|timed out|timeout/i.test(p.message) ? 'the device did not answer in time' : null;
      return `found at ${p.ip} (protocol ${p.version}) but the connection failed: ${plain ? `${plain} (${p.message})` : p.message}${this.#heardText()}`;
    }
    return `the connection at ${p.ip} (protocol ${p.version}) was closed by the device`;
  }

  /**
   * Resolves true once the device is reachable, false after `ms`. A device that dropped a moment
   * ago is tried again at once (not more than once in ten seconds), so a command sent during a
   * short loss is carried out rather than refused.
   */
  waitOnline(ms) {
    if (this.online) {
      return Promise.resolve(true);
    }
    if (this.stopped) {
      return Promise.resolve(false);
    }
    const now = Date.now();
    if (!this.opening && now - (this.hastened ?? 0) > HASTEN_EVERY_MS) {
      this.hastened = now;
      this.#schedule(0);
    }
    this.waiting ??= new Promise((resolve) => {
      const done = (value) => {
        clearTimeout(timer);
        this.off('online', heard);
        this.waiting = null;
        resolve(value);
      };
      const heard = (online) => { if (online) { done(true); } };
      const timer = setTimeout(() => done(false), ms);
      this.on('online', heard);
      this.endWait = () => done(false);
    });
    return this.waiting;
  }

  /**
   * Send data points to the device. Rejects when the device is not reachable or does not answer.
   * `still(dp)`, when given, says whether this is still the newest command for a data point: an
   * answer that comes after a newer command is not shown over it.
   */
  async set(dps, { still = () => true } = {}) {
    const dev = this.device;
    if (!dev || !this.online) {
      throw new Error('The device is not reachable.');
    }
    const data = Object.fromEntries(Object.entries(dps).map(([dp, value]) => [String(dp), value]));
    const sending = Promise.resolve().then(() => dev.set({ multiple: true, data }));
    sending.catch(() => {}); // given up below: its late failure is not left unhandled
    let timer;
    try {
      await Promise.race([sending, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('The device did not answer the command in time.')), this.commandWaitMs);
      })]);
    } finally {
      clearTimeout(timer);
    }
    // Shown at once; the device's own report follows and wins.
    const changed = {};
    for (const [dp, value] of Object.entries(data)) {
      if (still(dp) && this.state[dp] !== value) {
        this.state[dp] = value;
        changed[dp] = value;
      }
    }
    if (Object.keys(changed).length) {
      this.emit('state', this.state, changed);
    }
  }
}
