/** Elgato Eve's custom characteristics for power (W), voltage (V), current (A) and energy (kWh).
 * Apple's Home app ignores them; Eve and some other HomeKit apps show them. */
const cache = new WeakMap();

export function eveCharacteristics(hap) {
  if (cache.has(hap)) {
    return cache.get(hap);
  }
  const { Characteristic, Formats, Perms } = hap;
  const reading = (name, uuid, unit, maxValue, minStep) => class extends Characteristic {
    static UUID = uuid;
    constructor() {
      super(name, uuid, { format: Formats.FLOAT, unit, minValue: 0, maxValue, minStep, perms: [Perms.PAIRED_READ, Perms.NOTIFY] });
      this.value = this.getDefaultValue();
    }
  };
  const out = {
    Consumption: reading('Consumption', 'E863F10D-079E-48FF-8F27-9C2605A29F52', 'W', 100000, 0.1),
    Voltage: reading('Voltage', 'E863F10A-079E-48FF-8F27-9C2605A29F52', 'V', 1000, 0.1),
    ElectricCurrent: reading('Electric Current', 'E863F126-079E-48FF-8F27-9C2605A29F52', 'A', 1000, 0.001),
    TotalConsumption: reading('Total Consumption', 'E863F10C-079E-48FF-8F27-9C2605A29F52', 'kWh', 100000000, 0.001),
  };
  cache.set(hap, out);
  return out;
}
