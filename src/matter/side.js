// The Matter side of the bridge: a mirror of what the HomeKit side already holds.
//
// Every device is built once, as HomeKit services with their conversions (levels, colours,
// temperatures, positions). This module shows the same services over Matter: it reads their
// values, follows their changes, and passes a Matter command to the same setter HomeKit uses.
// So there is one rule for each conversion, and the HomeKit side does not know this exists.

import { heard } from '../homekit/parts.js';
import { UUID_NAMESPACE } from '../settings.js';

/** Eve's power characteristics, by their identifiers (see homekit/eve.js). */
const EVE = {
  power: 'E863F10D-079E-48FF-8F27-9C2605A29F52',
  voltage: 'E863F10A-079E-48FF-8F27-9C2605A29F52',
  current: 'E863F126-079E-48FF-8F27-9C2605A29F52',
  energy: 'E863F10C-079E-48FF-8F27-9C2605A29F52',
};
/** Matter asks that an energy total is not sent more often than about once a minute. */
const ENERGY_EVERY_MS = 60_000;
/** A registration that fails (the Matter server still starting) is tried again this often. */
const RETRY_MS = 5_000;
const RETRIES = 6;

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
/** Brightness in percent <-> a Matter level (1 to 254). */
const toLevel = (percent) => clamp(Math.round((num(percent) / 100) * 254), 1, 254);
const fromLevel = (level) => clamp(Math.round((num(level) / 254) * 100), 1, 100);

/**
 * How each HomeKit service is shown over Matter. `kind` picks the device type, `state` gives
 * the clusters from the service's present values, `handlers` take the commands, and `follow`
 * names the characteristics whose changes are passed on.
 * A service with no entry here stays in HomeKit only.
 */
function mappers(hap, matter) {
  const { Service: S, Characteristic: C } = hap;
  const T = matter.deviceTypes;
  const val = (service, type, fallback) => (service.testCharacteristic(type) ? service.getCharacteristic(type).value ?? fallback : fallback);
  const has = (service, type) => service.testCharacteristic(type);
  const props = (service, type) => service.getCharacteristic(type).props;
  const onOff = (put, type = C.On, on = true, off = false) => ({
    on: () => put(type, on),
    off: () => put(type, off),
  });

  // Power readings, where the plug has them (the same values the Eve app is given in HomeKit).
  // Declaring them is what makes Homebridge add Matter's electrical sensor to the plug.
  const reading = (s, id) => s.characteristics.find((c) => c.UUID === id) ?? null;
  const thousandths = (c) => (c && Number.isFinite(Number(c.value)) ? Math.round(Number(c.value) * 1000) : null);
  const plug = {
    kind: () => T.OnOffOutlet,
    follow: (s) => [s.getCharacteristic(C.On), ...Object.values(EVE).map((id) => reading(s, id)).filter(Boolean)],
    state: (s) => {
      const out = { onOff: { onOff: Boolean(val(s, C.On, false)) } };
      const [power, voltage, current, energy] = [EVE.power, EVE.voltage, EVE.current, EVE.energy].map((id) => reading(s, id));
      if (power || voltage || current) {
        out.electricalPowerMeasurement = {
          ...(power ? { activePower: thousandths(power) } : {}), // W -> mW
          ...(voltage ? { voltage: thousandths(voltage) } : {}), // V -> mV
          ...(current ? { activeCurrent: thousandths(current) } : {}), // A -> mA
        };
      }
      if (energy) {
        out.electricalEnergyMeasurement = { cumulativeEnergyImported: { energy: Math.round(num(energy.value) * 1_000_000) } }; // kWh -> mWh
      }
      return out;
    },
    handlers: (s, put) => ({ onOff: onOff(put) }),
  };

  const light = {
    kind: (s) => (has(s, C.Hue) ? T.ExtendedColorLight : has(s, C.ColorTemperature) ? T.ColorTemperatureLight : has(s, C.Brightness) ? T.DimmableLight : T.OnOffLight),
    follow: [C.On, C.Brightness, C.ColorTemperature, C.Hue, C.Saturation],
    state: (s) => {
      const out = { onOff: { onOff: Boolean(val(s, C.On, false)) } };
      if (has(s, C.Brightness)) {
        out.levelControl = { currentLevel: toLevel(val(s, C.Brightness, 100)), minLevel: 1, maxLevel: 254 };
      }
      if (has(s, C.ColorTemperature) || has(s, C.Hue)) {
        const warm = has(s, C.ColorTemperature) ? props(s, C.ColorTemperature) : { minValue: 153, maxValue: 500 };
        const mireds = clamp(Math.round(num(val(s, C.ColorTemperature, warm.minValue), warm.minValue)), warm.minValue, warm.maxValue);
        out.colorControl = {
          colorTemperatureMireds: mireds,
          colorTempPhysicalMinMireds: warm.minValue,
          colorTempPhysicalMaxMireds: warm.maxValue,
          coupleColorTempToLevelMinMireds: warm.minValue,
          startUpColorTemperatureMireds: null,
        };
        // Which of the two the light is showing now: a colour (0) or a white by its warmth (2).
        const coloured = has(s, C.Hue) && (!has(s, C.ColorTemperature) || num(val(s, C.Saturation, 0)) > 0);
        out.colorControl.colorMode = coloured ? 0 : 2;
        out.colorControl.enhancedColorMode = coloured ? 0 : 2;
        if (has(s, C.Hue)) {
          Object.assign(out.colorControl, {
            currentHue: clamp(Math.round((num(val(s, C.Hue, 0)) / 360) * 254), 0, 254),
            currentSaturation: clamp(Math.round((num(val(s, C.Saturation, 0)) / 100) * 254), 0, 254),
          });
        }
      }
      return out;
    },
    handlers: (s, put) => {
      const out = { onOff: onOff(put) };
      if (has(s, C.Brightness)) {
        const level = async ({ level: wanted }, alsoOn) => {
          await put(C.Brightness, fromLevel(wanted));
          if (alsoOn && !val(s, C.On, false)) {
            await put(C.On, true);
          }
        };
        out.levelControl = { moveToLevel: (a) => level(a ?? {}, false), moveToLevelWithOnOff: (a) => level(a ?? {}, true) };
      }
      if (has(s, C.ColorTemperature) || has(s, C.Hue)) {
        out.colorControl = {};
        if (has(s, C.ColorTemperature)) {
          const { minValue, maxValue } = props(s, C.ColorTemperature);
          out.colorControl.moveToColorTemperatureLogic = ({ colorTemperatureMireds }) => put(C.ColorTemperature, clamp(Math.round(num(colorTemperatureMireds, minValue)), minValue, maxValue));
        }
        if (has(s, C.Hue)) {
          const hue = (h) => put(C.Hue, clamp(Math.round((num(h) / 254) * 360), 0, 360));
          const sat = (v) => put(C.Saturation, clamp(Math.round((num(v) / 254) * 100), 0, 100));
          out.colorControl.moveToHueAndSaturationLogic = async ({ hue: h, saturation }) => { await hue(h); await sat(saturation); };
          out.colorControl.moveToHueLogic = ({ targetHue }) => hue(targetHue);
          out.colorControl.moveToSaturationLogic = ({ targetSaturation }) => sat(targetSaturation);
        }
      }
      return out;
    },
  };

  // HomeKit counts a covering by how open it is; Matter by how closed, in hundredths.
  const closed = (open) => clamp(Math.round((100 - num(open)) * 100), 0, 10000);
  const cover = {
    kind: () => T.WindowCovering,
    follow: [C.CurrentPosition, C.TargetPosition],
    state: (s) => ({
      windowCovering: {
        currentPositionLiftPercent100ths: closed(val(s, C.CurrentPosition, 0)),
        targetPositionLiftPercent100ths: closed(val(s, C.TargetPosition, val(s, C.CurrentPosition, 0))),
      },
    }),
    handlers: (s, put) => ({
      windowCovering: {
        upOrOpen: () => put(C.TargetPosition, 100),
        downOrClose: () => put(C.TargetPosition, 0),
        goToLiftPercentage: ({ liftPercent100thsValue }) => put(C.TargetPosition, clamp(Math.round(100 - num(liftPercent100thsValue) / 100), 0, 100)),
        ...(has(s, C.HoldPosition) ? { stopMotion: () => put(C.HoldPosition, true) } : {}),
      },
    }),
  };

  // A heater/cooler as a Matter thermostat. Auto is left out: Matter asks for a gap between the
  // heating and cooling points that these devices, with one set temperature, do not have.
  const climate = (() => {
    const HK = C.TargetHeaterCoolerState;
    const ways = (s) => {
      const valid = has(s, HK) ? props(s, HK).validValues ?? [HK.AUTO, HK.HEAT, HK.COOL] : [HK.COOL];
      const heat = valid.includes(HK.HEAT) && has(s, C.HeatingThresholdTemperature);
      const cool = (valid.includes(HK.COOL) || valid.includes(HK.AUTO)) && has(s, C.CoolingThresholdTemperature);
      return { heat, cool: cool || !heat };
    };
    const hundredths = (n) => Math.round(num(n) * 100);
    return {
      kind: (s) => {
        const { heat, cool } = ways(s);
        const features = [heat && 'Heating', cool && has(s, C.CoolingThresholdTemperature) && 'Cooling'].filter(Boolean);
        const server = matter.deviceRequirements?.Thermostat?.ThermostatServer;
        return features.length && server ? T.Thermostat.with(server.with(...features)) : T.Thermostat;
      },
      follow: [C.Active, HK, C.CurrentTemperature, C.CoolingThresholdTemperature, C.HeatingThresholdTemperature],
      state: (s) => {
        const { heat, cool } = ways(s);
        const target = val(s, HK, HK.COOL);
        const mode = !val(s, C.Active, 0) ? 0 : target === HK.HEAT && heat ? 4 : cool ? 3 : 4;
        const out = { systemMode: mode, controlSequenceOfOperation: heat && cool ? 4 : heat ? 2 : 0, externalMeasuredIndoorTemperature: hundredths(val(s, C.CurrentTemperature, 20)) };
        if (cool && has(s, C.CoolingThresholdTemperature)) {
          const p = props(s, C.CoolingThresholdTemperature);
          Object.assign(out, { occupiedCoolingSetpoint: hundredths(clamp(num(val(s, C.CoolingThresholdTemperature, p.minValue)), p.minValue, p.maxValue)), minCoolSetpointLimit: hundredths(p.minValue), maxCoolSetpointLimit: hundredths(p.maxValue) });
        }
        if (heat) {
          const p = props(s, C.HeatingThresholdTemperature);
          Object.assign(out, { occupiedHeatingSetpoint: hundredths(clamp(num(val(s, C.HeatingThresholdTemperature, p.minValue)), p.minValue, p.maxValue)), minHeatSetpointLimit: hundredths(p.minValue), maxHeatSetpointLimit: hundredths(p.maxValue) });
        }
        return { thermostat: out };
      },
      handlers: (s, put) => ({
        thermostat: {
          systemModeChange: async ({ systemMode }) => {
            if (systemMode === 0) {
              await put(C.Active, 0);
              return;
            }
            const wanted = systemMode === 4 ? HK.HEAT : systemMode === 3 ? HK.COOL : null;
            if (wanted === null || !(props(s, HK).validValues ?? [wanted]).includes(wanted)) {
              throw new Error('This device does not have that mode.');
            }
            await put(HK, wanted);
            if (!val(s, C.Active, 0)) {
              await put(C.Active, 1);
            }
          },
          ...(has(s, C.CoolingThresholdTemperature) ? { occupiedCoolingSetpointChange: ({ occupiedCoolingSetpoint }) => put(C.CoolingThresholdTemperature, num(occupiedCoolingSetpoint) / 100) } : {}),
          ...(has(s, C.HeatingThresholdTemperature) ? { occupiedHeatingSetpointChange: ({ occupiedHeatingSetpoint }) => put(C.HeatingThresholdTemperature, num(occupiedHeatingSetpoint) / 100) } : {}),
        },
      }),
    };
  })();

  const fan = {
    kind: () => T.Fan,
    follow: [C.Active, C.RotationSpeed],
    state: (s) => {
      const on = Boolean(val(s, C.Active, 0));
      const percent = on ? clamp(Math.round(num(val(s, C.RotationSpeed, 100), 100)), 1, 100) : 0;
      return { fanControl: { fanMode: !on ? 0 : percent <= 33 ? 1 : percent <= 66 ? 2 : 3, fanModeSequence: 0, percentSetting: percent, percentCurrent: percent } };
    },
    handlers: (s, put) => {
      const speed = async (percent) => {
        if (!percent) {
          await put(C.Active, 0);
          return;
        }
        if (has(s, C.RotationSpeed)) {
          await put(C.RotationSpeed, clamp(Math.round(percent), 1, 100));
        }
        if (!val(s, C.Active, 0)) {
          await put(C.Active, 1);
        }
      };
      return {
        fanControl: {
          percentSettingChange: ({ percentSetting }) => (percentSetting === null ? undefined : speed(num(percentSetting))),
          fanModeChange: ({ fanMode }) => speed({ 0: 0, 1: 33, 2: 66, 3: 100, 4: 100 }[fanMode] ?? 100),
        },
      };
    },
  };

  const valve = {
    kind: () => T.WaterValve,
    follow: [C.Active, C.InUse],
    state: (s) => {
      const open = Boolean(val(s, C.Active, 0));
      return { valveConfigurationAndControl: { currentState: open ? 1 : 0, targetState: open ? 1 : 0 } };
    },
    handlers: (s, put) => ({ valveConfigurationAndControl: { open: () => put(C.Active, 1), close: () => put(C.Active, 0) } }),
  };

  // A sensor is shown only from a real value: until its HomeKit value has been given one in this
  // run, Matter is told nothing (a contact is not sent as "closed", a leak sensor as "no leak").
  const sensor = (kind, follow, state) => ({ kind: () => kind, follow, real: follow, state, handlers: () => ({}) });
  // A wireless button: nothing to hold and nothing to command; each press is passed on as it comes.
  const button = { kind: () => T.GenericSwitch, follow: [], state: () => ({}), handlers: () => ({}), press: C.ProgrammableSwitchEvent };
  return new Map([
    [S.Outlet.UUID, plug],
    [S.Switch.UUID, plug],
    [S.Lightbulb.UUID, light],
    [S.WindowCovering.UUID, cover],
    [S.HeaterCooler.UUID, climate],
    [S.Fanv2.UUID, fan],
    [S.Valve.UUID, valve],
    ...(S.StatelessProgrammableSwitch && T.GenericSwitch ? [[S.StatelessProgrammableSwitch.UUID, button]] : []),
    // Matter's contact is true when closed; HomeKit's 0 is "contact detected", also closed.
    [S.ContactSensor.UUID, sensor(T.ContactSensor, [C.ContactSensorState], (s) => ({ booleanState: { stateValue: num(val(s, C.ContactSensorState, 0)) === 0 } }))],
    [S.LeakSensor.UUID, sensor(T.LeakSensor, [C.LeakDetected], (s) => ({ booleanState: { stateValue: num(val(s, C.LeakDetected, 0)) === 1 } }))],
    [S.MotionSensor.UUID, sensor(T.MotionSensor, [C.MotionDetected], (s) => ({ occupancySensing: { occupancy: { occupied: Boolean(val(s, C.MotionDetected, false)) } } }))],
    [S.OccupancySensor.UUID, sensor(T.MotionSensor, [C.OccupancyDetected], (s) => ({ occupancySensing: { occupancy: { occupied: num(val(s, C.OccupancyDetected, 0)) === 1 } } }))],
    [S.TemperatureSensor.UUID, sensor(T.TemperatureSensor, [C.CurrentTemperature], (s) => ({ temperatureMeasurement: { measuredValue: Math.round(num(val(s, C.CurrentTemperature, 0)) * 100) } }))],
    [S.HumiditySensor.UUID, sensor(T.HumiditySensor, [C.CurrentRelativeHumidity], (s) => ({ relativeHumidityMeasurement: { measuredValue: clamp(Math.round(num(val(s, C.CurrentRelativeHumidity, 0)) * 100), 0, 10000) } }))],
  ]);
}

/** A HomeKit service that only exists to show something HomeKit has no type for (time left). */
const homeKitOnly = (service) => /^(timer|autooff)/.test(service.subtype ?? '');

export class MatterSide {
  /**
   * @param {object} options
   * @param {import('homebridge').API} options.api
   * @param {import('homebridge').Logging} options.log
   * @param {string} options.plugin plugin identifier
   * @param {string} options.platform platform name
   */
  constructor({ api, log, plugin, platform, energyEveryMs = ENERGY_EVERY_MS, retryMs = RETRY_MS }) {
    this.energyEveryMs = energyEveryMs;
    this.retryMs = retryMs;
    this.api = api;
    this.matter = api.matter;
    this.log = log;
    this.plugin = plugin;
    this.platform = platform;
    this.maps = mappers(api.hap, api.matter);
    /** uuid -> what is registered in this run: { kind, targets } (targets are swapped on a reopen). */
    this.live = new Map();
    /** uuid -> accessory kept by Homebridge from an earlier run. */
    this.kept = new Map();
    /** device id -> the uuids shown for it, with what undoes their listeners. */
    this.shown = new Map();
    this.tries = new Map();
    this.timers = new Set();
    this.stopped = false;
  }

  /** Homebridge hands back what it kept; it is registered again (handlers are not kept) or swept. */
  configure(accessory) {
    this.kept.set(accessory.UUID, accessory);
  }

  uuid(deviceId, key) {
    return this.api.hap.uuid.generate(`${UUID_NAMESPACE}${deviceId}:matter:${key}`);
  }

  /**
   * Where a part of a device is over Matter: the accessory, and the part inside it when the
   * device is shown as one accessory with several parts.
   * @returns {{ uuid: string, partId?: string } | null}
   */
  where(deviceId, subtype) {
    return this.shown.get(deviceId)?.places.get(subtype) ?? null;
  }

  /**
   * Shows a device over Matter as HomeKit shows it: its parts held in one accessory (`group`),
   * or, where that is switched off for the device, one Matter accessory for each part.
   * @param {string} deviceId
   * @param {{ name: string, accessory: import('homebridge').PlatformAccessory, record: object, online: () => boolean, group?: boolean } | null} what
   *   null takes the device off Matter
   */
  async show(deviceId, what) {
    this.release(deviceId);
    if (this.stopped || !what) {
      return;
    }
    const { Characteristic: C, Service: S, CharacteristicEventTypes: E } = this.api.hap;
    const undo = [];
    const items = [];
    for (const service of what.accessory.services) {
      const map = this.maps.get(service.UUID);
      if (!map || !service.subtype || homeKitOnly(service)) {
        continue;
      }
      const put = async (characteristic, value) => {
        if (!what.online()) {
          throw new Error(`${what.name} is not reachable.`);
        }
        const c = service.getCharacteristic(characteristic);
        try {
          // The same setter HomeKit uses, so a refusal is known here.
          await (c.handleSetRequest ? c.handleSetRequest(value) : c.setValue(value));
        } catch {
          throw new Error(`${what.name} did not take the command.`);
        }
      };
      const named = service.testCharacteristic(C.ConfiguredName) ? service.getCharacteristic(C.ConfiguredName).value : service.testCharacteristic(C.Name) ? service.getCharacteristic(C.Name).value : null;
      items.push({
        service,
        map,
        type: map.kind(service),
        name: String(named || what.name).slice(0, 32),
        target: { handlers: map.handlers(service, put), state: () => map.state(service) },
      });
    }
    if (!items.length) {
      return;
    }
    // Several parts are held in one accessory, as HomeKit shows the device, unless the device
    // is set to show each part on its own.
    const whole = what.group === true && items.length > 1;
    const groups = whole ? [items] : items.map((i) => [i]);
    const info = what.accessory.getService(S.AccessoryInformation);
    const common = {
      manufacturer: String(info?.getCharacteristic(C.Manufacturer).value || 'Tuya').slice(0, 32),
      model: String(info?.getCharacteristic(C.Model).value || 'Tuya device').slice(0, 32),
    };
    const uuids = [];
    const fresh = [];
    const places = new Map();
    const ready = (group) => group.every(({ service, map }) => !map.real || map.real.every((type) => !service.testCharacteristic(type) || heard.has(service.getCharacteristic(type))));
    let waiting = false;
    for (const group of groups) {
      // The identity of a whole carries its shape, because a controller that meets the same
      // identity with other parts keeps a broken record of it; another shape is another accessory.
      const shape = group.map((i) => `${i.service.subtype}=${i.type.deviceType ?? i.type.name ?? ''}`).join(',');
      const uuid = whole ? this.uuid(deviceId, `whole:${shape}`) : this.uuid(deviceId, group[0].service.subtype);
      const kind = whole ? shape : group[0].type;
      const before = this.live.get(uuid);
      if (before && before.kind !== kind) {
        await this.#unregister([uuid]); // another kind now: a new endpoint
      }
      const targets = new Map(group.map((i) => [whole ? i.service.subtype : '', i.target]));
      group.forEach((i) => places.set(i.service.subtype, whole ? { uuid, partId: i.service.subtype } : { uuid }));
      if (this.live.has(uuid)) {
        this.live.get(uuid).targets = targets;
      } else if (!ready(group)) {
        // Taken over Matter once its first real value is in; until then what Matter has stays.
        waiting = true;
      } else {
        this.live.set(uuid, { kind, targets, device: deviceId });
        fresh.push(whole
          ? {
              ...common,
              UUID: uuid,
              displayName: String(what.name).slice(0, 32),
              deviceType: this.matter.deviceTypes.BridgedNode,
              serialNumber: String(deviceId).slice(0, 32),
              context: { device: deviceId, whole: true },
              parts: group.map((i) => ({
                id: i.service.subtype,
                displayName: i.name,
                deviceType: i.type,
                clusters: i.target.state(),
                handlers: this.#handlers(uuid, i.service.subtype, i.target.handlers),
              })),
            }
          : {
              ...common,
              UUID: uuid,
              displayName: group[0].name,
              deviceType: group[0].type,
              serialNumber: String(`${deviceId}-${group[0].service.subtype}`).slice(0, 32),
              context: { device: deviceId, part: group[0].service.subtype },
              clusters: group[0].target.state(),
              handlers: this.#handlers(uuid, '', group[0].target.handlers),
            });
      }
      uuids.push(uuid);
      // What the device reports reaches the HomeKit values first; their changes are passed on.
      let queued = false;
      const tell = () => {
        if (queued) {
          return;
        }
        queued = true;
        queueMicrotask(() => {
          queued = false;
          this.#push(uuid).catch(() => {});
        });
      };
      for (const { service, map } of group) {
        const followed = typeof map.follow === 'function'
          ? map.follow(service)
          : map.follow.filter((type) => service.testCharacteristic(type)).map((type) => service.getCharacteristic(type));
        for (const c of followed) {
          c.on(E.CHANGE, tell);
          undo.push(() => c.removeListener(E.CHANGE, tell));
        }
        if (map.press && service.testCharacteristic(map.press) && this.matter.switch?.emitGesture) {
          // HomeKit numbers a press 0 once, 1 twice, 2 held; Matter is told the same three by name.
          const pressed = ({ newValue }) => {
            const gesture = ['singlePress', 'doublePress', 'longPress'][Number(newValue)];
            if (gesture && !this.stopped) {
              Promise.resolve(this.matter.switch.emitGesture(uuid, gesture, whole ? { partId: service.subtype } : undefined)).catch(() => {});
            }
          };
          const c = service.getCharacteristic(map.press);
          c.on(E.CHANGE, pressed);
          undo.push(() => c.removeListener(E.CHANGE, pressed));
        }
      }
    }
    if (waiting) {
      // Looked at again each second; shown as a whole once every sensor has a real value.
      const look = setInterval(() => {
        if (!this.stopped && groups.every(ready)) {
          clearInterval(look);
          this.show(deviceId, what).catch(() => {});
        }
      }, 1000);
      look.unref?.();
      undo.push(() => clearInterval(look));
    }
    this.shown.set(deviceId, { uuids, undo, places });
    if (fresh.length) {
      try {
        await this.matter.registerPlatformAccessories(this.plugin, this.platform, fresh);
        fresh.forEach((a) => this.kept.delete(a.UUID));
        if (whole) {
          this.log.info(`[${what.name}] shown over Matter as one accessory holding its ${items.length} parts (${items.map((i) => i.name).join(', ')}).`);
        }
      } catch (err) {
        fresh.forEach((a) => this.live.delete(a.UUID));
        // The bridge's Matter server may still be starting: tried again a few times, quietly.
        const tries = (this.tries.get(deviceId) ?? 0) + 1;
        if (whole && tries === 1) {
          this.log.info(`[${what.name}] one accessory for its parts over Matter was not taken (${err.message}); trying again.`);
        }
        if (tries <= RETRIES && !this.stopped) {
          this.tries.set(deviceId, tries);
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            if (this.shown.has(deviceId)) {
              this.show(deviceId, what).catch(() => {});
            }
          }, RETRY_MS);
          timer.unref?.();
          this.timers.add(timer);
          return;
        }
        this.log.warn(`[${what.name}] could not be shown over Matter: ${err.message} HomeKit is not affected.`);
        return;
      }
      this.tries.delete(deviceId);
    }
    // Kept from an earlier run or shown a moment ago: brought to the present values.
    await Promise.all(uuids.map((uuid) => this.#push(uuid, true).catch(() => {})));
  }

  /** One set of handlers for the life of the endpoint; they call whatever is behind it now. */
  #handlers(uuid, part, shape) {
    const out = {};
    for (const [cluster, commands] of Object.entries(shape)) {
      out[cluster] = {};
      for (const name of Object.keys(commands)) {
        out[cluster][name] = async (args) => {
          const now = this.live.get(uuid)?.targets?.get(part)?.handlers?.[cluster]?.[name];
          if (!now || this.stopped) {
            throw new Error('The device is not open.');
          }
          return now(args ?? {});
        };
      }
    }
    return out;
  }

  /** Sends what changed since the last time (everything when `all`). */
  async #push(uuid, all = false) {
    const entry = this.live.get(uuid);
    if (!entry?.targets || this.stopped) {
      return;
    }
    entry.sent = all ? {} : entry.sent ?? {};
    entry.energyAt ??= {};
    let again = 0;
    for (const [part, target] of entry.targets) {
      for (const [cluster, attributes] of Object.entries(target.state())) {
        const key = `${part}/${cluster}`;
        const text = JSON.stringify(attributes);
        if (entry.sent[key] === text) {
          continue;
        }
        if (cluster === 'electricalEnergyMeasurement' && !all) {
          const wait = this.energyEveryMs - (Date.now() - (entry.energyAt[part] ?? 0));
          if (wait > 0) {
            // Kept for the end of the minute: sent then even when nothing else changes.
            again = again ? Math.min(again, wait) : wait;
            continue;
          }
        }
        try {
          await this.matter.updateAccessoryState(uuid, cluster, attributes, part || undefined);
          // Marked as sent only once it was: a value that did not go is tried again.
          entry.sent[key] = text;
          entry.fails = 0;
          if (cluster === 'electricalEnergyMeasurement') {
            entry.energyAt[part] = Date.now();
          }
        } catch (err) {
          this.log.debug?.(`Matter state not updated (${cluster}): ${err.message}`);
          entry.fails = (entry.fails ?? 0) + 1;
          if (entry.fails <= RETRIES) {
            again = again ? Math.min(again, this.retryMs) : this.retryMs;
          }
        }
      }
    }
    if (again) {
      this.#later(uuid, again + 20);
    }
  }

  /** One pending push for an accessory: what waits (an energy total, a value that did not go) is sent then. */
  #later(uuid, ms) {
    const entry = this.live.get(uuid);
    if (!entry || this.stopped) {
      return;
    }
    const due = Date.now() + ms;
    if (entry.pending) {
      if (entry.pendingAt <= due) {
        return; // one is already coming, sooner
      }
      clearTimeout(entry.pending);
      this.timers.delete(entry.pending);
    }
    entry.pendingAt = due;
    entry.pending = setTimeout(() => {
      this.timers.delete(entry.pending);
      entry.pending = null;
      this.#push(uuid).catch(() => {});
    }, ms);
    entry.pending.unref?.();
    this.timers.add(entry.pending);
  }

  /** The device is closed (to be opened again, or for good): its listeners go, its endpoints stay. */
  release(deviceId) {
    const shown = this.shown.get(deviceId);
    if (!shown) {
      return;
    }
    shown.undo.forEach((off) => off());
    shown.uuids.forEach((uuid) => { const e = this.live.get(uuid); if (e) { e.targets = null; } });
    this.shown.delete(deviceId);
  }

  async #unregister(uuids) {
    const list = uuids.filter((uuid) => this.live.has(uuid) || this.kept.has(uuid));
    if (!list.length) {
      return;
    }
    list.forEach((uuid) => { this.live.delete(uuid); this.kept.delete(uuid); });
    try {
      await this.matter.unregisterPlatformAccessories(this.plugin, this.platform, list.map((UUID) => ({ UUID, uuid: UUID })));
    } catch (err) {
      this.log.debug?.(`Matter accessory not removed: ${err.message}`);
    }
  }

  /** Whatever is registered, now or from an earlier run, and belongs to no device shown: removed. */
  async sweep(listed = new Set()) {
    const wanted = new Set([...this.shown.values()].flatMap((s) => s.uuids));
    // A device still in the settings that is not shown now (it cannot be reached) keeps its accessories.
    const ownerOf = (uuid) => this.live.get(uuid)?.device ?? this.kept.get(uuid)?.context?.device;
    const gone = [...new Set([...this.live.keys(), ...this.kept.keys()])].filter((uuid) => !wanted.has(uuid) && !listed.has(ownerOf(uuid)));
    await this.#unregister(gone);
    return gone.length;
  }

  stop() {
    this.stopped = true;
    this.timers.forEach((timer) => clearTimeout(timer));
    [...this.shown.keys()].forEach((id) => this.release(id));
  }
}
