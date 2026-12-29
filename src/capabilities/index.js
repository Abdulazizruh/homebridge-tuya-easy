/**
 * What a device is and which parts it shows in Apple Home, worked out from what the account says
 * about it (its kind, its functions and the number of each data point), so nobody types a data
 * point by hand.
 *
 * Plugs, switches and dimmers were tried in a real home (0.1). Every other kind (0.2) follows
 * Tuya's published standard function codes for its category and is marked as a trial until
 * owners confirm it. A part names the function codes it uses; the data point of each code is in
 * `dps`, so the same part works on the home network (by data point) and through the cloud (by code).
 */

const OUTLET_KINDS = new Set(['cz', 'pc', 'wkcz', 'dlq']);
const LIGHT_KINDS = new Set(['dj', 'dsd', 'dd', 'dc', 'fwd', 'xdd', 'tgq', 'tgkg', 'tyndj', 'gyd', 'sxd']);
const CLIMATE_KINDS = { kt: 'ac', ktkzq: 'ac', qn: 'heater', wk: 'thermostat', wkf: 'thermostat' };
const FAN_KINDS = new Set(['fs', 'fsd', 'fskg']);
const COVER_KINDS = new Set(['cl', 'clkg', 'mc']);
const VALVE_KINDS = new Set(['ggq', 'sfkzq']);
/** Wireless buttons and scene switches: what they send is a press, not a state. */
const BUTTON_KINDS = new Set(['wxkg', 'cjkg']);
const PRESS_CODE = /^(?:switch(\d+)_value|switch_mode(\d+)|scene_(\d+))$/;
/** Infrared remote hubs. They keep "send" and "learnt" under the same two numbers. */
const REMOTE_KINDS = new Set(['wnykq']);
export const IR_SEND_DP = 201;
export const IR_LEARNT_DP = 202;

/** What an infrared remote is sent to play a signal it was taught (the form its "send" data point takes). */
export function irCommand(code) {
  return JSON.stringify({ control: 'send_ir', head: '', key1: `1${code}`, type: 0, delay: 300 });
}

/** Which press a button's value says: 0 once, 1 twice, 2 held (as HomeKit numbers them). */
export function pressOf(value) {
  const text = String(value ?? '').toLowerCase();
  return /double|^1$/.test(text) ? 1 : /long|hold|press$|^2$/.test(text) && !/single/.test(text) ? 2 : 0;
}

/**
 * Star projectors whose account lists only the light, while the device itself also has lasers and
 * a star rotation on data points of their own. Known by product, with the numbers of the layout
 * Tuya Local calls moes_star_projector (checked on a real device): 20 the whole projector, 21 mode,
 * 22 laser brightness, 24 background colour, 101 star rotation speed, 102 lasers, 103 background.
 */
// Known by product alone, whatever category the account gives (xktyd for 4sgpxbypfkfiveru).
const STAR_PROJECTORS = new Set(['xyns744guzebtoit', 'cw7kinnselbesfp9', 'keypaujpukpnpy8s', '4sgpxbypfkfiveru']);
const PROJECTOR_DP = { switch_led: 20, work_mode: 21, bright_value_v2: 22, colour_data_v2: 24, star_speed: 101, laser_switch: 102, background_switch: 103 };

/** Usual data points when the account did not give the number (marked as a guess). */
const USUAL_DP = {
  switch: 1, switch_1: 1, switch_2: 2, switch_3: 3, switch_4: 4, switch_5: 5, switch_6: 6,
  switch_usb1: 7, switch_usb2: 8,
  switch_led: 20, bright_value_v2: 22, bright_value: 22,
  switch_led_1: 1, bright_value_1: 2, switch_led_2: 7, bright_value_2: 8,
};

/** What a sensor's code means, and which value says "detected". */
const SENSORS = [
  { sensor: 'contact', codes: ['doorcontact_state'], label: 'Contact', on: [true, 'open'] },
  { sensor: 'motion', codes: ['pir'], label: 'Motion', on: ['pir', true] },
  { sensor: 'motion', codes: ['shock_state'], label: 'Vibration', on: ['vibration', 'drop', 'tilt', true] },
  { sensor: 'occupancy', codes: ['presence_state'], label: 'Presence', on: ['presence', true] },
  { sensor: 'leak', codes: ['watersensor_state'], label: 'Leak', on: ['alarm', '1', true] },
  { sensor: 'leak', codes: ['gas_sensor_status', 'gas_sensor_state', 'ch4_sensor_state'], label: 'Gas', on: ['alarm', '1', true] },
  { sensor: 'smoke', codes: ['smoke_sensor_status', 'smoke_sensor_state'], label: 'Smoke', on: ['alarm', '1', true] },
  { sensor: 'co', codes: ['co_status', 'co_state'], label: 'Carbon Monoxide', on: ['alarm', '1', true], level: ['co_value'] },
  { sensor: 'co2', codes: ['co2_state'], label: 'Carbon Dioxide', on: ['alarm', '1', true], level: ['co2_value'] },
  { sensor: 'temperature', codes: ['va_temperature', 'temp_current', 'temp_indoor'], label: 'Temperature', number: true },
  { sensor: 'humidity', codes: ['va_humidity', 'humidity_value', 'humidity_current', 'humidity_indoor'], label: 'Humidity', number: true },
  { sensor: 'airquality', codes: ['pm25_value', 'pm25'], label: 'Air Quality', number: true },
];
const BATTERY_CODES = ['battery_percentage', 'residual_electricity', 'wireless_electricity', 'va_battery', 'battery'];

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

/** A device added by hand or read from another plugin's settings: the owner said what it is. */
function describeManual(record) {
  const m = record.manual;
  const parts = [];
  const dps = {};
  if (m.type === 'dimmer') {
    dps.switch = m.dpPower ?? 1;
    dps.bright = m.dpBrightness ?? 2;
    parts.push({ key: 'light', type: 'light', label: null, code: 'switch', dp: dps.switch, bright: { code: 'bright', dp: dps.bright, min: m.min ?? 10, max: m.max ?? 1000 } });
  } else {
    const count = Math.max(1, Math.min(8, Number(m.count) || 1));
    for (let i = 1; i <= count; i += 1) {
      dps[`switch_${i}`] = count > 1 ? i : (m.dpPower ?? 1);
      parts.push({ key: `switch_${i}`, type: 'outlet', label: count > 1 ? `Switch ${i}` : null, code: `switch_${i}`, dp: dps[`switch_${i}`] });
    }
  }
  return { kind: m.type === 'dimmer' ? 'light' : 'outlet', parts, dps, supported: true, reason: null, guessed: false, trial: false, cloudOnly: false };
}

/**
 * @param {object} record what was brought for one device (see TuyaCloud.devices)
 * @returns {{kind: string, parts: object[], dps: Record<string, number|null>, supported: boolean,
 *   reason: string|null, guessed: boolean, trial: boolean, cloudOnly: boolean}}
 *   `supported` is for control on the home network alone; with the cloud as a fallback a device
 *   whose `reason` is through_hub, cloud_only or no_key works too.
 */
/** A temperature the device counts in Fahrenheit, by the unit it reports ("℉", "°F", "f"). */
export const inFahrenheit = (n) => /℉|°\s*f\b|^f$|fahrenheit/i.test(String(n?.unit ?? '').trim());

/**
 * How finely a set temperature moves in Apple Home, which always counts in Celsius.
 * - own: what the device itself takes. In Celsius, its reported step with its scale (a device
 *   that reports none takes whole degrees). In Fahrenheit, half a degree Celsius: that is about
 *   one degree Fahrenheit (1°F ≈ 0.56°C), so the dial moves a degree Fahrenheit at a time.
 * - choice: whether there is anything to choose. Only a Celsius device finer than a degree can be
 *   asked to move by whole degrees; a whole degree forced on a Fahrenheit device would jump
 *   about 2°F and lose values it takes.
 * - step: what is applied. Never finer than the device's own.
 * @param {{step: number, divide: number, unit?: string}} target the set temperature's function
 * @param {unknown} chosen the device's tempStep in the settings (1 for whole degrees)
 */
export function tempStep(target, chosen) {
  const fahrenheit = inFahrenheit(target);
  const reported = Number(target?.step) / Number(target?.divide);
  const own = fahrenheit ? 0.5 : (Number.isFinite(reported) && reported > 0 ? Math.max(0.1, Math.round(reported * 10) / 10) : 1);
  const choice = !fahrenheit && own < 1;
  return { own, fahrenheit, choice, step: choice && Number(chosen) === 1 ? 1 : own };
}

export function describeDevice(record) {
  if (record?.manual) {
    return describeManual(record);
  }
  const functions = record?.functions ?? {};
  const all = new Set([...Object.keys(functions), ...Object.keys(record?.statusRange ?? {}), ...Object.keys(record?.status ?? {})]);
  const commands = Object.keys(functions).length ? Object.keys(functions) : [...all];
  const has = (code) => all.has(code);
  const find = (codes) => codes.find(has) ?? null;
  const spec = (code) => parseValues(functions[code]?.values ?? record?.statusRange?.[code]?.values);
  const typeOf = (code) => functions[code]?.type ?? record?.statusRange?.[code]?.type ?? (typeof record?.status?.[code] === 'boolean' ? 'Boolean' : null);
  const parts = [];
  const dps = {};
  const used = new Set();
  let guessed = false;
  let cloudOnly = false;
  /** Take a code into use: its data point is noted (null when only the cloud can reach it). */
  const use = (code) => {
    if (!code) {
      return null;
    }
    used.add(code);
    if (!(code in dps)) {
      const known = record?.dpMap?.[code];
      if (known && Number.isFinite(known.dp)) {
        dps[code] = known.dp;
        cloudOnly ||= known.local === false;
      } else if (code in USUAL_DP && !Object.keys(record?.dpMap ?? {}).length) {
        dps[code] = USUAL_DP[code];
        guessed = true;
      } else {
        dps[code] = null;
        cloudOnly = true;
      }
    }
    return code;
  };
  /** A numbered function with its range and scale. */
  const number = (code) => {
    const v = spec(code);
    const scale = Number(v.scale);
    return { code: use(code), min: Number.isFinite(v.min) ? v.min : 0, max: Number.isFinite(v.max) ? v.max : 100, step: Number.isFinite(v.step) ? v.step : 1, divide: 10 ** (Number.isFinite(scale) ? scale : 0), unit: String(v.unit ?? '') };
  };
  /** A function with named values. */
  const choice = (code) => ({ code: use(code), range: Array.isArray(spec(code).range) ? spec(code).range.map(String) : [] });
  const category = record?.category ?? '';
  let kind = null;
  let trial = false;

  // --- Kinds with a meaning of their own (trial) ---------------------------------------------
  if (CLIMATE_KINDS[category] && has('switch') && (has('temp_set') || has('temp_current'))) {
    kind = 'climate';
    trial = true;
    const fan = find(['fan_speed_enum', 'windspeed', 'level']);
    const swing = find(['switch_horizontal', 'switch_vertical', 'shake', 'swing']);
    const current = find(['temp_current', 'upper_temp']);
    parts.push({
      key: 'climate', type: 'climate', label: null, sub: CLIMATE_KINDS[category], code: use('switch'),
      mode: has('mode') ? choice('mode') : null,
      target: has('temp_set') ? number('temp_set') : null,
      current: current ? number(current) : null,
      fan: fan && typeOf(fan) !== 'Boolean' ? (typeOf(fan) === 'Integer' ? number(fan) : choice(fan)) : null,
      swing: swing ? use(swing) : null,
    });
  } else if (FAN_KINDS.has(category) && find(['switch_fan', 'fan_switch', 'switch'])) {
    kind = 'fan';
    trial = true;
    const speed = find(['fan_speed_percent', 'fan_speed', 'fan_speed_enum']);
    const swing = find(['switch_horizontal', 'switch_vertical']);
    parts.push({
      key: 'fan', type: 'fan', label: null, code: use(find(['switch_fan', 'fan_switch', 'switch'])),
      speed: speed ? (typeOf(speed) === 'Integer' ? number(speed) : choice(speed)) : null,
      swing: swing ? use(swing) : null,
      direction: has('fan_direction') ? choice('fan_direction') : null,
    });
    const lamp = find(['light', 'switch_led']);
    if (lamp) {
      const level = find(['bright_value', 'bright_value_v2']);
      parts.push({ key: 'light', type: 'light', label: 'Light', code: use(lamp), bright: level ? number(level) : null });
    }
  } else if (COVER_KINDS.has(category) && find(['control', 'mach_operate', 'percent_control', 'position'])) {
    kind = 'cover';
    trial = true;
    const control = find(['control', 'mach_operate']);
    const target = find(['percent_control', 'position']);
    parts.push({
      key: 'cover', type: 'cover', label: null, code: control ? use(control) : null,
      control: control ? choice(control) : null,
      target: target ? number(target) : null,
      position: has('percent_state') ? number('percent_state') : null,
    });
  } else if (category === 'ckmkzq' && has('switch_1')) {
    kind = 'cover';
    trial = true;
    parts.push({ key: 'garage', type: 'garage', label: null, code: use('switch_1'), contact: has('doorcontact_state') ? use('doorcontact_state') : null });
  } else if (category === 'kj' && has('switch')) {
    kind = 'air';
    trial = true;
    const speed = find(['fan_speed_enum', 'speed']);
    parts.push({ key: 'purifier', type: 'purifier', label: null, code: use('switch'), mode: has('mode') ? choice('mode') : null, speed: speed ? (typeOf(speed) === 'Integer' ? number(speed) : choice(speed)) : null,
      lock: typeOf('child_lock') === 'Boolean' && has('child_lock') ? use('child_lock') : null });
    // The filter's life, only when the device gives it as a percent left: days left are not turned
    // into a percent by guessing.
    const life = find(['filter', 'filter_life']);
    // A percent is what the device calls a percent; without a unit, only a scale that ends at 100.
    const lifeUnit = String(spec(life).unit ?? '').trim().toLowerCase();
    const percent = lifeUnit === '%' || lifeUnit === 'percent' || (lifeUnit === '' && Number(spec(life).max) === 100);
    if (life && typeOf(life) === 'Integer' && percent) {
      parts.push({ key: 'filter', type: 'filter', label: 'Filter', life: number(life), reset: typeOf('filter_reset') === 'Boolean' && functions.filter_reset ? use('filter_reset') : null });
    }
  } else if ((category === 'jsq' || category === 'cs') && has('switch')) {
    kind = 'air';
    trial = true;
    const dry = category === 'cs';
    const target = find(dry ? ['dehumidify_set_value', 'humidity_set'] : ['humidity_set']);
    const current = find(dry ? ['humidity_indoor', 'humidity_current'] : ['humidity_current', 'humidity_indoor']);
    parts.push({ key: 'humidity', type: 'humidifier', label: null, dry, code: use('switch'), target: target ? number(target) : null, current: current ? number(current) : null });
  } else if (VALVE_KINDS.has(category) && find(['switch', 'switch_1'])) {
    kind = 'valve';
    trial = true;
    parts.push({ key: 'valve', type: 'valve', label: null, code: use(find(['switch', 'switch_1'])) });
  }

  // --- Star projectors: background, lasers and rotation, each a part of its own (trial) ---------
  if (!kind && STAR_PROJECTORS.has(String(record?.productId ?? ''))) {
    kind = 'light';
    trial = true;
    for (const [code, dp] of Object.entries(PROJECTOR_DP)) {
      dps[code] = Number.isFinite(record?.dpMap?.[code]?.dp) ? record.dpMap[code].dp : dp;
      used.add(code);
    }
    // Each light shows on only while the projector itself is on; switching one on switches it on.
    parts.push({ key: 'background', type: 'light', label: 'Background', first: true, code: 'background_switch', master: 'switch_led', mode: 'work_mode', colour: { code: 'colour_data_v2', v2: true }, bright: null });
    parts.push({ key: 'laser', type: 'light', label: 'Laser', code: 'laser_switch', master: 'switch_led', bright: { code: 'bright_value_v2', min: 10, max: 1000 } });
    // The stars turn whenever the projector is on, so the fan's switch is the projector's own.
    parts.push({ key: 'rotation', type: 'fan', label: 'Rotation', code: 'switch_led', speed: { code: 'star_speed', min: 10, max: 1000, step: 1, divide: 1, unit: '' }, swing: null, direction: null });
  }

  // --- Lights and dimmers: a level with the switch that goes with it --------------------------
  if (!kind) {
    for (const code of commands) {
      const m = /^bright_value(?:_v2)?(?:_(\d))?$/.exec(code);
      if (!m || used.has(code)) {
        continue;
      }
      const n = m[1];
      const power = (n ? [`switch_led_${n}`, `switch_${n}`] : ['switch_led', 'switch', 'switch_led_1', 'switch_1']).find((c) => commands.includes(c) && !used.has(c));
      if (!power) {
        continue;
      }
      const range = spec(code);
      const part = {
        key: n ? `light_${n}` : 'light', type: 'light', label: n ? `Light ${n}` : null, code: use(power),
        bright: { code: use(code), min: Number.isFinite(range.min) ? range.min : 10, max: Number.isFinite(range.max) ? range.max : 1000 },
      };
      if (!n) {
        const temp = find(['temp_value_v2', 'temp_value']);
        const colour = find(['colour_data_v2', 'colour_data']);
        if (temp && LIGHT_KINDS.has(category)) {
          part.temp = number(temp);
          trial = true;
        }
        if (colour) {
          part.colour = { code: use(colour), v2: colour.endsWith('_v2') || part.bright.max > 255 };
          trial = true;
        }
        if ((part.temp || part.colour) && has('work_mode')) {
          part.mode = use('work_mode');
        }
      }
      parts.push(part);
    }

    // What simply switches on and off.
    const outlet = OUTLET_KINDS.has(category);
    const switches = commands.filter((c) => !used.has(c) && /^switch(?:_\d+|_usb\d+|_led(?:_\d)?)?$/.test(c) && (typeOf(c) ?? 'Boolean') === 'Boolean');
    // A USB port is known by its code, or by the name the account gives the function ("USB 1").
    const isUsb = (c) => /usb/i.test(c) || /usb/i.test(`${functions[c]?.name ?? ''} ${functions[c]?.desc ?? ''}`);
    const plain = switches.filter((c) => !isUsb(c));
    const usb = switches.filter(isUsb);
    const before = parts.length;
    for (const code of switches) {
      const n = /(\d+)$/.exec(code)?.[1];
      let label = null;
      if (switches.length > 1 || before) {
        if (isUsb(code)) {
          label = usb.length > 1 ? `USB ${usb.indexOf(code) + 1}` : 'USB';
        } else if (/led/.test(code)) {
          label = 'Light';
        } else if (plain.length > 1) {
          label = `Switch ${n ?? plain.indexOf(code) + 1}`;
        } else {
          // The one socket beside its USB ports carries the device's own name.
          label = usb.length && !before ? null : 'Switch';
        }
      }
      // Several switches in one device are outlets whatever its kind: Apple Home opens them on round
      // buttons, like a power strip.
      const type = /led/.test(code) ? 'light' : (outlet || switches.length > 1 ? 'outlet' : 'switch');
      parts.push({ key: code, type, label, code: use(code) });
    }
    // One light needs no number: alone it carries the device's name, beside other parts it is "Light".
    const lights = parts.filter((p) => p.type === 'light' && p.bright);
    if (lights.length === 1) {
      lights[0].label = parts.length > 1 ? 'Light' : null;
    }
    if (parts.length) {
      kind = parts.some((p) => p.type === 'light') && !parts.some((p) => p.type === 'outlet') ? 'light'
        : (outlet ? 'outlet' : (LIGHT_KINDS.has(category) ? 'light' : 'switch'));
    }
  }

  // --- Wireless buttons: each button a part; a press is passed on as an event (trial) ---------
  const presses = [...all].map((code) => [code, PRESS_CODE.exec(code)]).filter(([code, m]) => m && typeOf(code) !== 'Boolean')
    .map(([code, m]) => ({ code, n: Number(m[1] ?? m[2] ?? m[3]) })).sort((x, y) => x.n - y.n);
  if (presses.length && (BUTTON_KINDS.has(category) || !parts.length)) {
    kind ??= 'button';
    trial = true;
    const seen = new Set();
    for (const { code, n } of presses) {
      if (seen.has(n)) {
        continue; // the same button under two names: the first is used
      }
      seen.add(n);
      parts.push({ key: `button_${n}`, type: 'button', label: `Button ${n}`, index: n, code: use(code), range: Array.isArray(spec(code).range) ? spec(code).range.map(String) : [] });
    }
    const buttons = parts.filter((p) => p.type === 'button');
    if (buttons.length === 1) {
      buttons[0].label = null; // a single button carries the device's name alone
    }
    const cell = find(BATTERY_CODES);
    if (cell) {
      parts.push({ key: 'battery', type: 'battery', label: 'Battery', code: use(cell), state: false });
    }
  }

  // --- Infrared remote hub: a switch for each button it was taught (trial) --------------------
  if (REMOTE_KINDS.has(category) && !parts.length) {
    kind = 'remote';
    trial = true;
    dps.ir_send = IR_SEND_DP;
    dps.ir_learnt = IR_LEARNT_DP;
    for (const b of Array.isArray(record?.irButtons) ? record.irButtons : []) {
      if (b?.id && b?.code) {
        parts.push({ key: `ir_${b.id}`, type: 'irbutton', label: String(b.name || 'Button').slice(0, 40), alone: true, code: 'ir_send', ir: String(b.code) });
      }
    }
  }

  // --- Sensors: what the device measures or detects, whatever its kind ------------------------
  const controls = parts.length;
  // What a part already shows of itself (a thermostat's room temperature) is not shown again.
  for (const p of parts) {
    if (p.current?.code) {
      used.add(p.current.code);
    }
  }
  for (const s of SENSORS) {
    const code = s.codes.find((c) => has(c) && !used.has(c));
    if (!code || (s.sensor === 'contact' && parts.some((p) => p.type === 'garage'))) {
      continue;
    }
    const level = s.level ? find(s.level) : null;
    parts.push({
      key: `sensor_${code}`, type: 'sensor', sensor: s.sensor, label: controls ? s.label : null, name: s.label,
      code: use(code), on: s.on ?? null, ...(s.number ? { number: number(code) } : {}), ...(level ? { level: number(level) } : {}),
    });
  }
  if (category === 'ldcg' && has('bright_value') && !used.has('bright_value')) {
    parts.push({ key: 'sensor_bright_value', type: 'sensor', sensor: 'light', label: controls ? 'Light Level' : null, name: 'Light Level', code: use('bright_value'), number: number('bright_value') });
  }
  const sensors = parts.filter((p) => p.type === 'sensor');
  if (sensors.length) {
    trial = true;
    kind ??= 'sensor';
    // Several sensors in one device: each says what it is.
    if (sensors.length > 1) {
      for (const p of sensors) {
        p.label ??= p.name;
      }
    }
    const battery = find(BATTERY_CODES);
    if (!controls && (battery || has('battery_state')) && !parts.some((p) => p.type === 'battery')) {
      parts.push({ key: 'battery', type: 'battery', label: 'Battery', code: use(battery ?? 'battery_state'), state: !battery });
    }
  }

  // The parts in the device's own order: what it controls, then what it reads.
  const rank = (p) => (p.first ? -1 : p.type === 'sensor' || p.type === 'battery' ? 2 : p.type === 'light' && p.bright ? 0 : 1);
  parts.sort((a, b) => rank(a) - rank(b) || (dps[a.code] ?? 999) - (dps[b.code] ?? 999));
  for (const p of parts) {
    p.dp = dps[p.code] ?? null;
    if (p.bright) {
      p.bright.dp = dps[p.bright.code] ?? null;
    }
  }

  // Adaptive Lighting (HomeKit): Apple Home moves a light's warmth through the day. Offered, when
  // ticked, for a light that has both a brightness and a warmth; it adds no control of its own.
  const adapts = parts.find((p) => p.type === 'light' && p.temp && p.bright);
  if (adapts) {
    parts.push({ key: 'adaptive', type: 'adaptive', label: 'Adaptive Lighting', of: adapts.key, optIn: true });
  }

  // "Inching" in the Tuya app: the device switches itself off a set time after it is switched on.
  // Offered as a switch that turns the feature on and off; the time stays as set in the app.
  if (parts.length && has('switch_inching') && Number.isFinite(record?.dpMap?.switch_inching?.dp)) {
    dps.switch_inching = record.dpMap.switch_inching.dp;
    parts.push({ key: 'inching', type: 'inching', label: 'Inching', code: 'switch_inching', dp: dps.switch_inching, optIn: true });
  }
  // Time left, as a number in Apple Home. Apple gives a plug no place for it, so each is offered
  // (shown when ticked) as a light sensor whose figure is the minutes left. Two different things,
  // each with its own figure:
  // - the timer: a time set once, after which the switch changes over (on to off, or off to on);
  // - the auto-off: every time the switch comes on, it goes off by itself after the set time.
  const switches = parts.filter((p) => (p.type === 'outlet' || p.type === 'switch') && /^switch(?:_(?:\d+|usb\d+))?$/.test(p.code ?? ''));
  for (const part of switches) {
    const suffix = /^switch(.*)$/.exec(part.code)[1];
    const before = part.label ? `${part.label} ` : '';
    const code = `countdown${suffix}`;
    const v = spec(code);
    const dp = record?.dpMap?.[code]?.dp;
    if (functions[code]?.type === 'Integer' && ['', 's', 'sec', 'second', 'seconds', '秒'].includes(String(v.unit ?? '').toLowerCase()) && Number.isFinite(dp)) {
      dps[code] = dp;
      const scale = Number(v.scale);
      parts.push({ key: `timer${suffix}`, type: 'timer', label: `${before}Timer`, owner: part.key, tail: 'Timer', short: 'Tmr', code, dp, divide: 10 ** (Number.isFinite(scale) ? scale : 0), optIn: true });
    }
    // The device counts its auto-off without a word: the time left is worked out from the set
    // time and the moment the switch came on. Its place in the device's setting is the switch's.
    if (Number.isFinite(dps.switch_inching)) {
      parts.push({ key: `autooff${suffix}`, type: 'autooff', label: `${before}Inch`, owner: part.key, tail: 'Inch', short: 'Inch', of: part.code, inching: 'switch_inching', channel: switches.indexOf(part), optIn: true });
    }
  }
  // Power readings the device reports (watts, volts, amps, energy used), each with its own scale.
  const readings = {};
  for (const [name, code, usualScale, extra] of [['power', 'cur_power', 1, 1], ['voltage', 'cur_voltage', 1, 1], ['current', 'cur_current', 0, 1000], ['energy', 'add_ele', 3, 1]]) {
    const dp = record?.dpMap?.[code]?.dp;
    if (Number.isFinite(dp)) {
      const scale = Number(parseValues(record?.statusRange?.[code]?.values).scale);
      dps[code] = dp;
      readings[name] = { code, dp, divide: (10 ** (Number.isFinite(scale) ? scale : usualScale)) * extra };
    }
  }
  if (parts.length && Object.keys(readings).length) {
    parts.push({ key: 'readings', type: 'readings', label: 'Power readings', readings, kinds: Object.keys(readings) });
  }

  let reason = null;
  if (kind === 'remote') {
    // Shown as soon as it has been taught a button; reached on the home network alone.
    reason = record?.localKey ? null : 'no_key';
    return { kind, parts, dps, supported: !reason, reason, guessed: false, trial: true, cloudOnly: false };
  }
  if (record?.incomplete?.length) {
    // Tuya did not give all its details when it was brought: it is not judged until it is brought again.
    reason = 'incomplete';
  } else if (!parts.length) {
    reason = 'unsupported_kind';
  } else if (record?.sub) {
    reason = 'through_hub';
  } else if (!record?.localKey) {
    reason = 'no_key';
  } else if (cloudOnly) {
    reason = 'cloud_only';
  }
  return { kind: kind ?? 'other', parts, dps, supported: parts.length > 0 && !reason, reason, guessed, trial, cloudOnly: Boolean(reason && reason !== 'unsupported_kind' && reason !== 'incomplete') };
}

/** HomeKit percent (0–100) ↔ the device's own level. */
/** Sensors Matter has a device type for (and the Matter side shows); the others stay in HomeKit. */
const MATTER_SENSORS = new Set(['contact', 'humidity', 'leak', 'motion', 'occupancy', 'temperature']);
const MATTER_PARTS = new Set(['outlet', 'light', 'inching', 'cover', 'climate', 'fan', 'valve', 'readings', 'button', 'irbutton']);

/**
 * Whether a part is shown over Matter when its device is. The settings page says so for each part;
 * what is really shown is decided by the Matter side from the HomeKit services (matter/side.js).
 */
export function overMatter(part) {
  return part.type === 'sensor' ? MATTER_SENSORS.has(part.sensor) : MATTER_PARTS.has(part.type);
}

export function levelToPercent(level, { max }) {
  if (!Number.isFinite(level)) {
    return 0;
  }
  return Math.max(1, Math.min(100, Math.round((level / max) * 100)));
}

export function percentToLevel(percent, { min, max }) {
  return Math.max(min, Math.min(max, Math.round((percent / 100) * max)));
}

/** One of a list of named values ↔ a HomeKit percent, in equal steps. */
export function choiceToPercent(value, range) {
  const i = range.indexOf(String(value));
  return i < 0 ? 0 : Math.round(((i + 1) / range.length) * 100);
}

export function percentToChoice(percent, range) {
  return range[Math.min(range.length - 1, Math.max(0, Math.round((percent / 100) * range.length) - 1))];
}

/**
 * A light's colour as the device keeps it. On the home network it is a string of hex digits
 * (hue, saturation, value: 4 digits each for the newer form; "rrggbb" then hue 4, saturation 2,
 * value 2 for the older); through the cloud it is JSON. Both are read; `null` when neither.
 */
export function readColour(value, v2) {
  const top = v2 ? 1000 : 255;
  if (value && typeof value === 'object') {
    return { h: Number(value.h) || 0, s: Math.round(((Number(value.s) || 0) / top) * 100), v: Math.round(((Number(value.v) || 0) / top) * 100) };
  }
  if (typeof value !== 'string' || !value) {
    return null;
  }
  if (value.trim().startsWith('{')) {
    try {
      return readColour(JSON.parse(value), v2);
    } catch {
      return null;
    }
  }
  if (/^[0-9a-f]{12}$/i.test(value)) {
    return { h: parseInt(value.slice(0, 4), 16), s: Math.round(parseInt(value.slice(4, 8), 16) / 10), v: Math.round(parseInt(value.slice(8, 12), 16) / 10) };
  }
  if (/^[0-9a-f]{14}$/i.test(value)) {
    return { h: parseInt(value.slice(6, 10), 16), s: Math.round((parseInt(value.slice(10, 12), 16) / 255) * 100), v: Math.round((parseInt(value.slice(12, 14), 16) / 255) * 100) };
  }
  return null;
}

function hsvToRgb(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return [f(5), f(3), f(1)];
}

/** A colour (hue 0–360, saturation and value 0–100) in both forms: for the home network and for the cloud. */
export function writeColour({ h, s, v }, v2) {
  const hex = (n, width) => Math.max(0, Math.round(n)).toString(16).padStart(width, '0');
  if (v2) {
    return { local: hex(h, 4) + hex(s * 10, 4) + hex(v * 10, 4), cloud: JSON.stringify({ h: Math.round(h), s: Math.round(s * 10), v: Math.round(v * 10) }) };
  }
  const [r, g, b] = hsvToRgb(h, s / 100, v / 100);
  return {
    local: hex(r, 2) + hex(g, 2) + hex(b, 2) + hex(h, 4) + hex((s / 100) * 255, 2) + hex((v / 100) * 255, 2),
    cloud: JSON.stringify({ h: Math.round(h), s: Math.round((s / 100) * 255), v: Math.round((v / 100) * 255) }),
  };
}

/** What follows the device's name is kept within this many letters where a shorter form exists. */
const NAME_TAIL_MAX = 9;

/**
 * The parts with the owner's own words for them (the word typed after the device's name for each
 * part; empty for the part that carries the device's name alone). A part that belongs to another
 * (the time left on a switch) is named after that switch as the owner named it, not as it came.
 * @param {object[]} parts
 * @param {Record<string, string>} [labels] part key -> the owner's word
 */
export function withLabels(parts, labels = {}) {
  const own = (part) => (part && part.key in labels ? String(labels[part.key] ?? '').trim() || null : part?.label ?? null);
  const byKey = new Map(parts.map((part) => [part.key, part]));
  return parts.map((part) => {
    if (part.key in labels || !part.owner) {
      return { ...part, label: own(part) };
    }
    // Kept short: Apple Home cuts a long name on its tile. After the word for the switch, the
    // shorter form is used when the two together would run long ("Charger Tmr", not "Charger Timer").
    const before = own(byKey.get(part.owner));
    const tail = before && part.short && `${before} ${part.tail}`.length > NAME_TAIL_MAX ? part.short : part.tail;
    return { ...part, label: [before, tail].filter(Boolean).join(' ') };
  });
}

/** The name of one part in Apple Home: the device's name first, then a short label. */
export function partName(deviceName, part) {
  // A button taught to a remote is named by what it does ("TV Power"), not after the remote.
  if (part.alone && part.label) {
    return part.label;
  }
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

/** Each switch's auto-off, in the order the device keeps them: [{on, seconds}]; null when the value is of another shape. */
export function inchingChannels(value) {
  if (inchingState(value) === null) {
    return null;
  }
  const bytes = Buffer.from(value, 'base64');
  const out = [];
  for (let i = 0; i < bytes.length; i += 3) {
    out.push({ on: (bytes[i] & 1) === 1, seconds: bytes.readUInt16BE(i + 1) });
  }
  return out;
}

/** The same value with another auto-off time for one switch (counted from 0), the others untouched; null when it cannot be done. */
export function inchingWithSeconds(value, seconds, channel = 0) {
  const s = Math.round(Number(seconds));
  const all = inchingChannels(value);
  if (!all || !Number.isInteger(channel) || channel < 0 || channel >= all.length || !Number.isFinite(s) || s < 1 || s > 65535) {
    return null;
  }
  const bytes = Buffer.from(value, 'base64');
  bytes.writeUInt16BE(s, channel * 3 + 1);
  return bytes.toString('base64');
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
