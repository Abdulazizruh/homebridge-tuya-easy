/**
 * An infrared remote hub, from the settings page: teaching it a button and trying one out.
 *
 * The hub is reached on the home network for a moment, beside the bridge's own link. To learn,
 * it is told to listen; the owner points the original remote at it and presses the button, and
 * the hub says what it saw. That signal is kept by this plugin and played back when the button
 * is pressed in Apple Home. Trial: the way these hubs learn was taken from how they are known
 * to work, not tried on a real one here.
 */
import crypto from 'node:crypto';
import TuyAPI from 'tuyapi';
import { IR_LEARNT_DP, IR_SEND_DP, irCommand } from './capabilities/index.js';
import { readJson, writeJson } from './storage.js';

export const IR_LEARN_WAIT_MS = 20_000;
const control = (what) => JSON.stringify({ control: what });

async function withHub({ record, address, createDevice }, work) {
  if (!record?.localKey) {
    throw Object.assign(new Error('This device has no local key yet: bring your devices from the account first.'), { code: 'no_key' });
  }
  if (!address?.ip) {
    throw Object.assign(new Error('The remote has not been found on the home network yet. Check that it is powered and that the bridge is running, then try again.'), { code: 'not_found' });
  }
  const options = { id: record.id, key: record.localKey, ip: address.ip, version: String(address.version ?? '3.3'), issueGetOnConnect: false };
  const dev = createDevice ? createDevice(options) : new TuyAPI(options);
  dev.on('error', () => {});
  try {
    await dev.connect();
  } catch (err) {
    throw Object.assign(new Error(`The remote could not be reached at ${address.ip}: ${err?.message ?? err}`), { code: 'unreachable' });
  }
  const send = (value) => dev.set({ multiple: true, data: { [String(IR_SEND_DP)]: value } });
  try {
    return await work(dev, send);
  } finally {
    try { dev.disconnect(); } catch { /* already closed */ }
  }
}

/**
 * Listen for one button. Resolves with the signal the hub saw; rejects when none came in time.
 * @returns {Promise<string>}
 */
export function learnSignal(hub, { waitMs = IR_LEARN_WAIT_MS } = {}) {
  return withHub(hub, async (dev, send) => {
    let done;
    const seen = new Promise((resolve) => { done = resolve; });
    const take = (data) => {
      const value = data?.dps?.[String(IR_LEARNT_DP)];
      if (typeof value === 'string' && value.length > 8) {
        done(value);
      }
    };
    dev.on('data', take);
    dev.on('dp-refresh', take);
    let timer;
    try {
      await Promise.resolve(send(control('study_exit'))).catch(() => {});
      await send(control('study'));
      const signal = await Promise.race([seen, new Promise((resolve) => { timer = setTimeout(() => resolve(null), waitMs); })]);
      if (!signal) {
        throw Object.assign(new Error('No button was seen in time. Point the original remote at the device, close to it, and press the button once.'), { code: 'nothing_seen' });
      }
      return signal;
    } finally {
      clearTimeout(timer);
      await Promise.resolve(send(control('study_exit'))).catch(() => {});
    }
  });
}

/** Play a signal the hub was taught. */
export function playSignal(hub, code) {
  return withHub(hub, async (dev, send) => { await send(irCommand(code)); });
}

/** The buttons taught to a remote, as this plugin keeps them. */
export function taughtButtons(paths, id) {
  const list = readJson(paths.ir)?.devices?.[id];
  return Array.isArray(list) ? list.filter((b) => b?.id && b?.code) : [];
}

function save(paths, id, buttons) {
  const all = readJson(paths.ir) ?? {};
  const devices = { ...(all.devices ?? {}) };
  if (buttons.length) {
    devices[id] = buttons;
  } else {
    delete devices[id];
  }
  writeJson(paths.ir, { devices, savedAt: Date.now() });
}

export function addButton(paths, id, name, code) {
  const buttons = taughtButtons(paths, id);
  const button = { id: crypto.randomBytes(4).toString('hex'), name: String(name).trim().slice(0, 40), code };
  save(paths, id, [...buttons, button]);
  return button;
}

export function removeButton(paths, id, buttonId) {
  const buttons = taughtButtons(paths, id);
  const left = buttons.filter((b) => b.id !== buttonId);
  save(paths, id, left);
  return left.length !== buttons.length;
}
