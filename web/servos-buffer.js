// Only the byte operations used by the shared programmer protocols and servo settings.
export class Buffer extends Uint8Array {
  static alloc(length) { return new Buffer(length); }
  static from(data, encoding) {
    if (typeof data !== 'string') return new Buffer(data);
    if (encoding === 'hex') return new Buffer(data.match(/../g).map(pair => parseInt(pair, 16)));
    if (encoding === 'latin1') return new Buffer(Array.from(data, c => c.charCodeAt(0)));
    throw Error('Unknown setting encoding.');
  }
  static concat(parts) {
    const bytes = new Buffer(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const part of parts) { bytes.set(part, at); at += part.length; }
    return bytes;
  }
  toString(encoding) {
    if (encoding === 'latin1') return String.fromCharCode(...this);
    throw Error('Unknown setting encoding.');
  }
  copy(to, at = 0, start = 0, end = this.length) { to.set(this.subarray(start, end), at); }
  equals(other) { return this.length === other.length && this.every((v, i) => v === other[i]); }
}
