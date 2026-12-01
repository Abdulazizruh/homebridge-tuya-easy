/**
 * Finding Tuya devices on the home network. Every Tuya Wi-Fi device says who it is every few
 * seconds in a broadcast (UDP 6666 plain, 6667 encrypted with a published key): its ID, its IP
 * address and its protocol version. Listening is enough; nothing is sent.
 *
 * One listener serves every device of the bridge, so an IP address that changes is followed.
 * The sockets are opened with address reuse, so another Tuya plugin listening on the same ports
 * is not disturbed.
 */
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { MessageParser } = require('tuyapi/lib/message-parser');
const { UDP_KEY } = require('tuyapi/lib/config');

export const BROADCAST_PORTS = [6666, 6667];

/** One broadcast datagram → {id, ip, version, productKey}, or null when it is not one. */
export function parseBroadcast(message) {
  let parsed;
  try {
    parsed = new MessageParser({ key: UDP_KEY, version: '3.3' }).parse(message)[0];
  } catch {
    return null;
  }
  const p = parsed?.payload;
  if (!p || typeof p !== 'object' || !p.gwId || !p.ip) {
    return null;
  }
  return { id: String(p.gwId), ip: String(p.ip), version: String(p.version ?? parsed.version ?? '3.3'), productKey: p.productKey ?? null };
}

export class LanScanner extends EventEmitter {
  constructor({ ports = BROADCAST_PORTS, log = null } = {}) {
    super();
    this.ports = ports;
    this.log = log;
    this.sockets = [];
    this.seen = new Map(); // id -> {id, ip, version, productKey, at}
  }

  start() {
    if (this.sockets.length) {
      return;
    }
    for (const port of this.ports) {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socket.on('message', (message) => this.#onMessage(message));
      socket.on('error', (err) => {
        this.log?.debug?.(`Network listener on port ${port}: ${err.message}`);
        this.emit('listen-error', { port, error: err });
      });
      try {
        socket.bind(port);
        socket.unref?.();
        this.sockets.push(socket);
      } catch (err) {
        this.log?.debug?.(`Network listener on port ${port}: ${err.message}`);
      }
    }
  }

  #onMessage(message) {
    const found = parseBroadcast(message);
    if (!found) {
      return;
    }
    const before = this.seen.get(found.id);
    const entry = { ...found, at: Date.now() };
    this.seen.set(found.id, entry);
    if (!before || before.ip !== entry.ip || before.version !== entry.version) {
      this.emit('seen', entry, before ?? null);
    }
  }

  get(id) {
    return this.seen.get(id) ?? null;
  }

  stop() {
    for (const socket of this.sockets) {
      try { socket.close(); } catch { /* already closed */ }
    }
    this.sockets = [];
  }
}

/** Listen once for a while and say what was heard: for the settings page. */
export async function scanNetwork({ seconds = 8, ports = BROADCAST_PORTS } = {}) {
  const scanner = new LanScanner({ ports });
  scanner.start();
  await new Promise((resolve) => { setTimeout(resolve, seconds * 1000); });
  scanner.stop();
  return [...scanner.seen.values()];
}
