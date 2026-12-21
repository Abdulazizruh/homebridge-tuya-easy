/**
 * A report for support: what each device is and how the plugin reads it, with nothing that opens
 * or identifies a home. No keys, no tokens, no account, no addresses, no device names or rooms;
 * a device ID is cut to its last characters, and a text value is given by its length only.
 */
import { describeDevice } from './capabilities/index.js';
import { redactString, shortId } from './redact.js';

function shape(value) {
  if (typeof value === 'boolean' || typeof value === 'number' || value === null) {
    return value;
  }
  if (typeof value === 'string') {
    return `text(${value.length})`;
  }
  return typeof value;
}

function specs(map) {
  return Object.fromEntries(Object.entries(map ?? {}).map(([code, spec]) => [code, { type: spec?.type ?? null, values: typeof spec?.values === 'string' ? spec.values.slice(0, 400) : null }]));
}

/**
 * @param {{version: string, node: string, mode: string|null, linked: boolean, records: object[], entries: object[],
 *   addresses: object, running: object|null, bridgeRunning: boolean}} input
 */
export function buildReport({ version, node, mode, linked, records, entries, addresses, running, bridgeRunning }) {
  const online = new Set(running?.online ?? []);
  const cloud = new Set(running?.cloud ?? []);
  const added = new Map((entries ?? []).map((e) => [e.id, e]));
  return {
    plugin: 'homebridge-tuya-easy',
    version,
    node,
    madeAt: new Date().toISOString(),
    mode: mode ?? null,
    accountLinked: Boolean(linked),
    bridgeRunning: Boolean(bridgeRunning),
    devices: (records ?? []).map((record) => {
      const described = describeDevice(record);
      const entry = added.get(record.id);
      const problem = running?.problems?.[record.id];
      const known = new Set(Object.keys(described.dps ?? {}));
      return {
        device: shortId(record.id),
        category: record.category ?? null,
        product: record.productName ?? null,
        productId: record.productId ?? null,
        source: record.source ?? 'account',
        behindHub: Boolean(record.sub),
        hasLocalKey: Boolean(record.localKey),
        protocol: addresses?.[record.id]?.version ?? null,
        heardOnNetwork: Boolean(addresses?.[record.id]),
        added: Boolean(entry),
        options: entry ? { features: entry.features ?? null, reversed: entry.reversed ?? null, fixedAddress: Boolean(entry.host), fixedProtocol: entry.version ?? null } : null,
        reached: !bridgeRunning ? 'bridge not running' : online.has(record.id) ? (cloud.has(record.id) ? 'cloud' : 'local') : 'no',
        problem: problem ? { kind: problem.kind ?? null, protocol: problem.version ?? null, message: problem.message ? redactString(problem.message) : null } : null,
        shownAs: { kind: described.kind, trial: Boolean(described.trial), cloudOnly: Boolean(described.cloudOnly), supported: Boolean(described.supported), reason: described.reason ?? null, guessed: Boolean(described.guessed) },
        parts: described.parts.map((p) => ({ part: p.key, type: p.type, trial: Boolean(p.trial) })),
        used: described.dps,
        // What the device has that the plugin does not use: the first thing to look at for a new kind.
        unused: [...new Set([...Object.keys(record.functions ?? {}), ...Object.keys(record.statusRange ?? {})])].filter((code) => !known.has(code)),
        functions: specs(record.functions),
        reports: specs(record.statusRange),
        dataPoints: Object.fromEntries(Object.entries(record.dpMap ?? {}).map(([code, d]) => [code, { dp: d?.dp ?? null, local: d?.local !== false }])),
        // Sent on the home network but not listed by the account (filled while the bridge runs).
        heardNotListed: Object.fromEntries(Object.entries(running?.unlisted?.[record.id] ?? {}).map(([dp, value]) => [dp, typeof value === 'string' && /^text\(\d+\)$/.test(value) ? value : shape(value)])),
        lastValues: Object.fromEntries(Object.entries(record.status ?? {}).map(([code, value]) => [code, shape(value)])),
      };
    }),
  };
}
