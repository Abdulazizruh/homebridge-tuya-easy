/**
 * Settings a device keeps for itself, changed from the device's options in the settings page and
 * not shown in Apple Home: what a plug does when power returns, its indicator light, its child
 * lock, its timer and its auto-off time. Offered only when the account says the device has the
 * function, with the choices the account lists for it. They are sent through the account's cloud,
 * like the Tuya app does.
 *
 * Kinds: 'bool', 'choice' (one of the device's own named values), 'timer' (seconds until the
 * switch changes over; the value read back is what is left), 'inching' (the auto-off time), and
 * 'info' (read only: time left on a timer the device counts in its own unit). A timer is given
 * to the page in whole seconds and sent in the device's own number (its scale and step); the
 * auto-off time is kept for each switch apart.
 */
import { inchingChannels, inchingWithSeconds } from './capabilities/index.js';

export const SETTING_CODES = ['relay_status', 'light_mode', 'child_lock', 'countdown_set'];
const TIMER = /^countdown(?:_(?:\d+|usb\d+))?$/;
const LEFT = 'countdown_left';
const INCHING = 'switch_inching';

function values(spec) {
  try {
    return (typeof spec?.values === 'string' ? JSON.parse(spec.values || '{}') : spec?.values) ?? {};
  } catch {
    return {};
  }
}

/** The settings a device has, in the order they are shown. */
export function settingsOf(record) {
  const functions = record?.functions ?? {};
  const out = [];
  for (const code of SETTING_CODES) {
    const spec = functions[code];
    const range = Array.isArray(values(spec).range) ? values(spec).range.map(String) : [];
    if (spec?.type === 'Boolean') {
      out.push({ code, type: 'bool', options: [] });
    } else if (spec?.type === 'Enum' && range.length) {
      out.push({ code, type: 'choice', options: range });
    }
  }
  for (const [code, spec] of Object.entries(functions)) {
    if (TIMER.test(code) && spec?.type === 'Integer') {
      const v = values(spec);
      // Counted in seconds, as plugs and switches do; a device that counts another way is left alone.
      if (!['', 's', 'sec', 'second', 'seconds', '秒'].includes(String(v.unit ?? '').toLowerCase())) {
        continue;
      }
      // In the device's own numbers: its scale (a value of 1200 with scale 1 is 120 seconds), its
      // step, and the least and the most it accepts. The page works in whole seconds.
      const scale = Number.isFinite(Number(v.scale)) ? Number(v.scale) : 0;
      const step = Number(v.step) > 0 ? Number(v.step) : 1;
      const max = Number.isFinite(Number(v.max)) ? Number(v.max) : 86400 * 10 ** scale;
      const min = Number.isFinite(Number(v.min)) ? Number(v.min) : 0;
      out.push({ code, type: 'timer', scale, step, min, max, minSeconds: Math.max(1, Math.ceil(Math.max(min, step) / 10 ** scale)), maxSeconds: Math.floor(max / 10 ** scale) });
    }
  }
  if (record?.statusRange?.[LEFT] || functions[LEFT]) {
    out.push({ code: LEFT, type: 'info', unit: String(values(record?.statusRange?.[LEFT] ?? functions[LEFT]).unit ?? 'min') });
  }
  if (functions[INCHING]) {
    out.push({ code: INCHING, type: 'inching', min: 1, max: 3600 });
  }
  return out;
}

/** What a setting is at now, in the form the page shows. */
export function settingShown(setting, raw) {
  if (setting.type === 'inching') {
    return inchingChannels(raw);
  }
  if (setting.type === 'timer') {
    return Number.isFinite(Number(raw)) && raw !== null && raw !== '' ? Math.round(Number(raw) / 10 ** setting.scale) : null;
  }
  return raw ?? null;
}

/**
 * The value to send for a setting; undefined when it is not one of the device's own.
 * @param {any} now the setting's value in the device now (needed for 'inching', which is changed in place)
 */
export function settingValue(record, code, value, now = null) {
  const setting = settingsOf(record).find((s) => s.code === code);
  if (!setting) {
    return undefined;
  }
  switch (setting.type) {
    case 'bool':
      return typeof value === 'boolean' ? value : undefined;
    case 'choice':
      return setting.options.includes(String(value)) ? String(value) : undefined;
    case 'timer': {
      const seconds = Math.round(Number(value));
      if (typeof value === 'boolean' || value === null || value === '' || !Number.isFinite(seconds) || seconds < 0) {
        return undefined;
      }
      if (seconds === 0) {
        return 0; // stops the timer
      }
      if (seconds > setting.maxSeconds) {
        return undefined;
      }
      // Seconds → the device's number, on its step; refused when that leaves what it accepts.
      const raw = Math.round((seconds * 10 ** setting.scale) / setting.step) * setting.step;
      return raw >= Math.max(setting.min, setting.step) && raw <= setting.max ? raw : undefined;
    }
    case 'inching': {
      // One switch at a time: {channel, seconds}. The other switches keep their own time.
      const seconds = Math.round(Number(value?.seconds));
      const channel = Number(value?.channel ?? 0);
      if (!Number.isFinite(seconds) || seconds < setting.min || seconds > setting.max) {
        return undefined;
      }
      return inchingWithSeconds(now, seconds, channel) ?? undefined;
    }
    default:
      return undefined;
  }
}
