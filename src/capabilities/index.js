/**
 * What a device is and which parts it shows in Apple Home, worked out from what the account says
 * about it (its kind, its functions and the number of each data point), so nobody types a data
 * point by hand.
 *
 * 0.1 covers what switches on and off and what dims: plugs, power strips, wall switches,
 * dimmers and simple lights. Anything else is listed in the settings as "not supported yet".
 */

const OUTLET_KINDS = new Set(['cz', 'pc', 'wkcz', 'dlq']);
const LIGHT_KINDS = new Set(['dj', 'dd', 'dc', 'fwd', 'xdd', 'tgq', 'tgkg', 'tyndj', 'gyd']);

/** Usual data points when the account did not give the number (marked as a guess). */
const USUAL_DP = {
  switch: 1, switch_1: 1, switch_2: 2, switch_3: 3, switch_4: 4, switch_5: 5, switch_6: 6,
  switch_usb1: 7, switch_usb2: 8,
  switch_led: 20, bright_value_v2: 22, bright_value: 22,
  switch_led_1: 1, bright_value_1: 2, switch_led_2: 7, bright_value_2: 8,
};

function parseValues(values) {
  if (values && typeof values === 'object') {
    return values;
  }
  try {
    return JSON.parse(values || '{}');
  } catch {
    return {};
  }
}

function dpOf(record, code) {
  const known = record.dpMap?.[code];
  if (known && Number.isFinite(known.dp)) {
    return { dp: known.dp, guessed: false, local: known.local !== false };
  }
  return code in USUAL_DP ? { dp: USUAL_DP[code], guessed: true, local: true } : null;
}

/** Codes the device accepts as commands (falls back to what it reports when the list is empty). */
function codesOf(record) {
  const fn = Object.keys(record.functions ?? {});
  return fn.length ? fn : Object.keys(record.status ?? {});
}

function typeOf(record, code) {
  return record.functions?.[code]?.type ?? record.statusRange?.[code]?.type ?? (typeof record.status?.[code] === 'boolean' ? 'Boolean' : null);
}

/**
 * A device added by hand or read from another plugin's settings, with no account details:
 * the owner said what it is.
 */
function describeManual(record) {
  const m = record.manual;
  const parts = [];
  if (m.type === 'dimmer') {
    parts.push({ key: 'light', type: 'light', label: null, code: 'switch', dp: m.dpPower ?? 1, bright: { code: 'bright', dp: m.dpBrightness ?? 2, min: m.min ?? 10, max: m.max ?? 1000 } });
  } else {
    const count = Math.max(1, Math.min(8, Number(m.count) || 1));
    for (let i = 1; i <= count; i += 1) {
      parts.push({ key: `switch_${i}`, type: 'outlet', label: count > 1 ? `Switch ${i}` : null, code: `switch_${i}`, dp: count > 1 ? i : (m.dpPower ?? 1) });
    }
  }
  return { kind: m.type === 'dimmer' ? 'light' : 'outlet', parts, supported: true, reason: null, guessed: false };
}

/**
 * @param {object} record what was brought for one device (see TuyaCloud.devices)
 * @returns {{kind: 'outlet'|'switch'|'light'|'other', parts: object[], supported: boolean, reason: string|null, guessed: boolean}}
 */
export function describeDevice(record) {
  if (record?.manual) {
    return describeManual(record);
  }
  const codes = codesOf(record ?? {});
  const parts = [];
  const used = new Set();
  let guessed = false;
  let cloudOnly = false;
  const take = (code) => {
    const found = dpOf(record, code);
    if (!found) {
      return null;
    }
    guessed ||= found.guessed;
    cloudOnly ||= !found.local;
    return found.dp;
  };

  // Lights and dimmers: a level with the switch that goes with it.
  for (const code of codes) {
    const m = /^bright_value(?:_v2)?(?:_(\d))?$/.exec(code);
    if (!m) {
      continue;
    }
    const n = m[1];
    const power = (n ? [`switch_led_${n}`, `switch_${n}`] : ['switch_led', 'switch', 'switch_led_1', 'switch_1']).find((c) => codes.includes(c) && !used.has(c));
    if (!power) {
      continue;
    }
    const dp = take(power);
    const brightDp = take(code);
    if (dp === null || brightDp === null) {
      continue;
    }
    const range = parseValues(record.functions?.[code]?.values ?? record.statusRange?.[code]?.values);
    used.add(power);
    used.add(code);
    parts.push({
      key: n ? `light_${n}` : 'light',
      type: 'light',
      label: n ? `Light ${n}` : null,
      code: power,
      dp,
      bright: { code, dp: brightDp, min: Number.isFinite(range.min) ? range.min : 10, max: Number.isFinite(range.max) ? range.max : 1000 },
    });
  }

  // What simply switches on and off.
  const outlet = OUTLET_KINDS.has(record?.category);
  const switches = codes.filter((c) => !used.has(c) && /^switch(?:_\d+|_usb\d+|_led(?:_\d)?)?$/.test(c) && (typeOf(record, c) ?? 'Boolean') === 'Boolean');
  // A USB port is known by its code, or by the name the account gives the function ("USB 1").
  const isUsb = (c) => /usb/i.test(c) || /usb/i.test(`${record.functions?.[c]?.name ?? ''} ${record.functions?.[c]?.desc ?? ''}`);
  const plain = switches.filter((c) => !isUsb(c));
  const usb = switches.filter(isUsb);
  for (const code of switches) {
    const dp = take(code);
    if (dp === null) {
      continue;
    }
    const n = /(\d+)$/.exec(code)?.[1];
    let label = null;
    if (switches.length > 1 || parts.length) {
      if (isUsb(code)) {
        label = usb.length > 1 ? `USB ${usb.indexOf(code) + 1}` : 'USB';
      } else if (/led/.test(code)) {
        label = 'Light';
      } else if (plain.length > 1) {
        label = `Switch ${n ?? plain.indexOf(code) + 1}`;
      } else {
        // The one socket beside its USB ports carries the device's own name.
        label = usb.length && !parts.length ? null : 'Switch';
      }
    }
    // Several switches in one device are outlets whatever its kind: Apple Home opens them on round
    // buttons, like a power strip.
    const type = /led/.test(code) ? 'light' : (outlet || switches.length > 1 ? 'outlet' : 'switch');
    parts.push({ key: code, type, label, code, dp });
  }
  // One light needs no number: alone it carries the device's name, beside other parts it is "Light".
  const lights = parts.filter((p) => p.type === 'light' && p.bright);
  if (lights.length === 1) {
    lights[0].label = parts.length > 1 ? 'Light' : null;
  }
  // The labels with a number keep the device's own order.
  parts.sort((a, b) => (a.type === 'light' && a.bright ? 0 : 1) - (b.type === 'light' && b.bright ? 0 : 1) || a.dp - b.dp);

  const kind = parts.some((p) => p.type === 'light') && !parts.some((p) => p.type === 'outlet') ? 'light'
    : parts.length ? (outlet ? 'outlet' : (LIGHT_KINDS.has(record?.category) ? 'light' : 'switch')) : 'other';
  // "Inching" in the Tuya app: the device switches itself off a set time after it is switched on.
  // Offered as a switch that turns the feature on and off; the time stays as set in the app.
  if (parts.length && codes.includes('switch_inching')) {
    const dp = record.dpMap?.switch_inching?.dp;
    if (Number.isFinite(dp)) {
      parts.push({ key: 'inching', type: 'inching', label: 'Auto Off', code: 'switch_inching', dp, trial: true });
    }
  }
  // Power readings the device reports (watts, volts, amps, energy used), each with its own scale.
  const readings = {};
  for (const [name, code, usualScale, extra] of [['power', 'cur_power', 1, 1], ['voltage', 'cur_voltage', 1, 1], ['current', 'cur_current', 0, 1000], ['energy', 'add_ele', 3, 1]]) {
    const dp = record.dpMap?.[code]?.dp;
    if (Number.isFinite(dp)) {
      const scale = Number(parseValues(record.statusRange?.[code]?.values).scale);
      readings[name] = { code, dp, divide: (10 ** (Number.isFinite(scale) ? scale : usualScale)) * extra };
    }
  }
  if (parts.length && Object.keys(readings).length) {
    parts.push({ key: 'readings', type: 'readings', label: 'Power readings', readings, kinds: Object.keys(readings) });
  }
  let reason = null;
  if (!parts.length) {
    reason = 'unsupported_kind';
  } else if (record?.sub) {
    reason = 'through_hub';
  } else if (!record?.localKey) {
    reason = 'no_key';
  } else if (cloudOnly) {
    reason = 'cloud_only';
  }
  return { kind, parts, supported: parts.length > 0 && !reason, reason, guessed };
}

/** HomeKit percent (0–100) ↔ the device's own level. */
export function levelToPercent(level, { min, max }) {
  if (!Number.isFinite(level)) {
    return 0;
  }
  return Math.max(1, Math.min(100, Math.round((level / max) * 100)));
}

export function percentToLevel(percent, { min, max }) {
  return Math.max(min, Math.min(max, Math.round((percent / 100) * max)));
}

/** The name of one part in Apple Home: the device's name first, then a short label. */
export function partName(deviceName, part) {
  return part.label ? `${deviceName} ${part.label}` : deviceName;
}

/**
 * The "inching" setting as the device keeps it: base64 of three bytes for each switch, the first
 * bit of the first byte saying whether it is on, the other two bytes the time in seconds.
 * Only that bit is read and changed; anything of another shape is left alone (null).
 */
export function inchingState(value) {
  const bytes = typeof value === 'string' && /^[A-Za-z0-9+/]+=*$/.test(value) ? Buffer.from(value, 'base64') : null;
  if (!bytes || !bytes.length || bytes.length % 3 !== 0) {
    return null;
  }
  let on = false;
  for (let i = 0; i < bytes.length; i += 3) {
    on ||= (bytes[i] & 1) === 1;
  }
  return on;
}

export function inchingWith(value, on) {
  if (inchingState(value) === null) {
    return null;
  }
  const bytes = Buffer.from(value, 'base64');
  for (let i = 0; i < bytes.length; i += 3) {
    bytes[i] = on ? (bytes[i] | 1) : (bytes[i] & ~1);
  }
  return bytes.toString('base64');
}
