import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '..');

const apiModule = await import(pathToFileURL(path.join(root, 'node_modules/homebridge/dist/api.js')).href);
const userModule = await import(pathToFileURL(path.join(root, 'node_modules/homebridge/dist/user.js')).href);

export function tmpDir(prefix = 'te-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** A real Homebridge API object (real HAP services), with registrations recorded. */
export function makeApi(storagePath = tmpDir()) {
  const api = new apiModule.HomebridgeAPI();
  // Homebridge's User path is process-global; give each test its own.
  Object.defineProperty(api, 'user', { value: { storagePath: () => storagePath, User: userModule.User } });
  api.registered = [];
  api.unregistered = [];
  api.registerPlatformAccessories = (plugin, platform, list) => api.registered.push(...list.map((a) => ({ plugin, platform, accessory: a })));
  api.unregisterPlatformAccessories = (plugin, platform, list) => api.unregistered.push(...list);
  api.updatePlatformAccessories = () => {};
  return api;
}

export const quietLog = Object.assign(() => {}, {
  lines: [],
  debug() {}, info(m) { quietLog.lines.push(['info', m]); }, warn(m) { quietLog.lines.push(['warn', m]); },
  error(m) { quietLog.lines.push(['error', m]); }, success() {},
});

/** A Tuya device as tuyapi presents one: connects, reports its data points, accepts writes. */
export class FakeTuya extends EventEmitter {
  static made = [];

  constructor(options, { dps = { 1: false }, reachable = true, quiet = false } = {}) {
    super();
    this.options = options;
    this.dps = { ...dps };
    this.reachable = reachable;
    this.quiet = quiet; // connects, but sends its values only when answer() is called
    this.sent = [];
    this.connected = false;
    FakeTuya.made.push(this);
  }

  async connect() {
    if (!this.reachable) {
      throw new Error('connection timed out');
    }
    this.connected = true;
    this.emit('connected');
    if (!this.quiet) {
      queueMicrotask(() => this.emit('data', { dps: { ...this.dps } }, 10));
    }
    return true;
  }

  /** Asked for its state: every data point as it is now. */
  async get() {
    return { dps: { ...this.dps } };
  }

  async set({ data }) {
    this.sent.push(data);
    Object.assign(this.dps, data);
    queueMicrotask(() => this.emit('data', { dps: { ...data } }, 7));
    return { dps: data };
  }

  /** A change made at the device itself. */
  press(dps) {
    Object.assign(this.dps, dps);
    this.emit('data', { dps }, 8);
  }

  /** The device's answer to a question: everything it holds, the last energy amount included. */
  answer() {
    this.emit('data', { dps: { ...this.dps } }, 10);
  }

  drop() {
    this.connected = false;
    this.emit('disconnected');
  }

  disconnect() {
    this.connected = false;
  }
}

/** A scanner that has heard what the test says it heard. */
export class FakeScanner extends EventEmitter {
  constructor(seen = {}) {
    super();
    this.seen = new Map(Object.entries(seen));
  }

  start() {}
  stop() {}
  get(id) { return this.seen.get(id) ?? null; }
  hear(entry) { this.seen.set(entry.id, entry); this.emit('seen', entry, null); }
}

export async function waitFor(check, timeoutMs = 4000, stepMs = 20) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    // A check that reads something not there yet (the Matter server still registering on a slow
    // runner) is "not yet", not a failure; its error is shown only if time runs out.
    let value;
    let error;
    try {
      value = await check();
    } catch (err) {
      error = err;
    }
    if (value) {
      return value;
    }
    if (Date.now() > end) {
      throw error ?? new Error('waitFor: condition not met in time');
    }
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

/** Records as the account gives them, for the kinds of device this version covers. */
export const records = {
  plug: {
    id: 'plug0000000000000001', name: 'Kitchen Boiler', localKey: '0123456789abcdef', category: 'cz', productName: 'Smart Plug', sub: false,
    functions: { switch_1: { type: 'Boolean', values: '{}' }, countdown_1: { type: 'Integer', values: '{"min":0,"max":86400}' } },
    statusRange: { switch_1: { type: 'Boolean', values: '{}' }, cur_power: { type: 'Integer', values: '{"unit":"W","min":0,"max":50000,"scale":1,"step":1}' } },
    dpMap: { switch_1: { dp: 1, local: true }, countdown_1: { dp: 9, local: true }, cur_power: { dp: 19, local: true } },
    status: { switch_1: false },
  },
  toaster: {
    id: 'plug0000000000000002', name: 'Kitchen Toaster', localKey: 'fedcba9876543210', category: 'cz', productName: 'Wall Socket USB', sub: false,
    functions: { switch_1: { type: 'Boolean', values: '{}' }, switch_usb1: { type: 'Boolean', values: '{}' } },
    statusRange: {},
    dpMap: { switch_1: { dp: 1, local: true }, switch_usb1: { dp: 7, local: true } },
    status: { switch_1: false, switch_usb1: false },
  },
  dimmer: {
    id: 'dimm0000000000000003', name: 'Down Light', localKey: 'aaaabbbbccccdddd', category: 'tgq', productName: 'Dimmer', sub: false,
    functions: { switch_led_1: { type: 'Boolean', values: '{}' }, bright_value_1: { type: 'Integer', values: '{"min":10,"max":1000,"scale":0,"step":1}' } },
    statusRange: {},
    dpMap: { switch_led_1: { dp: 1, local: true }, bright_value_1: { dp: 2, local: true } },
    status: { switch_led_1: true, bright_value_1: 350 },
  },
  sensor: {
    id: 'sens0000000000000004', name: 'Door Sensor', localKey: 'aaaabbbbccccdddd', category: 'mcs', productName: 'Door Sensor', sub: true,
    functions: {}, statusRange: { doorcontact_state: { type: 'Boolean', values: '{}' } }, dpMap: { doorcontact_state: { dp: 1, local: true } }, status: { doorcontact_state: false },
  },
};

/** A plug that also has the app's "Inching" (auto-off) setting: on, 60 minutes. */
records.boiler = {
  ...records.plug, id: 'plug0000000000000005', name: 'Office Boiler',
  functions: { ...records.plug.functions, switch_inching: { type: 'String', values: '{}' } },
  dpMap: { ...records.plug.dpMap, switch_inching: { dp: 44, local: true } },
  status: { switch_1: false, switch_inching: Buffer.from([1, 0x0e, 0x10]).toString('base64') },
};

records.camera = { id: 'cam00000000000000008', name: 'Camera', localKey: 'aaaabbbbccccdddd', category: 'sp', productName: 'Camera', sub: false, functions: { basic_flip: { type: 'Boolean', values: '{}' } }, statusRange: {}, dpMap: { basic_flip: { dp: 103, local: true } }, status: {} };

/** Kinds added in 0.2, each as Tuya's standard functions describe it. */
const fn = (type, values = {}) => ({ type, values: JSON.stringify(values) });
const map = (pairs) => Object.fromEntries(Object.entries(pairs).map(([code, dp]) => [code, { dp, local: true }]));
records.ac = {
  id: 'ac000000000000000009', name: 'Guest AC', localKey: 'aaaabbbbccccdddd', category: 'kt', productName: 'Air Conditioner', sub: false,
  functions: { switch: fn('Boolean'), mode: fn('Enum', { range: ['auto', 'cold', 'hot', 'wet', 'wind'] }), temp_set: fn('Integer', { min: 160, max: 300, scale: 1, step: 5 }), fan_speed_enum: fn('Enum', { range: ['low', 'mid', 'high'] }), switch_vertical: fn('Boolean') },
  statusRange: { temp_current: fn('Integer', { min: -100, max: 500, scale: 1 }) },
  dpMap: map({ switch: 1, temp_set: 2, temp_current: 3, mode: 4, fan_speed_enum: 5, switch_vertical: 6 }),
  status: { switch: true, mode: 'cold', temp_set: 240, temp_current: 265, fan_speed_enum: 'mid', switch_vertical: false },
};
records.fan = {
  id: 'fan00000000000000010', name: 'Ceiling Fan', localKey: 'aaaabbbbccccdddd', category: 'fs', productName: 'Fan', sub: false,
  functions: { switch: fn('Boolean'), fan_speed_percent: fn('Integer', { min: 1, max: 100, scale: 0, step: 1 }), switch_horizontal: fn('Boolean'), fan_direction: fn('Enum', { range: ['forward', 'reverse'] }) },
  statusRange: {}, dpMap: map({ switch: 1, fan_speed_percent: 3, switch_horizontal: 5, fan_direction: 8 }),
  status: { switch: true, fan_speed_percent: 40, switch_horizontal: false, fan_direction: 'forward' },
};
records.curtain = {
  id: 'cur00000000000000011', name: 'Living Curtain', localKey: 'aaaabbbbccccdddd', category: 'cl', productName: 'Curtain', sub: false,
  functions: { control: fn('Enum', { range: ['open', 'stop', 'close'] }), percent_control: fn('Integer', { min: 0, max: 100, scale: 0, step: 1 }) },
  statusRange: { percent_state: fn('Integer', { min: 0, max: 100, scale: 0 }) }, dpMap: map({ control: 1, percent_control: 2, percent_state: 3 }),
  status: { control: 'stop', percent_control: 100, percent_state: 100 },
};
records.bulb = {
  id: 'blb00000000000000012', name: 'Desk Lamp', localKey: 'aaaabbbbccccdddd', category: 'dj', productName: 'Bulb', sub: false,
  functions: { switch_led: fn('Boolean'), work_mode: fn('Enum', { range: ['white', 'colour', 'scene'] }), bright_value_v2: fn('Integer', { min: 10, max: 1000, scale: 0 }), temp_value_v2: fn('Integer', { min: 0, max: 1000, scale: 0 }), colour_data_v2: fn('Json') },
  statusRange: {}, dpMap: map({ switch_led: 20, work_mode: 21, bright_value_v2: 22, temp_value_v2: 23, colour_data_v2: 24 }),
  status: { switch_led: true, work_mode: 'white', bright_value_v2: 500, temp_value_v2: 1000 },
};
records.climateSensor = {
  id: 'ths00000000000000013', name: 'Bedroom Climate', localKey: null, category: 'wsdcg', productName: 'Temperature Sensor', sub: true,
  functions: {}, statusRange: { va_temperature: fn('Integer', { min: -200, max: 600, scale: 1 }), va_humidity: fn('Integer', { min: 0, max: 100, scale: 0 }), battery_percentage: fn('Integer', { min: 0, max: 100 }) },
  dpMap: {}, status: { va_temperature: 231, va_humidity: 48, battery_percentage: 12 },
};

/** A stand-in for the cloud side: says who is online, takes commands, passes on reports. */
export class FakeHub extends EventEmitter {
  constructor(online = {}) {
    super();
    this.setMaxListeners(0);
    this.ready = false;
    this.problem = null;
    this.onlineById = new Map(Object.entries(online));
    this.sent = [];
    this.accept = true;
  }

  async start() { this.up(); }
  stop() { this.ready = false; }
  isOnline(id) { return this.onlineById.get(id) === true; }
  up() { this.ready = true; this.emit('ready', undefined); }
  down(problem = 'no internet') { this.ready = false; this.problem = problem; this.emit('ready', undefined); }
  setOnline(id, online) { this.onlineById.set(id, online); this.emit('online', id); }
  report(id, items) { (this.last ??= new Map()).set(id, items.map((i) => ({ ...i }))); this.emit('report', id, items); }
  lastOf(id) { return [...(this.last?.get(id) ?? [])]; }
  async refreshDevice(id) { (this.asked ??= []).push(id); }

  async send(id, commands) {
    if (!this.accept) {
      throw new Error('refused');
    }
    this.sent.push([id, commands]);
  }
}

// An air conditioner that takes whole degrees only, and one that counts in Fahrenheit.
records.acWhole = {
  ...records.ac, id: 'ac000000000000000019', name: 'Hall AC',
  functions: { ...records.ac.functions, temp_set: fn('Integer', { min: 16, max: 30, scale: 0, step: 1 }) },
  status: { ...records.ac.status, temp_set: 24 },
};
records.acF = {
  ...records.ac, id: 'ac000000000000000029', name: 'Cabin AC',
  functions: { ...records.ac.functions, temp_set: fn('Integer', { min: 61, max: 86, scale: 0, step: 1, unit: '℉' }) },
  statusRange: { temp_current: fn('Integer', { min: 0, max: 120, scale: 0, unit: '℉' }) },
  status: { ...records.ac.status, temp_set: 75, temp_current: 79 },
};

// A two-button wireless switch (battery, behind a hub) and an infrared remote hub.
const press = { type: 'Enum', values: '{"range":["single_click","double_click","long_press"]}' };
records.button = {
  id: 'butn0000000000000011', name: 'Hall Button', localKey: 'aaaabbbbccccdddd', category: 'wxkg', productName: 'Wireless Switch', sub: true,
  functions: {}, statusRange: { switch1_value: press, switch2_value: press, battery_percentage: { type: 'Integer', values: '{"min":0,"max":100}' } },
  dpMap: { switch1_value: { dp: 1, local: true }, switch2_value: { dp: 2, local: true }, battery_percentage: { dp: 10, local: true } }, status: { battery_percentage: 80 },
};
records.remote = {
  id: 'irhb0000000000000012', name: 'Living IR Remote', localKey: 'aaaabbbbccccdddd', category: 'wnykq', productName: 'IR Remote', functions: {}, statusRange: {}, dpMap: {}, status: {},
};
