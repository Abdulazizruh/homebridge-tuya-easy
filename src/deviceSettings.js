/**
 * Settings a device keeps for itself, changed from the device's options in the settings page and
 * not shown in Apple Home: what a plug does when power returns, its indicator light, its child
 * lock. Offered only when the account says the device has the function, with the choices the
 * account lists for it. They are sent through the account's cloud, like the Tuya app does.
 */
export const SETTING_CODES = ['relay_status', 'light_mode', 'child_lock'];

function range(spec) {
  try {
    const values = typeof spec?.values === 'string' ? JSON.parse(spec.values || '{}') : (spec?.values ?? {});
    return Array.isArray(values?.range) ? values.range.map(String) : [];
  } catch {
    return [];
  }
}

/** The settings a device has: [{code, type: 'bool'|'choice', options}] */
export function settingsOf(record) {
  const out = [];
  for (const code of SETTING_CODES) {
    const spec = record?.functions?.[code];
    if (!spec) {
      continue;
    }
    if (spec.type === 'Boolean') {
      out.push({ code, type: 'bool', options: [] });
    } else if (spec.type === 'Enum' && range(spec).length) {
      out.push({ code, type: 'choice', options: range(spec) });
    }
  }
  return out;
}

/** The value to send for a setting, or undefined when it is not one of the device's own choices. */
export function settingValue(record, code, value) {
  const setting = settingsOf(record).find((s) => s.code === code);
  if (!setting) {
    return undefined;
  }
  if (setting.type === 'bool') {
    return typeof value === 'boolean' ? value : undefined;
  }
  return setting.options.includes(String(value)) ? String(value) : undefined;
}
