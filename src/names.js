/**
 * The last name given to each device in this plugin's settings, kept in the plugin's own folder
 * so a device removed and added again comes back with its name. Keyed on the device's own stable
 * ID. Nothing here leaves the Homebridge machine, and "Delete this plugin's data" removes it with
 * the rest.
 */
import { readJson, writeJson } from './storage.js';

/** Remember the names of the given devices (entries as saved in the settings). */
export function rememberNames(file, devices, now = Date.now()) {
  const saved = readJson(file) ?? {};
  let changed = false;
  for (const dev of devices ?? []) {
    const name = typeof dev?.name === 'string' ? dev.name.trim() : '';
    // A name left as the account gave it is not a name given here: not remembered.
    if (!dev?.id || !name || dev.nameSuggested) {
      continue;
    }
    const before = saved[dev.id];
    const entry = { name, savedAt: before?.name === name ? before.savedAt : new Date(now).toISOString() };
    if (JSON.stringify(entry) !== JSON.stringify(before)) {
      saved[dev.id] = entry;
      changed = true;
    }
  }
  if (changed) {
    writeJson(file, saved);
  }
  return saved;
}

/** The remembered name of one device, by its ID; null when none. */
export function rememberedName(saved, id) {
  return (id && saved?.[id]?.name) || null;
}
