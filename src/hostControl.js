/**
 * Optional controls for desktop apps that run Homebridge with this plugin inside them (the Easy
 * Bridge app, for one). Nothing here is used in Homebridge itself.
 *
 * - It works only when the app has put `globalThis.easyBridge`, with `register(pluginName,
 *   provider)`, in the same process before the plugin starts. Without that object attachHost()
 *   returns at once: nothing is built, nothing is listened to, nothing of the plugin is touched.
 * - It opens no connection, to a device or to the cloud. A command goes the way one from Apple Home
 *   goes: through the device's accessory and the connection already open. Values are read from
 *   what the plugin already holds; the device is not asked for them.
 * - It writes no file, and writes nothing to the Homebridge log: a failure here is kept from the
 *   plugin (caught and dropped), and an answer the app asked for comes back to it as an error.
 *
 * The provider: list() gives each device with the UUID of its accessory and every function it has,
 * shown in Apple Home or not; set(id, key, value) carries out one; onChange(callback) is told the
 * id of a device whose state changed. A function: { key, label, type: 'bool'|'enum'|'number'|
 * 'reading', value, options?, min?, max?, step?, unit?, inHome, readOnly?, group? }. Labels are in
 * English, as the plugin names things in Apple Home; the app translates them.
 */
import { describeDevice, inFahrenheit, inchingChannels, inchingState, inchingWith, irCommand, levelToPercent, percentToLevel, readColour, withLabels, writeColour } from './capabilities/index.js';
import { SETTING_CODES, settingShown, settingValue, settingsOf } from './deviceSettings.js';
import { chosenParts } from './homekit/deviceAccessory.js';
import { PLUGIN_NAME } from './settings.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round = (n, places = 3) => Math.round(n * 10 ** places) / 10 ** places;
const scaled = (raw, n) => (raw === null || raw === undefined || raw === '' || !Number.isFinite(Number(raw)) ? null : round(Number(raw) / n.divide));

/** Words for the values devices give their settings; any other value is written out from its code. */
const OPTION_LABELS = {
  power_off: 'Off', power_on: 'On', last: 'Last State', memory: 'Last State', off: 'Off', on: 'On',
  none: 'Off', relay: 'Follows the Switch', pos: 'Shows Where It Is', white: 'White', colour: 'Colour', scene: 'Scene', music: 'Music',
  cold: 'Cool', cool: 'Cool', hot: 'Heat', heat: 'Heat', auto: 'Auto', wet: 'Dry', dry: 'Dry', wind: 'Fan', fan: 'Fan',
  low: 'Low', mid: 'Medium', middle: 'Medium', high: 'High', strong: 'High', sleep: 'Sleep', manual: 'Manual',
  forward: 'Forward', reverse: 'Reverse', open: 'Open', close: 'Close', stop: 'Stop',
};
const optionLabel = (value) => OPTION_LABELS[String(value).toLowerCase()] ?? String(value).replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const options = (range) => range.map((value) => ({ value: String(value), label: optionLabel(value) }));
/** The named values the account lists for a function code. */
function rangeOf(record, code) {
  try {
    const values = record?.functions?.[code]?.values ?? record?.statusRange?.[code]?.values;
    const range = (typeof values === 'string' ? JSON.parse(values || '{}') : values)?.range;
    return Array.isArray(range) ? range.map(String) : [];
  } catch {
    return [];
  }
}

const SETTING_LABELS = { relay_status: 'Power-on State', light_mode: 'Indicator Light', child_lock: 'Child Lock', countdown_set: 'Timer' };
const SENSOR_UNITS = { temperature: '°C', humidity: '%', airquality: 'µg/m³', light: 'lx' };
const READING_UNITS = { power: 'W', voltage: 'V', current: 'A', energy: 'kWh' };
const READING_LABELS = { power: 'Power', voltage: 'Voltage', current: 'Current', energy: 'Energy' };

/** The data points of a device's own settings that no part uses, for its link (see DeviceChannel.knowAlso). */
export function settingDps(record, described) {
  const more = {};
  const codes = new Set([...SETTING_CODES, 'switch_inching', 'countdown_left', ...settingsOf(record).map((s) => s.code)]);
  for (const code of codes) {
    const known = record?.dpMap?.[code];
    if (known && Number.isFinite(known.dp) && known.local !== false && !Number.isFinite(described.dps[code])) {
      more[code] = known.dp;
    }
  }
  return more;
}

/**
 * Every feature of one device, with what to send for each. Values come from what the link last
 * heard, else from what the account had when the devices were brought.
 * @param {{entry: object, record: object, described: object, link: object, accessory?: object}} device
 * @returns {{feature: object, send?: (value: any) => object}[]}
 */
export function featuresOf({ entry, record, described, link, accessory }) {
  const read = (code) => {
    const value = typeof link.value === 'function' ? link.value(code) : link.state?.[code];
    return value === undefined ? (record.status?.[code] ?? null) : value;
  };
  const shown = new Set(chosenParts(described, entry).map((p) => p.key));
  const parts = withLabels(described.parts, entry.labels ?? {});
  const out = [];
  const taken = new Set(); // function codes already given a feature
  const add = (feature, send = null, code = null) => {
    if (code) {
      taken.add(code);
    }
    out.push({ feature: feature.type === 'reading' ? { ...feature, readOnly: true } : feature, send });
  };
  const bool = (key, label, code, inHome, group = 'main') => add({ key, label, type: 'bool', value: read(code) === true, inHome, group }, (v) => ({ [code]: v }), code);
  const choice = (key, label, n, inHome, group) => add({ key, label, type: 'enum', value: read(n.code) === null ? null : String(read(n.code)), options: options(n.range), inHome, group },
    (v) => ({ [n.code]: v }), n.code);
  /** A numbered function in the device's own units (its scale and step). */
  const number = (key, label, n, inHome, group, unit = n.unit || undefined) => {
    const grid = Math.max(1, Number(n.step) || 1);
    add({ key, label, type: 'number', value: scaled(read(n.code), n), min: round(n.min / n.divide), max: round(n.max / n.divide), step: round(grid / n.divide), unit, inHome, group },
      (v) => ({ [n.code]: clamp(Math.round((v * n.divide) / grid) * grid, n.min, n.max) }), n.code);
  };
  const speed = (key, label, n, inHome) => (n.range ? choice(key, label, n, inHome, 'fan') : number(key, label, n, inHome, 'fan'));
  const named = (part, fallback) => part.label ?? fallback;

  for (const part of parts) {
    const inHome = shown.has(part.key);
    switch (part.type) {
      case 'outlet':
      case 'switch':
        bool(part.key, named(part, 'Power'), part.code, inHome);
        break;
      case 'valve':
        bool(part.key, named(part, 'Valve'), part.code, inHome);
        break;
      case 'garage':
        bool(part.key, named(part, 'Door'), part.code, inHome);
        if (part.contact) {
          add({ key: `${part.key}.contact`, label: 'Contact', type: 'reading', value: read(part.contact) === true, inHome, group: 'reading' }, null, part.contact);
        }
        break;
      case 'light': {
        const label = named(part, 'Light');
        bool(part.key, label, part.code, inHome);
        const inColour = () => Boolean(part.colour) && (!part.bright || (part.mode ? read(part.mode) === 'colour' : false));
        const colourNow = () => (part.colour ? readColour(read(part.colour.code), part.colour.v2) : null);
        if (part.bright || part.colour) {
          const value = inColour() ? clamp(colourNow()?.v ?? 100, 1, 100) : (part.bright && read(part.bright.code) !== null ? levelToPercent(Number(read(part.bright.code)), part.bright) : null);
          add({ key: `${part.key}.brightness`, label: 'Brightness', type: 'number', value, min: 1, max: 100, step: 1, unit: '%', inHome, group: 'main' }, (v) => {
            if (inColour()) {
              const c = colourNow() ?? { h: 0, s: 0 };
              return { [part.colour.code]: writeColour({ h: c.h, s: c.s, v }, part.colour.v2) };
            }
            return { [part.bright.code]: percentToLevel(v, part.bright) };
          }, part.bright?.code);
        }
        if (part.temp) {
          const span = Math.max(1, part.temp.max - part.temp.min);
          const raw = read(part.temp.code);
          // 0 is the warmest the light goes, 100 the coolest, as the device counts it.
          add({ key: `${part.key}.temperature`, label: 'Color Temperature', type: 'number', value: raw === null ? null : clamp(Math.round(((Number(raw) - part.temp.min) / span) * 100), 0, 100), min: 0, max: 100, step: 1, unit: '%', inHome, group: 'main' },
            (v) => ({ ...(part.mode ? { [part.mode]: 'white' } : {}), [part.temp.code]: Math.round(part.temp.min + (v / 100) * span) }), part.temp.code);
        }
        if (part.colour) {
          const c = inColour() ? colourNow() : null;
          const colour = (change) => {
            const now = colourNow() ?? { h: 0, s: 100, v: 100 };
            const next = { ...now, ...change };
            return { ...(part.mode ? { [part.mode]: 'colour' } : {}), [part.colour.code]: writeColour({ h: next.h, s: next.s, v: clamp(next.v || 100, 1, 100) }, part.colour.v2) };
          };
          add({ key: `${part.key}.hue`, label: 'Hue', type: 'number', value: c ? clamp(c.h, 0, 360) : null, min: 0, max: 360, step: 1, unit: '°', inHome, group: 'main' }, (v) => colour({ h: v }), part.colour.code);
          add({ key: `${part.key}.saturation`, label: 'Saturation', type: 'number', value: c ? clamp(c.s, 0, 100) : null, min: 0, max: 100, step: 1, unit: '%', inHome, group: 'main' }, (v) => colour({ s: v }));
        }
        if (part.mode && rangeOf(record, part.mode).length) {
          choice(`${part.key}.mode`, 'Mode', { code: part.mode, range: rangeOf(record, part.mode) }, inHome, 'mode');
        }
        break;
      }
      case 'climate': {
        bool(part.key, named(part, 'Power'), part.code, inHome);
        if (part.mode?.range.length) {
          choice(`${part.key}.mode`, 'Mode', part.mode, inHome, 'mode');
        }
        if (part.target) {
          number(`${part.key}.target`, 'Target Temperature', part.target, inHome, 'main', inFahrenheit(part.target) ? '°F' : '°C');
        }
        if (part.current) {
          add({ key: `${part.key}.current`, label: 'Current Temperature', type: 'reading', value: scaled(read(part.current.code), part.current), unit: inFahrenheit(part.current) ? '°F' : '°C', inHome, group: 'reading' }, null, part.current.code);
        }
        if (part.fan) {
          speed(`${part.key}.fan`, 'Fan Speed', part.fan, inHome);
        }
        if (part.swing) {
          bool(`${part.key}.swing`, 'Swing', part.swing, inHome, 'swing');
        }
        break;
      }
      case 'fan':
        bool(part.key, named(part, 'Power'), part.code, inHome);
        if (part.speed) {
          speed(`${part.key}.speed`, 'Speed', part.speed, inHome);
        }
        if (part.swing) {
          bool(`${part.key}.swing`, 'Swing', part.swing, inHome, 'swing');
        }
        if (part.direction?.range.length) {
          choice(`${part.key}.direction`, 'Direction', part.direction, inHome, 'fan');
        }
        break;
      case 'cover': {
        if (part.control?.range.length) {
          choice(`${part.key}.control`, named(part, 'Curtain'), part.control, inHome, 'main');
        }
        // Open percent, as Apple Home shows it: "Reversed" in the options is followed.
        const flip = (value) => (entry.reversed === true ? value : 100 - value);
        const from = part.position ?? part.target;
        const raw = from ? read(from.code) : null;
        if (part.target) {
          add({ key: `${part.key}.position`, label: 'Position', type: 'number', value: raw === null ? null : clamp(flip(Math.round(Number(raw))), 0, 100), min: 0, max: 100, step: 1, unit: '%', inHome, group: 'main' },
            (v) => ({ [part.target.code]: clamp(flip(v), part.target.min, part.target.max) }), part.target.code);
        } else if (part.position) {
          add({ key: `${part.key}.position`, label: 'Position', type: 'reading', value: raw === null ? null : clamp(flip(Math.round(Number(raw))), 0, 100), unit: '%', inHome, group: 'reading' });
        }
        if (part.position) {
          taken.add(part.position.code);
        }
        break;
      }
      case 'purifier':
        bool(part.key, named(part, 'Power'), part.code, inHome);
        if (part.mode?.range.length) {
          choice(`${part.key}.mode`, 'Mode', part.mode, inHome, 'mode');
        }
        if (part.speed) {
          speed(`${part.key}.speed`, 'Speed', part.speed, inHome);
        }
        if (part.lock) {
          bool(`${part.key}.lock`, 'Child Lock', part.lock, inHome, 'feature');
        }
        break;
      case 'humidifier':
        bool(part.key, named(part, 'Power'), part.code, inHome);
        if (part.target) {
          number(`${part.key}.target`, part.dry ? 'Target Dryness' : 'Target Humidity', part.target, inHome, 'main', '%');
        }
        if (part.current) {
          add({ key: `${part.key}.current`, label: 'Humidity', type: 'reading', value: scaled(read(part.current.code), part.current), unit: '%', inHome, group: 'reading' }, null, part.current.code);
        }
        break;
      case 'filter': {
        const raw = read(part.life.code);
        add({ key: part.key, label: named(part, 'Filter'), type: 'reading', value: raw === null ? null : clamp(Math.round((Number(raw) / (part.life.max || 100)) * 100), 0, 100), unit: '%', inHome, group: 'reading' }, null, part.life.code);
        break;
      }
      case 'sensor': {
        const raw = read(part.code);
        const value = part.number ? scaled(raw, part.number) : (raw === null ? null : (part.on ?? [true]).some((v) => v === raw || String(v) === String(raw)));
        add({ key: part.key, label: named(part, part.name), type: 'reading', value, ...(part.number ? { unit: SENSOR_UNITS[part.sensor] } : {}), inHome, group: 'reading' }, null, part.code);
        if (part.level) {
          add({ key: `${part.key}.level`, label: `${part.name} Level`, type: 'reading', value: scaled(read(part.level.code), part.level), unit: 'ppm', inHome, group: 'reading' }, null, part.level.code);
        }
        break;
      }
      case 'battery': {
        const raw = read(part.code);
        const value = raw === null ? null : (part.state ? ({ low: 10, middle: 50, high: 100 }[String(raw)] ?? null) : clamp(Math.round(Number(raw) || 0), 0, 100));
        add({ key: part.key, label: 'Battery', type: 'reading', value, unit: '%', inHome, group: 'reading' }, null, part.code);
        break;
      }
      case 'inching': {
        const raw = read(part.code);
        add({ key: part.key, label: named(part, 'Inching'), type: 'bool', value: inchingState(raw) === true, inHome, group: 'feature' }, (v) => {
          const next = inchingWith(read(part.code), v);
          if (next === null) {
            throw new Error('The auto-off setting could not be read from the device. Set it once in the Tuya app, then try again.');
          }
          return { [part.code]: next };
        }, part.code);
        break;
      }
      case 'readings':
        for (const name of part.kinds) {
          const r = part.readings[name];
          const value = name === 'energy' ? (Number(accessory?.context?.totalKWh) || 0) : scaled(read(r.code), r);
          add({ key: `readings.${name}`, label: READING_LABELS[name], type: 'reading', value: value === null ? null : Math.max(0, value), unit: READING_UNITS[name], inHome, group: 'reading' }, null, r.code);
        }
        break;
      case 'irbutton':
        // A press: sent as a signal, and it reads off again at once.
        add({ key: part.key, label: part.label ?? 'Button', type: 'bool', value: false, inHome, group: 'feature' }, (v) => (v ? { [part.code]: irCommand(part.ir) } : null));
        break;
      default:
        break; // a wireless button (a press, not a state), a timer or an auto-off figure (below), Adaptive Lighting
    }
  }

  // The device's own settings, as in its options on the settings page; never shown in Apple Home.
  const timerOf = new Map(parts.filter((p) => p.type === 'timer').map((p) => [p.code, p]));
  const switchesInOrder = parts.filter((p) => (p.type === 'outlet' || p.type === 'switch') && /^switch(?:_(?:\d+|usb\d+))?$/.test(p.code ?? ''));
  for (const setting of record?.manual ? [] : settingsOf(record)) {
    const code = setting.code;
    if (taken.has(code) && setting.type !== 'timer' && setting.type !== 'inching') {
      continue;
    }
    const raw = read(code);
    if (setting.type === 'bool') {
      add({ key: code, label: SETTING_LABELS[code] ?? optionLabel(code), type: 'bool', value: raw === true, inHome: false, group: 'feature' }, (v) => ({ [code]: v }), code);
    } else if (setting.type === 'choice') {
      add({ key: code, label: SETTING_LABELS[code] ?? optionLabel(code), type: 'enum', value: raw === null ? null : String(raw), options: options(setting.options), inHome: false, group: 'feature' }, (v) => ({ [code]: v }), code);
    } else if (setting.type === 'timer') {
      const part = timerOf.get(code);
      add({ key: code, label: part?.label ?? SETTING_LABELS[code] ?? 'Timer', type: 'number', value: settingShown(setting, raw) ?? 0, min: 0, max: setting.maxSeconds, step: 1, unit: 's', inHome: Boolean(part && shown.has(part.key)), group: 'feature' }, (v) => {
        const send = settingValue(record, code, v);
        if (send === undefined) {
          throw new Error(`The timer takes whole seconds from ${setting.minSeconds} to ${setting.maxSeconds} (0 stops it).`);
        }
        return { [code]: send };
      }, code);
    } else if (setting.type === 'info') {
      add({ key: code, label: 'Time Left', type: 'reading', value: raw === null ? null : Number(raw), unit: setting.unit, inHome: false, group: 'reading' }, null, code);
    } else if (setting.type === 'inching') {
      if (!taken.has(code)) {
        add({ key: code, label: 'Inching', type: 'bool', value: inchingState(raw) === true, inHome: false, group: 'feature' }, (v) => {
          const next = inchingWith(read(code), v);
          if (next === null) {
            throw new Error('The auto-off setting could not be read from the device. Set it once in the Tuya app, then try again.');
          }
          return { [code]: next };
        }, code);
      }
      // The time of each switch's auto-off, apart.
      (inchingChannels(raw) ?? []).forEach((channel, n) => {
        const before = switchesInOrder[n]?.label ? `${switchesInOrder[n].label} ` : '';
        add({ key: `${code}.${n}`, label: `${before}Inching Time`, type: 'number', value: channel.seconds, min: setting.min, max: setting.max, step: 1, unit: 's', inHome: false, group: 'feature' }, (v) => {
          const send = settingValue(record, code, { channel: n, seconds: v }, read(code));
          if (send === undefined) {
            throw new Error(`The auto-off time takes whole seconds from ${setting.min} to ${setting.max}.`);
          }
          return { [code]: send };
        });
      });
    }
  }
  return out;
}

/** Checks a value against its feature; the value to use, or an error that says what is accepted. */
function accepted(feature, value) {
  if (feature.readOnly || feature.type === 'reading') {
    throw new Error(`"${feature.label}" is a reading and cannot be set.`);
  }
  if (feature.type === 'bool') {
    if (typeof value === 'boolean') {
      return value;
    }
    if (value === 0 || value === 1) {
      return value === 1;
    }
    throw new Error(`"${feature.label}" takes true or false.`);
  }
  if (feature.type === 'enum') {
    const found = feature.options.find((o) => o.value === String(value));
    if (!found) {
      throw new Error(`"${feature.label}" takes one of: ${feature.options.map((o) => o.value).join(', ')}.`);
    }
    return found.value;
  }
  const n = Number(value);
  if (typeof value === 'boolean' || value === null || value === '' || !Number.isFinite(n) || n < feature.min || n > feature.max) {
    throw new Error(`"${feature.label}" takes a number from ${feature.min} to ${feature.max}.`);
  }
  return n;
}

/**
 * The provider handed to the Easy Bridge app.
 * @param {{devices: Map<string, object>, log: object}} platform
 * @returns {{provider: object, changed: (id: string) => void, stop: () => void}}
 */
export function makeProvider(platform) {
  const listeners = new Set();
  const pending = new Set();
  let flushing = null;
  /** What each open device is, worked out once from the record its accessory holds. */
  const known = new WeakMap();
  const full = (d) => {
    if (!known.has(d)) {
      const record = d.handler.record;
      known.set(d, { record, described: describeDevice(record) });
    }
    return { ...d, ...known.get(d) };
  };
  const device = (id) => {
    const d = platform.devices.get(id);
    if (!d) {
      throw new Error('There is no such device in this bridge.');
    }
    return full(d);
  };
  const describe = (id, d) => ({
    id,
    name: d.name,
    uuid: d.accessory.UUID,
    online: Boolean(d.link.online),
    features: featuresOf(d).map((f) => f.feature),
  });
  const provider = {
    async list() {
      const out = [];
      for (const [id, d] of platform.devices) {
        try {
          out.push(describe(id, full(d)));
        } catch {
          // left out of the list; the device works as before
        }
      }
      return out;
    },
    async set(id, key, value) {
      const d = device(id);
      const found = featuresOf(d).find((f) => f.feature.key === key);
      if (!found) {
        throw new Error(`"${d.name}" has no feature "${key}".`);
      }
      const v = accepted(found.feature, value);
      if (!found.send) {
        throw new Error(`"${found.feature.label}" is a reading and cannot be set.`);
      }
      const codes = found.send(v);
      if (codes && Object.keys(codes).length) {
        await d.handler.sendCodes(codes);
      }
      // What the link holds now: the device's own answer, once it has said it, wins over this.
      return featuresOf(device(id)).find((f) => f.feature.key === key)?.feature.value ?? null;
    },
    onChange(callback) {
      if (typeof callback !== 'function') {
        return () => {};
      }
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
  return {
    provider,
    full,
    /** A device's state changed: told once for every change that came in the same moment. */
    changed(id) {
      if (!listeners.size) {
        return;
      }
      pending.add(id);
      flushing ??= setImmediate(() => {
        flushing = null;
        const ids = [...pending];
        pending.clear();
        for (const one of ids) {
          for (const callback of listeners) {
            try {
              callback(one);
            } catch { /* the app's own trouble is not the plugin's */ }
          }
        }
      });
    },
    stop() {
      clearImmediate(flushing);
      flushing = null;
      pending.clear();
      listeners.clear();
    },
  };
}

/**
 * Called once by the platform when it starts. Without `globalThis.easyBridge` it returns null and
 * does nothing else. With it, the app is given the provider, and each device the platform opens
 * (now and after a change of the settings) is followed: its link learns the data points of the
 * device's own settings, and the app is told when the device changes.
 * @param {import('./platform.js').TuyaEasyPlatform} platform
 */
export function attachHost(platform) {
  const bridge = globalThis.easyBridge;
  if (!bridge || typeof bridge.register !== 'function') {
    return null;
  }
  try {
    const host = makeProvider(platform);
    const follow = (id, d) => {
      try {
        const { record, described } = host.full(d);
        d.link.knowAlso?.(settingDps(record, described));
        const told = () => host.changed(id);
        d.link.on('state', told);
        d.link.on('online', told);
        d.link.local?.on('state', told); // the device's own settings, which no part follows
      } catch {
        // not followed for the app; the device works as before
      }
    };
    // Every device the platform opens goes through this map: a device opened later is followed too.
    const devices = platform.devices;
    const put = devices.set.bind(devices);
    devices.set = (id, d) => {
      put(id, d);
      follow(id, d);
      return devices;
    };
    for (const [id, d] of devices) {
      follow(id, d);
    }
    platform.api.on?.('shutdown', () => host.stop());
    bridge.register(PLUGIN_NAME, host.provider);
    return host;
  } catch {
    return null; // the plugin goes on as in Homebridge
  }
}
