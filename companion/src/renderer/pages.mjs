// Keep just the pages needed for the current frame and the next few ticks.
// Decoding from compressed bytes avoids a second decoded copy in the DOM cache.
export class Pages {
  constructor(read) {
    this.read = read;
    this.ready = new Map();
    this.pending = new Map();
    this.wanted = new Set();
  }
  select(keys) {
    this.wanted = new Set(keys);
    for (const [key,bitmap] of this.ready) {
      if (!this.wanted.has(key)) {
        bitmap.close();
        this.ready.delete(key);
      }
    }
    for (const key of this.wanted) {
      if (!this.ready.has(key) && !this.pending.has(key)) {
        const task = this.decode(key).catch(() => {
          // Leave the last good frame visible on an I/O failure.
          return new Promise(resolve => setTimeout(resolve,1000));
        }).finally(() => this.pending.delete(key));
        this.pending.set(key,task);
      }
    }
  }
  async decode(key) {
    const bytes = await this.read(key);
    if (!this.wanted.has(key)) return;
    const bitmap = await createImageBitmap(bytes);
    if (this.wanted.has(key)) this.ready.set(key,bitmap);
    else bitmap.close();
  }
}
