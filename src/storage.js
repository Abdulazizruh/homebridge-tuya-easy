import fs from 'node:fs';
import path from 'node:path';
import { STORAGE_DIR_NAME } from './settings.js';

/** All paths this plugin owns. Everything lives under one folder so wiping or
 * removing the plugin can never touch another plugin's files. */
export function pluginPaths(homebridgeStoragePath) {
  const root = path.join(homebridgeStoragePath, STORAGE_DIR_NAME);
  return {
    root,
    credentials: path.join(root, 'credentials'),
    // The account link (tokens). Never in the settings, never in the log.
    account: path.join(root, 'credentials', 'account.json'),
    // What was brought from the account for each device: name, room, kind, local key, data points.
    devices: path.join(root, 'credentials', 'devices.json'),
    // Where each device was last found on the network (it may differ from the settings).
    addresses: path.join(root, 'addresses.json'),
    // The last name given to each device in the settings, kept after it is removed.
    names: path.join(root, 'names.json'),
    // Written every minute while this plugin's bridge runs, removed when it stops.
    running: path.join(root, 'running.json'),
    // Written by the settings page when the owner asks Apple Home to read the devices again.
    homeRefresh: path.join(root, 'home-refresh.json'),
    // Written by the same button when a device is drawn by another of its parts: put right then.
    mainFirst: path.join(root, 'main-first.json'),
    // The buttons taught to each infrared remote, by device: this plugin's own, never the account's.
    ir: path.join(root, 'ir-buttons.json'),
  };
}

export function ensureDir(dir, mode = 0o700) {
  fs.mkdirSync(dir, { recursive: true, mode });
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Atomic write: a crash mid-write never leaves a half file behind. */
export function writeJson(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** Whether this plugin's bridge is running now: its heartbeat is fresh. */
export const HEARTBEAT_MS = 60_000;
export function bridgeRunning(paths, now = Date.now()) {
  const beat = readJson(paths.running);
  return Boolean(beat && Number.isFinite(beat.at) && now - beat.at < HEARTBEAT_MS * 2.5);
}

/**
 * Delete this plugin's own data. Refuses anything that is not the plugin's
 * dedicated folder directly under the Homebridge storage path.
 * @returns {string[]} what was removed
 */
export function wipePluginData(homebridgeStoragePath) {
  const paths = pluginPaths(homebridgeStoragePath);
  const expected = path.join(path.resolve(homebridgeStoragePath), STORAGE_DIR_NAME);
  if (path.resolve(paths.root) !== expected || path.basename(expected) !== STORAGE_DIR_NAME) {
    throw new Error('Refusing to wipe: unexpected storage path.');
  }
  const removed = [];
  if (fs.existsSync(paths.root)) {
    fs.rmSync(paths.root, { recursive: true, force: true });
    removed.push(path.relative(homebridgeStoragePath, paths.root));
  }
  return removed;
}

/**
 * The devices as brought from the account, each infrared remote with the buttons it was taught.
 * @returns {Record<string, object>}
 */
export function readRecords(paths) {
  const records = readJson(paths.devices)?.devices ?? {};
  const taught = readJson(paths.ir)?.devices ?? {};
  for (const [id, buttons] of Object.entries(taught)) {
    if (records[id] && Array.isArray(buttons) && buttons.length) {
      records[id] = { ...records[id], irButtons: buttons };
    }
  }
  return records;
}

/**
 * The devices brought from the account, joined with what was kept: a device added by hand or from
 * another plugin is not lost, and a detail Tuya did not give this time (record.incomplete) is kept
 * from before rather than saved as empty.
 */
export function joinBrought(kept, list, at = Date.now()) {
  const devices = { ...(kept ?? {}) };
  for (const record of list) {
    const before = devices[record.id];
    const fresh = { ...record, source: 'account', broughtAt: at };
    let missing = [...(record.incomplete ?? [])];
    if (missing.includes('functions') && Object.keys(before?.functions ?? {}).length) {
      fresh.functions = before.functions;
      fresh.statusRange = before.statusRange ?? {};
      missing = missing.filter((x) => x !== 'functions');
    }
    if (missing.includes('dataPoints') && Object.keys(before?.dpMap ?? {}).length) {
      fresh.dpMap = before.dpMap;
      missing = missing.filter((x) => x !== 'dataPoints');
    }
    if (missing.length) {
      fresh.incomplete = missing;
    } else {
      delete fresh.incomplete;
    }
    devices[record.id] = fresh;
  }
  return devices;
}
