// A local copy of team files. No file handles, robot connection or project loaders.
const MB = 1024 * 1024, maxBytes = 32 * MB, maxZip = 34 * MB, maxEntries = 1000;
const limit = 'Choose up to 1,000 entries and 32 MB of team files.';
const invalid = 'Choose an intact, unencrypted ZIP with stored or deflated files.';
const decoder = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true});
const encoder = new TextEncoder();

function check(ok, message = invalid) {
  if (!ok) throw Error(message);
}

// Treat names as portable paths, even when the current filesystem is case-sensitive.
function inventory(count) {
  check(count <= maxEntries, limit);
  const names = new Map();
  let total = 0;
  return (path, size) => {
    total += size;
    check(total <= maxBytes, limit);
    const directory = path.endsWith('/');
    const parts = (directory ? path.slice(0,-1) : path).split('/');
    const unsafe = 'Choose files with safe relative names and no duplicate paths.';
    check(encoder.encode(path).length <= 512 && parts.length <= 32, unsafe);
    let prefix = '';
    for (const [i,part] of parts.entries()) {
      check(part && part !== '__proto__' && encoder.encode(part).length <= 255 &&
        !/[\\:\x00-\x1f\x7f*?"<>|\u202a-\u202e\u2066-\u2069]|[. ]$/.test(part) &&
        !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part), unsafe);
      prefix += '/' + part;
      const key = prefix.normalize('NFC').toUpperCase(), old = names.get(key);
      const last = i === parts.length - 1, folder = !last || directory;
      check(!old || (folder && old.folder && old.prefix === prefix && !(last && old.explicit)), unsafe);
      names.set(key, {prefix,folder,explicit:last || old?.explicit});
    }
    check(!directory || !size);
    return directory;
  };
}

export async function teamFiles(files) {
  const add = inventory(files.length), entries = new Map();
  check(files.length, 'Choose a folder with files in it.');
  const paths = Array.from(files, file => {
    const path = file.webkitRelativePath || file.name;
    check(!add(path, file.size));
    return path;
  });
  for (const [i,path] of paths.entries()) {
    const bytes = new Uint8Array(await files[i].arrayBuffer());
    check(bytes.length === files[i].size, 'A file changed. Choose the files again.');
    entries.set(path, bytes);
  }
  return entries;
}

export async function teamZip(entries, library = import(new URL('vendor/fflate.module.js', document.baseURI))) {
  const {zipSync} = await library;
  return zipSync(Object.fromEntries(entries), {level:0});
}

// ZIP CRC-32 detects damaged files. It does not certify who created them.
const crcTable = Uint32Array.from({length:256}, (_,n) => {
  for (let i=0;i<8;i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});
function checksum(bytes) {
  let n = -1;
  for (const byte of bytes) n = (n >>> 8) ^ crcTable[(n ^ byte) & 255];
  return ~n >>> 0;
}

// Cap both the inflater input per pull and the actual output. ZIP sizes can lie.
async function inflate(data, size) {
  let pos = 0, used = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (pos >= data.length) return controller.close();
      controller.enqueue(data.subarray(pos,pos+2048));
      pos += 2048;
    }
  });
  const reader = stream.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const bytes = new Uint8Array(size);
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      check(used + value.length <= size);
      bytes.set(value,used);
      used += value.length;
    }
    check(used === size);
    return bytes;
  } finally { await reader.cancel().catch(()=>{}); }
}

// Read the classic ZIP directory before decoding anything. unzipSync alone
// materializes a name-keyed object (losing duplicates) and does not check CRCs.
export async function openTeamZip(file) {
  check(file.size <= maxZip, limit);
  const data = new Uint8Array(await file.arrayBuffer()), view = new DataView(data.buffer);
  const u16 = i => view.getUint16(i,true), u32 = i => view.getUint32(i,true);
  let end = data.length - 22;
  while (end >= Math.max(0,data.length-65557) && u32(end) !== 0x06054b50) end--;
  check(end >= 0 && u32(end) === 0x06054b50 && end + 22 + u16(end+20) === data.length);
  const count = u16(end+10), start = u32(end+16);
  check(!u32(end+4) && count === u16(end+8) && start + u32(end+12) === end);
  const add = inventory(count), records = [], entries = new Map();
  let p = start;
  for (let i=0;i<count;i++) {
    check(p+46 <= end && u32(p) === 0x02014b50);
    const flags = u16(p+8), method = u16(p+10), crc = u32(p+16);
    const packed = u32(p+20), size = u32(p+24), length = u16(p+28), local = u32(p+42);
    const kind = u16(p+40) & 0xf000;
    check(!u16(p+34) && !(flags & ~0x80e) && (method === 0 || method === 8));
    check(!kind || kind === 0x4000 || kind === 0x8000);
    check(length <= 512 && local+30 <= start && u32(local) === 0x04034b50);
    check(flags === u16(local+6) && method === u16(local+8) && length === u16(local+26));
    if (!(flags & 8)) check(crc === u32(local+14) && packed === u32(local+18) && size === u32(local+22));
    const offset = local + 30 + length + u16(local+28);
    check(offset + packed <= start && (method || packed === size));
    const name = data.subarray(p+46,p+46+length);
    check(name.every((byte,j) => byte === data[local+30+j]));
    let path;
    try { path = decoder.decode(name); } catch { throw Error(invalid); }
    const directory = add(path,size);
    records.push({local,offset,packed,size,path,directory,method,crc});
    p += 46 + length + u16(p+30) + u16(p+32);
  }
  check(p === end);
  let previous = 0;
  for (const {local,offset,packed,size,path,directory,method,crc} of records.sort((a,b)=>a.local-b.local)) {
    check(local >= previous);
    previous = offset + packed;
    let bytes = data.subarray(offset,previous);
    if (method) {
      try { bytes = await inflate(bytes,size); } catch { throw Error(invalid); }
    }
    check(checksum(bytes) === crc, 'A file failed its checksum. Choose another ZIP.');
    if (!directory) entries.set(path,bytes);
  }
  check(entries.size, 'Choose a ZIP with files in it.');
  return entries;
}

function download(name, bytes) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
  link.download = name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

export function setupArchive(parent) {
  parent.insertAdjacentHTML('beforeend',`
    <h3>Team files</h3>
    <p class="hint">Back up a local folder or files such as OnBot Java, Blocks and configuration XML. Open ZIP checks the files so you can download a copy. Nothing is sent to the Hub.</p>
    <div class="button-row">
      <button type="button" class="secondary" id="archive-folder">Choose folder</button>
      <button type="button" class="secondary" id="archive-files">Choose files</button>
      <button type="button" class="secondary" id="archive-open">Open ZIP</button>
    </div>
    <p class="hint" role="status" id="archive-status"></p>
    <div id="archive-results" hidden>
      <select aria-label="Team file" id="archive-list"></select>
      <div class="button-row">
        <button type="button" class="primary" id="archive-save">Download ZIP</button>
        <button type="button" class="secondary" id="archive-download">Download file</button>
        <button type="button" class="text-button" id="archive-clear">Clear</button>
      </div>
    </div>`);
  const get = id => parent.querySelector('#archive-'+id);
  const status = get('status'), list = get('list'), results = get('results');
  let entries;
  function clear() {
    entries = null;
    results.hidden = true;
    list.replaceChildren();
    status.textContent = '';
  }
  const controls = ['folder','files','open','download','save','clear'].map(get);
  async function busy(action) {
    controls.forEach(button=>button.disabled=true);
    try { await action(); }
    // A browser error's own text ("Failed to execute …") isn't for a student.
    catch (error) { status.textContent = error.name === 'Error' ? error.message : 'Torque couldn’t read or save those files. Close other programs using them, then try again.'; }
    finally { controls.forEach(button=>button.disabled=false); }
  }
  for (const id of ['folder','files','open']) get(id).onclick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    if (id === 'open') input.accept = '.zip';
    else input.multiple = true;
    if (id === 'folder') input.webkitdirectory = true;
    input.onchange = () => busy(async () => {
      if (!input.files.length) return;
      clear();
      status.textContent = 'Checking files…';
      entries = id === 'open' ? await openTeamZip(input.files[0]) : await teamFiles(input.files);
      let total = 0;
      for (const [path,bytes] of entries) {
        total += bytes.length;
        list.add(new Option(path+' ('+bytes.length.toLocaleString()+' bytes)',path));
      }
      status.textContent = (id === 'open' ? 'ZIP checksums passed. ' : '') +
        entries.size + (entries.size === 1 ? ' file, ' : ' files, ') + total.toLocaleString() + ' bytes.';
      results.hidden = false;
    });
    input.click();
  };
  get('clear').onclick = clear;
  async function output(name,bytes){
    if(globalThis.TorqueWorkspace||globalThis.TorqueTemporary){
      status.textContent='Saved to '+await globalThis.TorqueFiles.saveAttachment(name,bytes);
    }else download(name,bytes);
  }
  if(globalThis.TorqueWorkspace){
    get('download').textContent='Save file';
    get('save').textContent='Save ZIP';
  }
  get('download').onclick = () => busy(()=>output(list.value.split('/').pop(),entries.get(list.value)));
  get('save').onclick = () => busy(async () => output('Torque-team-files.zip',await teamZip(entries)));
}
