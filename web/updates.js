// One browser-local package. A fixed header and a single OPFS write keep the
// original name, checksum and payload together even across an interrupted save.
const slot = 'torque-update-v1', headerSize = 2048, MB = 1024 * 1024;
export {slot as packageSlot};
const maxSize = 512 * MB;
const damaged = 'The saved copy is damaged. Remove it and choose the original again.';
const digestPattern = /^[a-f0-9]{64}$/;

function validate(name, size) {
  if (typeof name !== 'string' || name.length > 255 ||
      /[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name) ||
      !/^.+\.(apk|bin|img|zip)$/i.test(name))
    throw Error('Choose an APK, BIN, IMG or ZIP file with a simple name.');
  if (!Number.isSafeInteger(size) || size < 1 || size > maxSize)
    throw Error('Choose a nonempty update file up to 512 MB.');
}

async function sha256(blob) {
  const hash = await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash), b=>b.toString(16).padStart(2,'0')).join('');
}

async function current(root) {
  try { return await (await root.getFileHandle(slot)).getFile(); }
  catch (error) { if (error.name !== 'NotFoundError') throw error; }
}

export async function packageInfo(file) {
  try {
    const {name,size,hash} = JSON.parse((await file.slice(0,headerSize).text()).trimEnd());
    validate(name,size);
    if (file.size === size + headerSize && typeof hash === 'string' && digestPattern.test(hash))
      return {name,size,hash};
  } catch {}
  throw Error(damaged);
}

export async function storePackage(storage, file) {
  const {name,size} = file;
  validate(name,size);
  const root = await storage.getDirectory();
  if (await current(root)) throw Error('Remove the saved copy before choosing another.');
  const {quota,usage} = await storage.estimate();
  if (!Number.isFinite(quota-usage) || quota-usage < size + headerSize + MB)
    throw Error('Free up browser storage and try again.');
  const hash = await sha256(file);
  const header = new Uint8Array(headerSize).fill(32);
  header.set(new TextEncoder().encode(JSON.stringify({name,size,hash})));
  const handle = await root.getFileHandle(slot,{create:true});
  let writer;
  try {
    writer = await handle.createWritable();
    await writer.write(header);
    await writer.write(file);
    await writer.close();
  } catch (error) {
    await writer?.abort().catch(()=>{});
    await root.removeEntry(slot).catch(()=>{});
    throw error;
  }
  return {name,size,hash};
}

export async function readPackage(file) {
  const {name,hash} = await packageInfo(file);
  const payload = file.slice(headerSize);
  if (await sha256(payload) !== hash) throw Error(damaged);
  return {name,payload};
}

export function setupPackages(parent) {
  parent.insertAdjacentHTML('beforeend',`
    <h3>Offline update file</h3>
    <p class="hint">Keep one Hub OS, firmware or Robot Controller update in this browser. Keep the original too. Clearing site data removes this copy.</p>
    <p id="package-summary"></p>
    <div id="package-compare" hidden>
      <label for="package-reference">Publisher’s SHA-256 (optional)</label>
      <input type="text" id="package-reference" autocomplete="off" spellcheck="false">
      <p class="hint" id="package-match" role="status"></p>
      <p class="hint">A matching checksum does not establish safety or compatibility. Torque does not install the file.</p>
    </div>
    <div class="button-row">
      <button type="button" class="secondary" id="package-choose">Choose update file</button>
      <button type="button" class="secondary" id="package-download" hidden>Download copy</button>
      <button type="button" class="text-button" id="package-delete" hidden>Remove copy</button>
    </div>
    <p id="package-status" role="status" class="hint"></p>`);
  const get = id=>parent.querySelector('#package-'+id);
  const status = get('status'), choose = get('choose'), save = get('download'), remove = get('delete');
  const reference = get('reference'), match = get('match');
  const storage = navigator.storage;
  if (!storage?.getDirectory || !storage.estimate || !navigator.locks || !crypto.subtle) {
    choose.disabled = true;
    status.textContent = 'This browser cannot store offline update files.';
    return;
  }
  let info, snapshot;
  function compare() {
    const value = info ? reference.value.trim().toLowerCase() : '';
    match.textContent = !value ? '' : !digestPattern.test(value) ? 'A checksum is 64 characters, using only 0 to 9 and a to f. Paste the whole checksum from where you got the file.' :
      value === info.hash ? 'Checksums match.' : 'Checksums differ. Check the original file.';
    save.disabled = !!value && value !== info.hash;
  }
  function show(file,metadata) {
    snapshot = file;
    info = metadata;
    choose.hidden = !!file;
    remove.hidden = !file;
    save.hidden = get('compare').hidden = !info;
    get('summary').textContent = info ? info.name + ' (' + info.size.toLocaleString() + ' bytes)\nSHA-256 ' + info.hash : '';
    reference.value = '';
    compare();
  }
  // Lock only during browser storage operations. Recheck the slot before
  // deleting a copy, in case another tab replaced it after this dialog opened.
  async function run(action) {
    for (const control of [choose,save,remove,reference]) control.disabled = true;
    status.textContent = 'Checking local storage…';
    try {
      await navigator.locks.request(slot, async () => {
        const root = await storage.getDirectory();
        const file = await current(root);
        let metadata;
        if (file) {
          try { metadata = await packageInfo(file); }
          catch (error) { if (action !== 'delete') { show(file); throw error; } }
        }
        if (action && (snapshot?.lastModified !== file?.lastModified || info?.hash !== metadata?.hash || info?.name !== metadata?.name)) {
          show(file,metadata);
          throw Error('The saved copy changed in another tab. Check the file and try again.');
        }
        if (!action) show(file,metadata);
        else if (action === 'delete') {
          await root.removeEntry(slot);
          show();
        } else if (action === 'download') {
          status.textContent = 'Checking the saved file…';
          const {name,payload} = await readPackage(file);
          const link = document.createElement('a');
          link.download = name;
          link.href = URL.createObjectURL(payload);
          link.click();
          setTimeout(()=>URL.revokeObjectURL(link.href),60000);
        } else {
          status.textContent = 'Saving the file and calculating SHA-256…';
          const saved = await storePackage(storage,action);
          show(await current(root),saved);
        }
        status.textContent = !action ? '' : action === 'delete' ? 'Removed the browser copy.' :
          action === 'download' ? 'The saved file passed its checksum.' : 'Saved in this browser.';
      });
    } catch (error) {
      // A browser error's own text ("Failed to execute …") isn't for a student.
      status.textContent = error.name === 'Error' ? error.message : error.name === 'QuotaExceededError' ?
        'There isn’t enough space in this browser for the update file. Free some space, then try again.' :
        'Torque couldn’t save the update file in this browser. Try again.';
    }
    finally {
      for (const control of [choose,save,remove,reference]) control.disabled = false;
      compare();
    }
  }
  reference.oninput = compare;
  choose.onclick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.apk,.bin,.img,.zip';
    input.onchange = () => input.files.length && run(input.files[0]);
    input.click();
  };
  save.onclick = () => run('download');
  remove.onclick = () => {
    if (confirm('Remove the offline copy of '+(info?.name || 'this update')+' from this browser?')) return run('delete');
  };
  return run();
}
