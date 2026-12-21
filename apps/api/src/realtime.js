export function readCursor(value) {
  const seq = Number(value);
  return Number.isSafeInteger(seq) && seq >= 0 ? seq : 0;
}

export class OrderedFeed {
  constructor(cursor, send, overflow, maxPending = 1000) {
    this.cursor = cursor;
    this.send = send;
    this.overflow = overflow;
    this.maxPending = maxPending;
    this.pending = new Map();
    this.replaying = true;
  }

  live(event) {
    if (event.seq <= this.cursor) return;
    this.pending.set(event.seq, event);
    if (this.pending.size > this.maxPending) return this.overflow();
    if (!this.replaying) this.flush();
  }

  replay(event) {
    if (event.seq !== this.cursor + 1 || !this.send(event)) return false;
    this.cursor = event.seq;
    this.pending.delete(event.seq);
    return true;
  }

  finish() {
    this.replaying = false;
    this.flush();
  }

  flush() {
    let next = this.pending.get(this.cursor + 1);
    while (next && this.replay(next)) next = this.pending.get(this.cursor + 1);
  }
}
