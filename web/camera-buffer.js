// Byte operations used by the shared MJPEG splitter and print file generator.
// Keep this local to the camera bundle so it never changes browser globals.
export class Buffer extends Uint8Array {
  static alloc(size) { return new Buffer(size); }
  static isBuffer(value) { return value instanceof Buffer; }
  static from(data, encoding = 'utf8') {
    if (typeof data !== 'string') return new Buffer(data);
    if (encoding === 'latin1') return new Buffer(Array.from(data, c => c.charCodeAt(0)));
    return new Buffer(new TextEncoder().encode(data));
  }
  static concat(parts) {
    const out = new Buffer(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const part of parts) { out.set(part,offset); offset += part.length; }
    return out;
  }
  get view() { return new DataView(this.buffer,this.byteOffset,this.byteLength); }
  writeUInt16LE(n, offset = 0) { this.view.setUint16(offset,n,true); }
  writeUInt32LE(n, offset = 0) { this.view.setUint32(offset,n,true); }
  writeUInt32BE(n, offset = 0) { this.view.setUint32(offset,n); }
  toString(encoding = 'utf8') { return new TextDecoder(encoding).decode(this); }
  indexOf(pattern, offset = 0) {
    if (typeof pattern === 'number') return super.indexOf(pattern,offset);
    let at = super.indexOf(pattern[0],offset);
    while (at !== -1) {
      if (pattern.every((byte,i) => this[at+i] === byte)) return at;
      at = super.indexOf(pattern[0],at+1);
    }
    return -1;
  }
}
