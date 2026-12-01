/**
 * A device added by hand has no description from the account, so the owner says what it is.
 * Each kind here stands for the layout Tuya's own products of that kind most often use; a device
 * that differs is better brought from the account, which knows its real data points.
 */
const fn = (codes) => ({
  functions: Object.fromEntries(Object.entries(codes).map(([code, [, type, values]]) => [code, { type, values: JSON.stringify(values ?? {}) }])),
  dpMap: Object.fromEntries(Object.entries(codes).map(([code, [dp]]) => [code, { dp, local: true }])),
});
const level = (min, max) => ({ min, max, scale: 0, step: 1 });

const TEMPLATES = {
  'light-white': () => ({ category: 'dj', ...fn({
    switch_led: [20, 'Boolean'],
    bright_value_v2: [22, 'Integer', level(10, 1000)],
    temp_value_v2: [23, 'Integer', level(0, 1000)],
  }) }),
  'light-colour': () => ({ category: 'dj', ...fn({
    switch_led: [20, 'Boolean'],
    work_mode: [21, 'Enum', { range: ['white', 'colour', 'scene', 'music'] }],
    bright_value_v2: [22, 'Integer', level(10, 1000)],
    temp_value_v2: [23, 'Integer', level(0, 1000)],
    colour_data_v2: [24, 'Json', { h: level(0, 360), s: level(0, 1000), v: level(0, 1000) }],
  }) }),
  curtain: () => ({ category: 'cl', ...fn({
    control: [1, 'Enum', { range: ['open', 'stop', 'close'] }],
    percent_control: [2, 'Integer', level(0, 100)],
    percent_state: [3, 'Integer', level(0, 100)],
  }) }),
};

/** The kinds a device can be added as by hand, in the order the settings page lists them. */
export const MANUAL_TYPES = ['outlet', 'switch2', 'switch3', 'switch4', 'dimmer', 'light-white', 'light-colour', 'curtain'];

/**
 * What is kept for a device added by hand as `type`.
 * @returns {object|null} fields to merge into its record; null for a kind that is not known
 */
export function manualFields(type) {
  if (type === 'outlet' || type === 'dimmer') {
    return { category: null, manual: type === 'dimmer' ? { type: 'dimmer' } : { type: 'outlet', count: 1 } };
  }
  const gang = /^switch([2-4])$/.exec(type ?? '');
  if (gang) {
    return { category: null, manual: { type: 'outlet', count: Number(gang[1]) } };
  }
  return TEMPLATES[type]?.() ?? null;
}
