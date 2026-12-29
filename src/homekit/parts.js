/**
 * How each part of a device shows in Apple Home: which HomeKit service it is, and how its values
 * go back and forth. A part reads and writes the device's function codes through `ctx`; whether a
 * value travels on the home network or through the cloud is not its concern.
 *
 * Kinds beyond plugs, switches and dimmers follow Tuya's standard function codes and are a trial.
 */
import { choiceToPercent, inFahrenheit, inchingChannels, irCommand, levelToPercent, percentToChoice, percentToLevel, pressOf, readColour, tempStep, writeColour } from '../capabilities/index.js';

const MIRED_WARM = 500;
const MIRED_COOL = 140;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const scaled = (value, n, fallback = 0) => (Number.isFinite(Number(value)) && value !== null && value !== undefined && value !== '' ? Number(value) / n.divide : fallback);

/** A speed that is a number or one of a list of named steps ↔ a HomeKit percent. */
const speedToPercent = (value, speed) => (speed.range ? choiceToPercent(value, speed.range) : levelToPercent(Number(value), speed));
const percentToSpeed = (percent, speed) => (speed.range ? percentToChoice(percent, speed.range) : percentToLevel(percent, { min: Math.max(speed.min, 1), max: speed.max }));

/** A switch is "watched" while it is looked at this often at least; a longer gap, and what happened in it is not known. */
const AUTO_OFF_WATCH_MS = 60_000;

/** A filter with this much life left, or less, asks to be changed. */
const FILTER_LOW_PERCENT = 10;

/** The HomeKit service a part is. */
export function serviceType(hap, part, parts) {
  const { Service } = hap;
  switch (part.type) {
    case 'light': return Service.Lightbulb;
    case 'outlet': return Service.Outlet;
    // The auto-off switch takes the shape of the parts beside it, so the round buttons stay round.
    case 'inching': return parts.some((p) => p.type === 'outlet') ? Service.Outlet : Service.Switch;
    case 'climate': return Service.HeaterCooler;
    case 'fan': return Service.Fanv2;
    case 'cover': return Service.WindowCovering;
    case 'garage': return Service.GarageDoorOpener;
    case 'purifier': return Service.AirPurifier;
    case 'filter': return Service.FilterMaintenance;
    case 'timer':
    case 'autooff': return Service.LightSensor;
    case 'humidifier': return Service.HumidifierDehumidifier;
    case 'valve': return Service.Valve;
    case 'battery': return Service.Battery;
    case 'button': return Service.StatelessProgrammableSwitch;
    case 'sensor':
      return {
        contact: Service.ContactSensor, motion: Service.MotionSensor, occupancy: Service.OccupancySensor, leak: Service.LeakSensor,
        smoke: Service.SmokeSensor, co: Service.CarbonMonoxideSensor, co2: Service.CarbonDioxideSensor, temperature: Service.TemperatureSensor,
        humidity: Service.HumiditySensor, airquality: Service.AirQualitySensor, light: Service.LightSensor,
      }[part.sensor] ?? Service.ContactSensor;
    default: return Service.Switch;
  }
}

/**
 * Wire one part to its service.
 * @param {{hap: object, read: (code: string, fallback?: any) => any, send: (codes: object) => Promise<void>, options: object}} ctx
 * @returns {() => void} shows the device's state on the service
 */
/**
 * The characteristics that have been given a real value in this run (a device's or the cloud's).
 * Over Matter, a sensor is told nothing until its value is in here (matter/side.js).
 */
export const heard = new WeakSet();

export function wirePart(ctx, part, service) {
  const { Characteristic: C } = ctx.hap;
  const { read, send } = ctx;
  // What a sensor measures or detects: told only once it has come in this run (deviceAccessory.js).
  const live = (code, fallback) => read(code, fallback, true);
  const on = () => read(part.code, false) === true;
  // A value neither the device nor the account has given yet. Where a guess would look like a
  // safe state (a door shut, no leak), Apple Home is told the device is not responding instead.
  const UNKNOWN = Symbol('unknown');
  const known = (code) => {
    const value = live(code, UNKNOWN);
    if (value === UNKNOWN) {
      throw new ctx.hap.HapStatusError(ctx.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    }
    return value;
  };
  const shows = [];
  const cleanups = [];
  /** A characteristic that is read from the device and, when `set` is given, written to it. */
  // A read that answers Apple Home: nothing old is told before the device's first values (deviceAccessory.js).
  const answer = (fn) => (ctx.answer ? ctx.answer(fn) : fn());
  const bind = (kind, get, set = null) => {
    const characteristic = service.getCharacteristic(kind);
    characteristic.onGet(() => answer(get));
    if (set) {
      characteristic.onSet((value) => set(value));
    }
    shows.push(() => {
      const value = answer(get);
      if (value !== undefined && value !== null && !Number.isNaN(value)) {
        heard.add(characteristic);
        characteristic.updateValue(value);
      }
    });
    return characteristic;
  };

  // Time left, in seconds, as a light sensor's figure: whole minutes, and the least it can say for none.
  const asMinutes = (seconds) => (seconds > 0 ? Math.max(1, Math.ceil(seconds / 60)) : 0.0001);
  // A figure that changes with time alone is shown again now and then, not only at a report.
  const keepShowing = () => {
    const show = shows.at(-1);
    const tick = setInterval(() => { try { show(); } catch { /* not reachable now */ } }, 15_000);
    tick.unref?.();
    cleanups.push(() => clearInterval(tick));
  };

  switch (part.type) {
    case 'light': {
      const colourNow = () => (part.colour ? readColour(read(part.colour.code, null), part.colour.v2) : null);
      // A light without a level of its own takes its brightness from its colour, whatever the mode.
      const inColour = () => Boolean(part.colour) && (!part.bright || (part.mode ? read(part.mode, 'white') === 'colour' : false));
      // A light inside a device with a main switch (a star projector) is on only while both are.
      const lit = () => on() && (!part.master || read(part.master, true) !== false);
      bind(C.On, lit, (v) => send({ [part.code]: Boolean(v), ...(part.master && v ? { [part.master]: true } : {}) }));
      if (part.bright || part.colour) {
        bind(C.Brightness, () => (inColour() ? clamp(colourNow()?.v ?? 100, 1, 100) : levelToPercent(Number(read(part.bright.code, part.bright.max)), part.bright)), (v) => {
          if (inColour()) {
            const c = colourNow() ?? { h: 0, s: 0 };
            return send({ [part.colour.code]: writeColour({ h: c.h, s: c.s, v: Number(v) }, part.colour.v2) });
          }
          return send({ [part.bright.code]: percentToLevel(Number(v), part.bright) });
        });
      }
      if (part.temp) {
        const span = Math.max(1, part.temp.max - part.temp.min);
        bind(C.ColorTemperature, () => clamp(Math.round(MIRED_WARM - ((Number(read(part.temp.code, part.temp.min)) - part.temp.min) / span) * (MIRED_WARM - MIRED_COOL)), MIRED_COOL, MIRED_WARM), (v) => send({
          ...(part.mode ? { [part.mode]: 'white' } : {}),
          [part.temp.code]: Math.round(part.temp.min + ((MIRED_WARM - Number(v)) / (MIRED_WARM - MIRED_COOL)) * span),
        })).setProps({ minValue: MIRED_COOL, maxValue: MIRED_WARM });
      }
      // Adaptive Lighting, when ticked: Apple Home then offers it in the light's own settings and
      // sets the warmth through the day by itself, through the warmth wired just above.
      if (part.temp && part.bright && ctx.adaptive?.has(part.key) && ctx.hap.AdaptiveLightingController && ctx.home) {
        ctx.control?.(ctx.home, new ctx.hap.AdaptiveLightingController(service, { controllerMode: ctx.hap.AdaptiveLightingControllerMode?.AUTOMATIC ?? 1 }));
      }
      if (part.colour) {
        // Apple Home sends hue and saturation one after the other: they leave together.
        // Every request that was merged is answered by the one command: none is left waiting.
        let pending = null;
        let timer = null;
        let waiters = [];
        const push = (change) => {
          pending = { ...(pending ?? colourNow() ?? { h: 0, s: 100, v: 100 }), ...change };
          clearTimeout(timer);
          return new Promise((resolve, reject) => {
            waiters.push({ resolve, reject });
            timer = setTimeout(() => {
              const colour = pending;
              const asked = waiters;
              pending = null;
              timer = null;
              waiters = [];
              send({ ...(part.mode ? { [part.mode]: 'colour' } : {}), [part.colour.code]: writeColour({ h: colour.h, s: colour.s, v: clamp(colour.v || 100, 1, 100) }, part.colour.v2) })
                .then(() => asked.forEach((w) => w.resolve()), (err) => asked.forEach((w) => w.reject(err)));
            }, 120);
          });
        };
        // The device was removed or its options changed before the command left.
        cleanups.push(() => {
          clearTimeout(timer);
          const asked = waiters;
          pending = null;
          timer = null;
          waiters = [];
          asked.forEach((w) => w.reject(new Error('The device was closed before the command left.')));
        });
        bind(C.Hue, () => (inColour() ? clamp(colourNow()?.h ?? 0, 0, 360) : 0), (v) => push({ h: Number(v) }));
        bind(C.Saturation, () => (inColour() ? clamp(colourNow()?.s ?? 0, 0, 100) : 0), (v) => push({ s: Number(v) }));
      }
      break;
    }

    case 'climate': {
      const range = part.mode?.range ?? [];
      const named = { cool: range.find((m) => /^(cold|cool)$/i.test(m)), heat: range.find((m) => /^(hot|heat)$/i.test(m)), auto: range.find((m) => /^auto$/i.test(m)) };
      const T = C.TargetHeaterCoolerState;
      // A unit with no named modes heats (heater, thermostat) or cools (air conditioner).
      const valid = [named.auto && T.AUTO, named.heat && T.HEAT, named.cool && T.COOL].filter((v) => v !== undefined && v !== false);
      const only = part.sub === 'ac' ? T.COOL : T.HEAT;
      const target = () => {
        const mode = part.mode ? String(read(part.mode.code, '')) : '';
        return mode === named.cool ? T.COOL : mode === named.heat ? T.HEAT : mode === named.auto ? T.AUTO : (valid[0] ?? only);
      };
      bind(C.Active, () => (on() ? 1 : 0), (v) => send({ [part.code]: v === 1 }));
      bind(C.CurrentHeaterCoolerState, () => {
        if (!on()) {
          return C.CurrentHeaterCoolerState.INACTIVE;
        }
        const now = target();
        return now === T.COOL ? C.CurrentHeaterCoolerState.COOLING : now === T.HEAT ? C.CurrentHeaterCoolerState.HEATING : C.CurrentHeaterCoolerState.IDLE;
      });
      bind(T, target, (v) => {
        const mode = v === T.COOL ? named.cool : v === T.HEAT ? named.heat : named.auto;
        return mode && part.mode ? send({ [part.mode.code]: mode }) : Promise.resolve();
      }).setProps({ validValues: valid.length ? valid : [only] });
      const temp = part.current ?? part.target;
      bind(C.CurrentTemperature, () => clamp(inFahrenheit(temp) ? Math.round(((scaled(read(temp.code, null), temp, 32) - 32) / 1.8) * 10) / 10 : scaled(read(temp.code, null), temp, 0), -270, 100));
      if (part.target) {
        // Apple Home counts in Celsius; a device that counts in Fahrenheit is converted both ways.
        const { step: minStep, fahrenheit } = tempStep(part.target, ctx.options?.tempStep);
        const toC = (n) => (fahrenheit ? Math.round(((n - 32) / 1.8) * 10) / 10 : n);
        // The ends of the dial sit on its step (Apple Home counts steps from the lowest value),
        // inside what the device takes.
        const tidy = (n) => Math.round(n * 10) / 10;
        const props = {
          minValue: tidy(Math.ceil(tidy(toC(part.target.min / part.target.divide) / minStep)) * minStep),
          maxValue: tidy(Math.floor(tidy(toC(part.target.max / part.target.divide) / minStep)) * minStep),
          minStep,
        };
        const onStep = (n) => Math.round(Math.round(n / minStep) * minStep * 10) / 10;
        const get = () => clamp(onStep(toC(scaled(read(part.target.code, null), part.target, part.target.min / part.target.divide))), props.minValue, props.maxValue);
        // What Apple Home sends is on the chosen step; the last rounding is to the nearest value
        // the device takes, within its range.
        const grid = Math.max(1, Number(part.target.step) || 1);
        const set = (v) => {
          const wanted = (fahrenheit ? Number(v) * 1.8 + 32 : Number(v)) * part.target.divide;
          return send({ [part.target.code]: clamp(Math.round(wanted / grid) * grid, part.target.min, part.target.max) });
        };
        const kinds = valid.length ? valid : [only];
        // The value kept from before is brought inside the new range first, so narrowing the
        // range is not reported as an illegal value.
        const dial = (type) => {
          const kept = service.getCharacteristic(type);
          kept.value = clamp(Number.isFinite(Number(kept.value)) ? onStep(Number(kept.value)) : props.minValue, props.minValue, props.maxValue);
          bind(type, get, set).setProps(props);
        };
        if (kinds.includes(T.COOL) || kinds.includes(T.AUTO)) {
          dial(C.CoolingThresholdTemperature);
        }
        if (kinds.includes(T.HEAT) || kinds.includes(T.AUTO)) {
          dial(C.HeatingThresholdTemperature);
        }
      }
      if (part.fan) {
        bind(C.RotationSpeed, () => speedToPercent(read(part.fan.code, null), part.fan), (v) => (Number(v) > 0 ? send({ [part.fan.code]: percentToSpeed(Number(v), part.fan) }) : Promise.resolve()));
      }
      if (part.swing) {
        bind(C.SwingMode, () => (read(part.swing, false) === true ? 1 : 0), (v) => send({ [part.swing]: v === 1 }));
      }
      break;
    }

    case 'fan': {
      bind(C.Active, () => (on() ? 1 : 0), (v) => send({ [part.code]: v === 1 }));
      if (part.speed) {
        bind(C.RotationSpeed, () => (on() ? speedToPercent(read(part.speed.code, null), part.speed) : 0), (v) => (Number(v) > 0 ? send({ [part.speed.code]: percentToSpeed(Number(v), part.speed) }) : Promise.resolve()));
      }
      if (part.swing) {
        bind(C.SwingMode, () => (read(part.swing, false) === true ? 1 : 0), (v) => send({ [part.swing]: v === 1 }));
      }
      if (part.direction?.range.length >= 2) {
        const [forward, reverse] = [part.direction.range.find((d) => /forward/i.test(d)) ?? part.direction.range[0], part.direction.range.find((d) => /reverse/i.test(d)) ?? part.direction.range[1]];
        bind(C.RotationDirection, () => (String(read(part.direction.code, forward)) === reverse ? 1 : 0), (v) => send({ [part.direction.code]: v === 1 ? reverse : forward }));
      }
      break;
    }

    case 'cover': {
      // Tuya counts most curtains from open (0) to closed (100); "Reversed" in the options turns that round.
      const flip = (value) => (ctx.options.reversed === true ? value : 100 - value);
      const named = part.control ? {
        open: part.control.range.find((c) => /^(open|ZZ)$/i.test(c)) ?? 'open',
        close: part.control.range.find((c) => /^(close|FZ)$/i.test(c)) ?? 'close',
      } : null;
      // Where the device tells no position: what a command of ours made it, once the command
      // worked, until the device reports another command (a wall switch); else what the device
      // last reported (open or close). Never known: Apple Home is told it is not responding.
      const unknown = () => new ctx.hap.HapStatusError(ctx.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
      const finite = (value) => {
        if (!Number.isFinite(value)) {
          throw unknown();
        }
        return value;
      };
      let asked = null;
      let ours = null; // the control value our command sent
      let reported = null; // open (100) or closed (0), from the device's own last report
      // A value not known (offline, or not given yet in this run) is "No Response": the error of
      // the read goes through, never a made-up 0 (closed) or 100 (open).
      const number = (value) => (value === null || value === undefined || value === '' ? NaN : Number(value));
      const position = () => {
        if (part.position) {
          return clamp(flip(Math.round(finite(number(live(part.position.code, null))))), 0, 100);
        }
        if (part.target) {
          const raw = number(read(part.target.code, null));
          if (Number.isFinite(raw)) {
            return clamp(flip(Math.round(raw)), 0, 100);
          }
          if (!named) {
            throw unknown();
          }
        }
        const last = named ? live(part.control.code, null) : null;
        if (last !== null && String(last) !== ours) {
          asked = null; // the device was moved another way
          ours = null;
        }
        if (String(last) === named?.open) {
          reported = 100;
        } else if (String(last) === named?.close) {
          reported = 0;
        }
        const now = asked ?? reported;
        if (now === null) {
          throw unknown();
        }
        return now;
      };
      bind(C.CurrentPosition, position);
      bind(C.TargetPosition, () => asked ?? position(), async (v) => {
        const want = Number(v);
        if (part.target && !(named && (want === 0 || want === 100))) {
          await send({ [part.target.code]: clamp(flip(want), part.target.min, part.target.max) });
          asked = want;
          return;
        }
        if (named) {
          const control = want >= 50 ? named.open : named.close;
          await send({ [part.control.code]: control });
          ours = control;
        } else {
          await send({ [part.target.code]: flip(want) });
        }
        asked = want; // only once the command worked
      });
      bind(C.PositionState, () => C.PositionState.STOPPED);
      break;
    }

    case 'garage': {
      const open = () => (part.contact ? known(part.contact) === true : known(part.code) === true);
      bind(C.TargetDoorState, () => (known(part.code) === true ? C.TargetDoorState.OPEN : C.TargetDoorState.CLOSED), (v) => send({ [part.code]: v === C.TargetDoorState.OPEN }));
      bind(C.CurrentDoorState, () => (open() ? C.CurrentDoorState.OPEN : C.CurrentDoorState.CLOSED));
      bind(C.ObstructionDetected, () => false);
      break;
    }

    case 'purifier': {
      const auto = part.mode?.range.find((m) => /^auto$/i.test(m));
      const manual = part.mode?.range.find((m) => /^manual$/i.test(m));
      bind(C.Active, () => (on() ? 1 : 0), (v) => send({ [part.code]: v === 1 }));
      bind(C.CurrentAirPurifierState, () => (on() ? C.CurrentAirPurifierState.PURIFYING_AIR : C.CurrentAirPurifierState.INACTIVE));
      bind(C.TargetAirPurifierState, () => (auto && String(read(part.mode.code, '')) === auto ? 1 : 0), (v) => {
        const mode = v === 1 ? auto : manual;
        return mode ? send({ [part.mode.code]: mode }) : Promise.resolve();
      });
      if (part.speed) {
        bind(C.RotationSpeed, () => (on() ? speedToPercent(read(part.speed.code, null), part.speed) : 0), (v) => (Number(v) > 0 ? send({ [part.speed.code]: percentToSpeed(Number(v), part.speed) }) : Promise.resolve()));
      }
      if (part.lock) {
        bind(C.LockPhysicalControls, () => (read(part.lock, false) === true ? 1 : 0), (v) => send({ [part.lock]: v === 1 }));
      }
      break;
    }

    case 'timer': {
      // Minutes left on the device's own timer, as the sensor's figure (Apple Home writes "lux"
      // after it). Counted down here from what the device last said, so it moves between reports.
      let seen = null;
      let at = Date.now();
      bind(C.CurrentAmbientLightLevel, () => {
        const raw = Number(read(part.code, 0));
        if (raw !== seen) {
          seen = raw;
          at = Date.now();
        }
        return asMinutes(Number.isFinite(raw) ? raw / part.divide - (Date.now() - at) / 1000 : 0);
      });
      keepShowing();
      break;
    }

    case 'autooff': {
      // Minutes left until the auto-off (inching). The device counts it without a word, so it is
      // worked out here: from the time set in the device and the moment the switch was seen to
      // come on. A switch already on when first seen has no known moment, and shows nothing until
      // it is switched again.
      // The figure is shown only when the moment is really known: the switch was watched going
      // from off to on. Found on after a time it was not watched (the bridge was down, or the
      // device out of reach), the moment is not known, and nothing is shown rather than a wrong time.
      const keep = ctx.keep ?? {};
      const onKey = `${part.key}:onAt`;
      let wasOn = null;
      let watchedAt = 0;
      bind(C.CurrentAmbientLightLevel, () => {
        const isOn = read(part.of, false) === true; // throws while the device is out of reach
        const now = Date.now();
        const channel = inchingChannels(read(part.inching, null))?.[part.channel];
        if (!isOn) {
          delete keep[onKey];
        } else if (wasOn === false) {
          if (now - watchedAt <= AUTO_OFF_WATCH_MS) {
            keep[onKey] = now;
          } else {
            delete keep[onKey];
          }
        } else if (wasOn === null && Number.isFinite(keep[onKey]) && !(channel?.on && keep[onKey] + channel.seconds * 1000 > now)) {
          delete keep[onKey]; // kept from before a restart, and its time is over: another turn of the switch
        }
        wasOn = isOn;
        watchedAt = now;
        return asMinutes(isOn && channel?.on && Number.isFinite(keep[onKey]) ? channel.seconds - (now - keep[onKey]) / 1000 : 0);
      });
      keepShowing();
      break;
    }

    case 'filter': {
      const left = () => {
        const value = Number(read(part.life.code, part.life.max));
        return Number.isFinite(value) ? clamp(Math.round((value / (part.life.max || 100)) * 100), 0, 100) : 100;
      };
      bind(C.FilterLifeLevel, left);
      bind(C.FilterChangeIndication, () => (left() <= FILTER_LOW_PERCENT ? 1 : 0));
      if (part.reset) {
        service.getCharacteristic(C.ResetFilterIndication).onSet(() => send({ [part.reset]: true }));
      }
      break;
    }

    case 'humidifier': {
      const State = C.CurrentHumidifierDehumidifierState;
      const Target = C.TargetHumidifierDehumidifierState;
      bind(C.Active, () => (on() ? 1 : 0), (v) => send({ [part.code]: v === 1 }));
      bind(State, () => (on() ? (part.dry ? State.DEHUMIDIFYING : State.HUMIDIFYING) : State.INACTIVE));
      bind(Target, () => (part.dry ? Target.DEHUMIDIFIER : Target.HUMIDIFIER), () => Promise.resolve())
        .setProps({ validValues: [part.dry ? Target.DEHUMIDIFIER : Target.HUMIDIFIER] });
      bind(C.CurrentRelativeHumidity, () => clamp(part.current ? scaled(read(part.current.code, null), part.current, 0) : 0, 0, 100));
      if (part.target) {
        bind(part.dry ? C.RelativeHumidityDehumidifierThreshold : C.RelativeHumidityHumidifierThreshold,
          () => clamp(scaled(read(part.target.code, null), part.target, 0), 0, 100),
          (v) => send({ [part.target.code]: clamp(Math.round(Number(v) * part.target.divide), part.target.min, part.target.max) }));
      }
      break;
    }

    case 'valve':
      service.setCharacteristic(C.ValveType, C.ValveType.GENERIC_VALVE);
      bind(C.Active, () => (on() ? 1 : 0), (v) => send({ [part.code]: v === 1 }));
      bind(C.InUse, () => (on() ? 1 : 0));
      break;

    case 'battery': {
      const level = () => {
        // Not held back: many sensors tell their battery only every few hours.
        const value = read(part.code, null);
        return part.state ? ({ low: 10, middle: 50, high: 100 }[String(value)] ?? 100) : clamp(Math.round(Number(value) || 0), 0, 100);
      };
      bind(C.BatteryLevel, level);
      bind(C.StatusLowBattery, () => (level() <= 15 ? 1 : 0));
      bind(C.ChargingState, () => C.ChargingState.NOT_CHARGEABLE);
      break;
    }

    case 'sensor': {
      const detected = () => { const now = known(part.code); return (part.on ?? [true]).some((v) => v === now || String(v) === String(now)); };
      const value = () => (part.number ? scaled(live(part.code, null), part.number, 0) : 0);
      switch (part.sensor) {
        case 'contact': bind(C.ContactSensorState, () => (detected() ? 1 : 0)); break;
        case 'motion': bind(C.MotionDetected, detected); break;
        case 'occupancy': bind(C.OccupancyDetected, () => (detected() ? 1 : 0)); break;
        case 'leak': bind(C.LeakDetected, () => (detected() ? 1 : 0)); break;
        case 'smoke': bind(C.SmokeDetected, () => (detected() ? 1 : 0)); break;
        case 'co':
          bind(C.CarbonMonoxideDetected, () => (detected() ? 1 : 0));
          if (part.level) { bind(C.CarbonMonoxideLevel, () => clamp(scaled(live(part.level.code, null), part.level, 0), 0, 100)); }
          break;
        case 'co2':
          bind(C.CarbonDioxideDetected, () => (detected() ? 1 : 0));
          if (part.level) { bind(C.CarbonDioxideLevel, () => clamp(scaled(live(part.level.code, null), part.level, 0), 0, 100000)); }
          break;
        case 'temperature': bind(C.CurrentTemperature, () => clamp(value(), -270, 100)); break;
        case 'humidity': bind(C.CurrentRelativeHumidity, () => clamp(value(), 0, 100)); break;
        case 'light': bind(C.CurrentAmbientLightLevel, () => clamp(value(), 0.0001, 100000)); break;
        case 'airquality':
          // Fine dust (PM2.5, µg/m³) as Apple Home's five steps.
          bind(C.AirQuality, () => { const pm = value(); return pm <= 35 ? 1 : pm <= 75 ? 2 : pm <= 115 ? 3 : pm <= 150 ? 4 : 5; });
          bind(C.PM2_5Density, () => clamp(value(), 0, 1000));
          break;
        default: break;
      }
      break;
    }

    case 'button': {
      // A press is an event: passed on when the device reports it, never read back as a state.
      const event = service.getCharacteristic(C.ProgrammableSwitchEvent);
      const kinds = [...new Set((part.range.length ? part.range : ['single_click', 'double_click', 'long_press']).map(pressOf))].sort();
      event.setProps({ validValues: kinds });
      if (C.ServiceLabelIndex) {
        service.getCharacteristic(C.ServiceLabelIndex).updateValue(part.index ?? 1);
      }
      ctx.reported?.((codes) => {
        if (part.code in codes) {
          event.sendEventNotification(pressOf(codes[part.code]));
        }
      });
      break;
    }

    case 'irbutton': {
      // One press sends the button's signal; the switch goes back off by itself a moment later.
      let timer = null;
      const characteristic = service.getCharacteristic(C.On);
      characteristic.onGet(() => false);
      characteristic.onSet(async (value) => {
        if (!value) {
          return;
        }
        await send({ [part.code]: irCommand(part.ir) });
        clearTimeout(timer);
        timer = setTimeout(() => characteristic.updateValue(false), 600);
        timer.unref?.();
      });
      cleanups.push(() => clearTimeout(timer));
      break;
    }

    default: // outlet, switch
      bind(C.On, on, (v) => send({ [part.code]: Boolean(v) }));
  }
  const show = () => shows.forEach((one) => one());
  show.stop = () => cleanups.forEach((clean) => clean());
  return show;
}
