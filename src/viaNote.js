// A short hop to the cloud and back is not news. In hybrid mode a device that
// misses one answer on the home network is reached through the cloud at once,
// and is usually back within seconds; written every time, that fills the log.
// The move is written only when it lasts, and the return only when the move was
// (or when the device was first said to be connected through the cloud).
export const VIA_SETTLE_MS = 60_000;

export class ViaNote {
  #timer = null;
  #told = false;

  constructor(write, settleMs = VIA_SETTLE_MS) {
    this.write = write;
    this.settleMs = settleMs;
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
        this.write('now reached through the cloud.');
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
  }

  stop() {
    clearTimeout(this.#timer);
    this.#timer = null;
  }
}
