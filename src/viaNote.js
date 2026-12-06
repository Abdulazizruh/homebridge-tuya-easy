// A short hop to the cloud and back is not news. In hybrid mode a device that
// misses one answer on the home network is reached through the cloud at once,
// and is usually back within seconds; written every time, that fills the log.
// The move is written only when it lasts, and the return only when the move was
// (or when the device was first said to be connected through the cloud).
export const VIA_SETTLE_MS = 60_000;

export class ViaNote {
  #timer = null;
  #told = false;

  /** `why` gives, in a sentence, what keeps the device off the home network ('' when not known). */
  constructor(write, settleMs = VIA_SETTLE_MS, why = () => '') {
    this.write = write;
    this.settleMs = settleMs;
    this.why = why;
  }

  #reason() {
    let text = '';
    try { text = String(this.why() ?? '').trim(); } catch { /* not known */ }
    return text ? ` On the home network: ${text.replace(/\.$/, '')}.` : '';
  }

  heard(via) {
    clearTimeout(this.#timer);
    this.#timer = null;
    if (via === 'cloud') {
      if (this.#told) {
        return;
      }
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.#told = true;
        this.write(`now reached through the cloud.${this.#reason()}`);
      }, this.settleMs);
      this.#timer.unref?.();
      return;
    }
    if (this.#told) {
      this.#told = false;
      this.write('now reached on the home network.');
    }
  }

  /** The log has just said where the device is reached: a return from there is news. */
  said(via) {
    clearTimeout(this.#timer);
    this.#timer = null;
    this.#told = via === 'cloud';
    if (this.#told) {
      // Still there after a while: said once, with what keeps it off the home network.
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.write(`still reached through the cloud.${this.#reason()}`);
      }, this.settleMs);
      this.#timer.unref?.();
    }
  }

  stop() {
    clearTimeout(this.#timer);
    this.#timer = null;
  }
}
