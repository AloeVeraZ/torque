// Browser implementation of the simulator file bridge. The UI receives opaque
// tokens for picked files, never local paths. Nothing here uploads a file.
(() => {
  'use strict';
  const MB = 1024 * 1024;
  const maxProject = 400 * MB, maxModel = 200 * MB, maxStored = 150 * MB, maxExport = 4 * MB;
  const meshTypes = ['glb','gltf','stl','obj'];
  const descriptions = ['urdf','sdf','world','xml','mjcf','usda','usd','usdc','usdz'];
  const imports = {
    'config-open': ['xml', MB],
    'robot-open': ['json', maxProject],
    'project-open': ['json', maxProject],
    'pp-open': ['pp json', 8 * MB],
    'robot-log-open': ['wpilog csv txt', 64 * MB],
    'java-open': ['java', 200 * 1024],
    'model-pick': [['step','stp',...descriptions,...meshTypes,'gz'].join(' '), maxModel]
  };
  const nameOf = path => String(path).split(/[\\/]/).pop();
  const ext = name => name.split('.').pop().toLowerCase();
  const safeName = (name, fallback) => nameOf(name || fallback).replace(/[\x00-\x1f:*?"<>|]/g,' ').trim().slice(0,120) || fallback;
  const bytesOf = async file => new Uint8Array(await file.arrayBuffer());
  const checkSize = (file, limit) => {
    if (file.size > limit) throw Error(`${file.name} is larger than ${Math.round(limit / MB)} MB.`);
  };

  // Keep heavy CAD and user-granted handles outside the setup's localStorage
  // record. Await transaction completion so a quota error reaches the caller.
  let database;
  async function storage(method, ...args) {
    const memory=window.TorqueTemporary?.files;
    if(memory){
      const [value,key]=args;
      if(method==='getAllKeys')return [...memory.keys()];
      if(method==='getKey')return memory.has(value)?value:undefined;
      if(method==='put'){memory.set(key,value);return key;}
      return memory[method](value);
    }
    return stored(method, ...args);
  }
  function stored(method, ...args) {
    database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('torque-files', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('files');
      // A failed open (a full disk) is tried again by the next call.
      request.onerror = () => { database = undefined; reject(request.error); };
      // Chrome can close it (site data cleared, a disk error): the next call opens it again.
      request.onsuccess = () => { request.result.onclose = () => { database = undefined; }; resolve(request.result); };
    });
    return database.then(db => new Promise((resolve, reject) => {
      const tx = db.transaction('files', method.startsWith('get') ? 'readonly' : 'readwrite');
      const request = tx.objectStore('files')[method](...args);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error || Error('Could not store the file in this browser.'));
    }));
  }
  const workspace=()=>window.TorqueWorkspace;
  const isAsset=key=>key.startsWith('model:')||key==='kit:strafer';
  const scoped=key=>workspace()?workspace().id+':'+key:key;
  window.TorqueBrowserAsset=key=>isAsset(key)?storage('get',key):null;
  // A temporary session's files, kept in this browser before Torque reopens on its library (web/startup.js).
  window.TorqueBrowserAsset.keep=async()=>{
    for(const [key,value] of window.TorqueTemporary?.files||[])await stored('put',value,key);
  };
  const get=key=>workspace()&&isAsset(key)?workspace().getAsset(key):storage('get',scoped(key));
  const put=(key,value)=>workspace()&&isAsset(key)?workspace().putAsset(key,value):storage('put',value,scoped(key));
  const remove=key=>storage('delete',scoped(key));

  // Queue background writes so an older checkpoint cannot finish after a
  // newer one. Open pickers before entering this queue to keep user activation.
  let pending = Promise.resolve();
  function enqueue(task) {
    const result = pending.then(task);
    pending = result.catch(() => {});
    return result;
  }

  // A cancelled dialog is an ordinary outcome. An aborted disk write, database
  // transaction or conversion must still reach the UI as an error.
  async function choose(promise) {
    try { return await promise; }
    catch (error) {
      if (error.name === 'AbortError') return null;
      throw error;
    }
  }
  // A cancel here may follow the browser's block on Documents itself, which the page
  // can't tell apart, and the export screens are outside the web folder, so a toast says it conditionally.
  // The id keeps the last export folder; startIn applies only the first time.
  async function chooseFolder() {
    const dir = await choose(window.showDirectoryPicker({mode:'readwrite', id:'torque-export', startIn:'documents'}));
    if (!dir) window.toast?.('If your browser said it can’t open that folder, choose or make a folder inside it, such as Documents → Torque.');
    return dir;
  }
  async function pick(extensions, multiple) {
    const accept = extensions.split(' ').map(s => '.' + s);
    if (typeof window.showOpenFilePicker === 'function') {
      const handles = await choose(window.showOpenFilePicker({multiple, types:[{accept:{'application/octet-stream':accept}}]}));
      if (!handles) return [];
      return Promise.all(handles.map(async handle => ({handle, file:await handle.getFile()})));
    }
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      // Mobile Files pickers can grey out unregistered types like STEP,
      // URDF and WPILOG. Let those files through and check them on selection.
      const touch = navigator.maxTouchPoints > 0;
      if (!touch) input.accept = accept.join(',');
      else if (extensions === 'json') input.accept = '.json,application/json';
      else if (extensions === 'xml') input.accept = '.xml,application/xml,text/xml';
      input.multiple = multiple;
      input.hidden = true;
      input.oncancel = () => { input.remove(); resolve([]); };
      input.onchange = () => {
        const files = Array.from(input.files, file => ({file}));
        input.remove();
        // A robot description can have additional meshes in the selection.
        if (touch && !multiple && files.length && !accept.includes('.' + ext(files[0].file.name))) {
          reject(Error('Choose a file ending in ' + accept.join(' or ') + '.'));
          return;
        }
        resolve(files);
      };
      document.body.append(input);
      try { input.click(); } catch (e) { input.remove(); reject(e); }
    });
  }

  function download(name, contents) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([contents], {type:'application/octet-stream'}));
    a.download = name;
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return {name, message:'Downloading ' + name + '.'};
  }

  async function write(handle, contents, beforeClose) {
    const stream = await handle.createWritable();
    try {
      await stream.write(contents);
      await beforeClose?.();
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
  }
  const canPick = () => navigator.userActivation?.isActive !== false;
  const activeRobot=()=>JSON.parse(workspace()?.storage.getItem('deck-simulation-project-v2')||'{}').setupId;
  const temporaryMessage='Saving is off in a temporary session. Choose a robot folder to save your work.';
  async function save(name, contents, afterSave, category='Setup', robotId=activeRobot(), files=[]) {
    if(window.TorqueTemporary)throw Error(temporaryMessage);
    const folder=workspace();
    if(folder){
      const result=await folder.saveArtifact({robotId,category,name,bytes:contents,files});
      return {name:result.path,message:'Saved '+result.path+'.'};
    }
    // Encoders and large CAD exports can finish long after the button click.
    if (!window.showSaveFilePicker || !canPick()) {
      const result = download(name, contents);
      if (afterSave) await enqueue(() => afterSave(null));
      return result;
    }
    const handle = await choose(window.showSaveFilePicker({suggestedName:name}));
    if (!handle) return null;
    return enqueue(async () => {
      await write(handle, contents);
      await afterSave?.(handle);
      return {name:handle.name, message:'Saved ' + handle.name + '.'};
    });
  }

  const opened = new Map(), picked = new Map();
  function remember(map, value, suffix = '') {
    if (map.size >= 8) map.delete(map.keys().next().value);
    const token = crypto.randomUUID() + suffix;
    map.set(token, value);
    return token;
  }
  function simDropPath(file, files = [file]) {
    const selection = Array.from(files);
    const model = selection.find(f => descriptions.includes(ext(f.name))) || file;
    return remember(picked, {file:model, selection}, '/' + model.name);
  }

  const stamp = file => ({size:file.size, modified:file.lastModified});
  async function unchanged(entry) {
    const file = await entry.handle.getFile();
    if (file.size !== entry.size || file.lastModified !== entry.modified)
      throw Error('The robot file changed outside Torque. Open it again or save a separate copy.');
    return file;
  }

  async function open(action) {
    const [extensions, limit] = imports[action];
    const selection = await pick(extensions, action === 'model-pick');
    if (!selection.length) return null;
    const {file, handle} = selection[0], {name} = file;
    checkSize(file, limit);
    if (action === 'model-pick') {
      const token = simDropPath(file, selection.map(s => s.file));
      return {file:token, name:picked.get(token).file.name};
    }
    if (action === 'robot-log-open') return {name, bytes:await bytesOf(file)};
    if (action === 'java-open') return {name, source:await file.text()};
    const result = {name, text:await file.text()};
    if (action === 'project-open' && handle && !workspace() && !window.TorqueTemporary && !/^robot\.json$/i.test(name))
      result.openToken = remember(opened, {handle, ...stamp(file)});
    return result;
  }
  async function bind(setupId, handle, expected) {
    if(window.TorqueTemporary)return;
    if (!/^[\w:-]{1,80}$/.test(setupId || '')) return;
    const key = 'project:' + setupId;
    if (!handle) return remove(key);
    const file = expected ? await unchanged(expected) : await handle.getFile();
    // Opening the same file creates a new setup. Only that setup should be
    // allowed to save checkpoints back to the original file.
    for (const savedKey of await storage('getAllKeys')) {
      if(!savedKey.startsWith(scoped('project:')))continue;
      const other=savedKey.slice(scoped('').length);
      if (other === key || !other.startsWith('project:')) continue;
      const entry = await get(other);
      if (entry && await handle.isSameEntry(entry.handle)) await remove(other);
    }
    await put(key, {handle, ...stamp(file)});
  }
  async function allow(handle) {
    const permission = {mode:'readwrite'};
    if (await handle.queryPermission(permission) !== 'granted' &&
        (!canPick() || await handle.requestPermission(permission) !== 'granted'))
      throw new DOMException('Torque needs permission to update the selected file.','NotAllowedError');
  }
  async function checkpoint({setupId, calibration, robot}) {
    const entry = await get('project:' + setupId);
    if (!entry) return null;
    if (!calibration || typeof calibration !== 'object' || !robot || typeof robot !== 'object')
      throw Error('Missing robot checkpoint.');
    const {handle} = entry;
    await allow(handle);
    const file = await unchanged(entry);
    checkSize(file, maxProject);
    const setup = JSON.parse(await file.text());
    if (![1,2].includes(setup.deckSimulation)) throw Error('Choose a Torque setup file.');
    const text = JSON.stringify({...setup, calibration, robot});
    if (text.length > maxProject) throw Error('The project is too large to save.');
    await write(handle, text, () => unchanged(entry));
    await put('project:' + setupId, {handle, ...stamp(await handle.getFile())});
    return {name:handle.name};
  }

  async function readModel(token) {
    const selected = picked.get(token);
    picked.delete(token);
    if (!selected) throw Error('Choose the robot file again.');
    const {file, selection} = selected, name = file.name, format = ext(name);
    checkSize(file, maxModel);
    if (format === 'gz') {
      const kit = await unpackStrafer(await bytesOf(file));
      await cacheKit({id:'strafer', ...kit});
      return {kind:'kit', id:'strafer'};
    }
    if (format === 'step' || format === 'stp')
      return {kind:'step', name, ...await window.TorqueModel.convertStep(file)};
    if (meshTypes.includes(format)) return {kind:'mesh', name, format, bytes:await bytesOf(file)};
    if (!descriptions.includes(format)) throw Error('Choose a robot description, STEP, GLB, glTF, STL or OBJ file.');
    const xml = await file.text(), formats = window.DeckRobotFormats;
    const kind = format === 'urdf' ? 'urdf' : formats.kindOf(name, xml);
    if (!kind) throw Error('This XML file does not describe a robot.');
    if (kind === 'usd-binary') throw Error('Save the USD stage as text (.usda) and import it again.');
    const refs = kind === 'urdf'
      ? window.DeckUrdf.meshFiles(window.DeckUrdf.parse(xml))
      : formats.meshFiles(formats.parse(kind, xml));
    // Only resolve references to files the student explicitly selected.
    const files = [], missing = [];
    let total = file.size;
    for (const ref of refs) {
      const matches = selection.filter(f => f.name === nameOf(ref));
      if (matches.length !== 1) {
        missing.push(ref + ' (select the robot description and its mesh files together)');
        continue;
      }
      const mesh = matches[0], type = ext(mesh.name);
      if (!meshTypes.includes(type)) { missing.push(ref + ' (unsupported mesh format)'); continue; }
      if (total + mesh.size > maxModel) { missing.push(ref + ' (over 200 MB in all)'); continue; }
      total += mesh.size;
      files.push({ref, format:type, bytes:await bytesOf(mesh)});
    }
    return {kind, name, xml, files, missing};
  }
  async function storeModel({bytes, name}) {
    if (!(bytes instanceof Uint8Array) || bytes.length > maxStored || typeof name !== 'string')
      throw Error('Invalid model data.');
    const id = (await fingerprint(bytes)).slice(0,32) + '.glb';
    await put('model:' + id, bytes);
    return {id, name:nameOf(name).slice(0,120)};
  }
  async function cacheKit({id, bytes, meta}) {
    if (id !== 'strafer' || !(bytes instanceof Uint8Array) || bytes.length < 12 ||
        bytes.length > maxStored || String.fromCharCode(...bytes.slice(0,4)) !== 'glTF')
      throw Error('The robot CAD in that file could not be read.');
    const fields = Object.entries(meta || {}).filter(([k,v]) => k.length < 40 &&
      ['string','number','boolean'].includes(typeof v) && String(v).length < 2000);
    await put('kit:' + id, {bytes, meta:Object.fromEntries(fields)});
    return {id};
  }

  // The same curated scene as the desktop bridge. Verify the compressed bytes
  // before inflating so neither arbitrary archives nor ordinary CAD get treated
  // as a kit with named wheels, a controller, a Pinpoint and pods.
  async function unpackStrafer(compressed) {
    const meta = window.TorqueStrafer;
    if (!meta?.assetSha256.includes(await fingerprint(compressed)))
      throw Error('This file is not the Starter Mecanum model that comes with Torque.');
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
    return {bytes:await bytesOf(new Response(stream)), meta};
  }
  // The kit ships with the site and is in the offline manifest, so once Torque is
  // ready offline this fetch is answered from the service worker's verified cache.
  const kitPath = 'assets/robots/strafer.glb.gz';
  const kitOptions = {mode:'same-origin', cache:'no-store', redirect:'error'};
  let loadingKit;
  async function builtinKit() {
    let compressed;
    try {
      const response = await fetch(kitPath,kitOptions);
      if (response.ok) compressed = await bytesOf(response);
      // A phone short of memory fails here with a RangeError; the robot keeps its measurements.
      if (compressed) return await unpackStrafer(compressed);
    } catch { /* Try a copy stored with an opened setup. */ }
    const saved = await get('kit:strafer').catch(() => null);
    if (saved) return saved;
    throw Error(compressed ? 'This device could not open the Starter Mecanum model, so the robot is drawn from its measurements.'
      : 'The Starter Mecanum model has not finished downloading. Reconnect to the internet and reopen Torque.');
  }

  async function archive(name, entries, robotId) {
    const {zipSync, strToU8} = await import(new URL('vendor/fflate.module.js', document.baseURI));
    const bytes=zipSync(Object.fromEntries(entries.map(([path,text]) => [path,strToU8(text)])));
    return workspace()?save(name,bytes,null,'Autonomous',robotId):download(name,bytes);
  }
  async function existing(dir, name) {
    try { return await dir.getFileHandle(name); }
    catch (e) { if (e.name !== 'NotFoundError') throw e; return null; }
  }
  const create = {create:true};
  function ask(question) {
    // The box would hold the page's timers, and a running calibration stops the motors without them.
    if (window.deckRun?.()) throw Error('Cancel the calibration, then export again. Torque has to ask before it replaces changed files.');
    return window.confirm(question);
  }
  const mayReplace = changed =>
    ask(`Replace ${changed.join(' and ')} in this folder? If someone on your team changed ${changed.length > 1 ? 'them' : 'it'}, that work is lost.`);
  async function teamCode({files, setupId=activeRobot(), keep = [], retire = {}}) {
    const entries = Object.entries(files || {});
    if (!entries.length || entries.length > 12 ||
        entries.some(([path,text]) => typeof text !== 'string' || !/^[\w]+(\/[\w]+)*\.java$/.test(path)) ||
        entries.reduce((sum,[,text]) => sum + text.length, 0) > maxExport)
      throw Error('Invalid TeamCode export.');
    if (workspace() || !window.showDirectoryPicker || !canPick()) {
      const {name} = await archive('TeamCode.zip', entries, setupId);
      return {name, count:entries.length};
    }
    const folder = await chooseFolder();
    if (!folder) return null;
    const kept = [], retired = [], preserve = new Set(keep), changed = [], checked = new Map();
    const before = {...await get('teamcode').catch(() => null)};
    let other = '';
    // As in exportFiles: a folder picker never asks, so ask before a file the team changed is replaced.
    for (const [path, text] of entries) if (!preserve.has(path)) {
      const segments = path.split('/'), name = segments.pop();
      let dir = folder;
      try { for (const segment of segments) dir = await dir.getDirectoryHandle(segment); }
      catch (e) { if (e.name !== 'NotFoundError') throw e; continue; }
      const there = await existing(dir, name);
      if (!there) continue;
      const file = await there.getFile();
      if (!file.size) continue;
      const hash = await fingerprint(await file.arrayBuffer());
      checked.set(path, {size:file.size,hash});
      if (name === 'RouteActions.java') other = window.DeckSimFtc.otherRoute(await file.text(), text);
      const last = before[path];
      if (hash !== (await keptOutput(there,text)).hash &&
          !(hash === last?.hash && await there.isSameEntry(last.handle))) changed.push(name);
    }
    if (changed.length && !mayReplace(changed)) return null;
    if (other && !ask(other)) return null;
    for (const [path, text] of entries) {
      const segments = path.split('/'), name = segments.pop();
      let dir = folder;
      for (const segment of segments) dir = await dir.getDirectoryHandle(segment, create);
      const handle = preserve.has(path) && await existing(dir,name);
      if (handle && (await handle.getFile()).size) { // empty: a write that failed, so nothing of the team's to keep
        kept.push(name);
        if (Array.isArray(retire[path]) && retire[path].length) {
          const file = await handle.getFile();
          const result = window.DeckSimFtc.retireStubs(await file.text(), retire[path]);
          if (result.removed.length) {
            // An older backup moves to the next free name first, so the message's .bak is always the newest.
            const older = await existing(dir, name + '.bak');
            if (older) {
              let n = 2;
              while (await existing(dir, `${name}.bak${n}`)) n++;
              await write(await dir.getFileHandle(`${name}.bak${n}`,create), await older.getFile());
            }
            await write(await dir.getFileHandle(name + '.bak',create), file);
            await write(handle, result.text, () => unchanged({handle, ...stamp(file)}));
            retired.push(...result.removed);
          }
        }
      } else {
        const target = await dir.getFileHandle(name,create);
        await writeChecked(target, text, checked.get(path));
        before[path] = await keptOutput(target, text);
        await put('teamcode', before).catch(() => {}); // not remembered: the next export asks
      }
    }
    return {name:folder.name, count:entries.length - kept.length, kept, retired};
  }

  // Grant background updates only to the originally selected files. A later
  // change to a Java class name cannot silently create another file in a folder.
  const formats = {java:'java', onbot:'java', pp:'pp', timed:'json', motionmodule:'py', config:'xml'};
  // Compare bytes with the last generated output. An editor can preserve both
  // the size and timestamp, and two routes may have picked the same file.
  async function fingerprint(bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash, n => n.toString(16).padStart(2,'0')).join('');
  }
  async function keptOutput(handle, text) {
    const bytes = new TextEncoder().encode(text);
    return {handle, size:bytes.length, hash:await fingerprint(bytes)};
  }
  async function checkOutput({handle, size, hash}) {
    const file = await handle.getFile();
    if (file.size !== size || await fingerprint(await file.arrayBuffer()) !== hash)
      throw Error(handle.name + ' changed outside this route. Check your edits and export again.');
  }
  // A teammate or another tab may save while we check the rest of the folder
  // or wait for confirmation. New and previously empty files must still be empty.
  function writeChecked(handle, contents, expected) {
    return write(handle, contents, async () => {
      if (expected) return checkOutput({handle, ...expected});
      if ((await handle.getFile()).size) throw Error(handle.name + ' changed. Check your edits and export again.');
    });
  }
  // A followed export in a workspace is a sequence of versions. Never retain
  // external file handles or overwrite a student's edits to an older version.
  function folderExport(action,data,name,extras=[]){
    const folder=workspace(),robotId=data.setupId||activeRobot();
    const index='torque-web:exports',key=JSON.stringify([robotId,data.key]);
    const {format,text,companion,keep}=data;
    return enqueue(async()=>{
      const targets=JSON.parse(folder.storage.getItem(index)||'{}');
      const target=targets[key],update=action==='export-update';
      if(action==='export-status'){
        const path=target&&await folder.artifactPath({robotId,path:target.name});
        return path?{name:path,format:target.format}:null;
      }
      if(action==='export-forget'){
        if(target){
          delete targets[key];
          folder.storage.setItem(index,JSON.stringify(targets));
          await folder.flush();
        }
        return null;
      }
      if(update&&target?.format!==format)return null;
      const files=[...extras,...(companion?[companion]:[])].map(f=>({name:f.name,bytes:f.text}));
      const hash=await fingerprint(new TextEncoder().encode(JSON.stringify([name,text,files])));
      const beside=extras.map(f=>f.name);
      if(update&&target.hash===hash){
        const path=await folder.artifactPath({robotId,path:target.name});
        if(path)return {name:path,beside};
      }
      const result=await save(name,text,null,format==='config'?'Setup':'Autonomous',robotId,files);
      if(keep||update){
        targets[key]={name:result.name,format,hash};
        folder.storage.setItem(index,JSON.stringify(targets));
        await folder.flush();
      }
      return {...result,keep:!!(keep||update),beside,created:companion?.name};
    });
  }
  async function exportFiles(action, data) {
    if (typeof data?.key !== 'string' || !/^[\w-]{1,64}$/.test(data.key)) throw Error('Invalid export target.');
    const {format, text, companion, beside, keep} = data, key = 'export:' + data.key, partial = key + ':partial';
    if (workspace() && ['export-forget','export-status'].includes(action))return folderExport(action,data);
    if (action === 'export-forget') return enqueue(async () => { await remove(partial); await remove(key); return null; });
    if (action === 'export-status') {
      const target = await get(key);
      if (target) return {name:target.name, format:target.format};
      const pending = await get(partial);
      return pending ? {name:pending.name, format:pending.format, incomplete:true} : null;
    }
    if (!Object.hasOwn(formats,format) || typeof text !== 'string' || text.length > maxExport)
      throw Error('Invalid export.');
    const extras = format === 'onbot' && Array.isArray(beside) ? beside : [];
    if (extras.some(f => !/^\w+\.java$/.test(f.name) || typeof f.text !== 'string' || f.text.length > maxExport) ||
        (companion && (format !== 'motionmodule' || !/^\w+\.py$/.test(companion.name) ||
          typeof companion.text !== 'string' || companion.text.length > maxExport))) throw Error('Invalid companion file.');
    const name = safeName(data.name, 'PlannedRoute.' + formats[format]);
    if(workspace())return folderExport(action,data,name,extras);
    if (action === 'export-update') return enqueue(async () => {
      const target = await get(key);
      if (!target || target.format !== format) return null;
      if (!target.outputs) throw Error('Export this route again to enable automatic updates.');
      if (formats[format] === 'java' && target.suggested !== name)
        throw Error('The Java class name changed. Export this route again.');
      const others = target.outputs.slice(1);
      if (others.length !== extras.length || others.some((o,i) => o.handle.name !== extras[i].name))
        throw Error('The companion file name changed. Export this route again.');
      // Check all companions before changing any file, then check again
      // before each stream replaces its original.
      for (const {handle} of target.outputs) await allow(handle);
      await Promise.all(target.outputs.map(checkOutput));
      for (const [i,output] of target.outputs.entries()) {
        const contents = i ? extras[i-1].text : text;
        await write(output.handle, contents, () => checkOutput(output));
        target.outputs[i] = await keptOutput(output.handle, contents);
        // Kept file by file: one that fails later must not make this one look edited.
        await put(key, target);
      }
      return {name:target.name, beside:others.map(o => o.handle.name)};
    });
    if (name === '.' || name === '..' || extras.some(f => f.name === name) || companion?.name === name)
      throw Error('Choose a different export name.');
    if (!extras.length && !companion) {
      let updating = false;
      const result = await save(name, text, keep ? async handle => {
        if (handle) {
          await put(key, {format, suggested:name, name:handle.name, outputs:[await keptOutput(handle,text)]});
          updating = true;
        } else await remove(key);
        await remove(partial);
      } : null);
      return result && {...result, keep:updating};
    }
    const besideNames = extras.map(f => f.name);
    if (!window.showDirectoryPicker || !canPick()) {
      const entries = [[name,text], ...extras.map(f => [f.name,f.text])];
      if (companion) entries.push([companion.name, companion.text]);
      const result = await archive(name + '.zip', entries);
      if (keep) await enqueue(async () => { await remove(partial); await remove(key); });
      return {...result, keep:false, beside:besideNames, created:companion?.name};
    }
    const dir = await chooseFolder();
    if (!dir) return null;
    return enqueue(async () => {
      // A folder picker never asks before a file in it is replaced, as a save does. Files with this text, or as this route left them, go.
      const target = await get(key), before = [...(target?.outputs || []), ...((await get(partial))?.outputs || [])], changed = [];
      const wanted = [[name,text], ...extras.map(f => [f.name,f.text])], checked = new Map();
      for (const [file, contents] of wanted) {
        const there = await existing(dir, file);
        if (!there) continue;
        const data = await there.getFile();
        if (!data.size) continue; // left by a write that failed: nothing to lose
        const hash = await fingerprint(await data.arrayBuffer());
        checked.set(file, {size:data.size,hash});
        if (hash === (await keptOutput(there, contents)).hash) continue;
        const known = before.filter(o => o.handle.name === file && o.hash === hash);
        if (!(await Promise.all(known.map(o => there.isSameEntry(o.handle)))).some(Boolean)) changed.push(file);
      }
      if (changed.length && !mayReplace(changed)) return null;
      const outputs = [];
      for (const [i,[file, contents]] of wanted.entries()) {
        const h = await dir.getFileHandle(file, create);
        await writeChecked(h, contents, checked.get(file));
        if (!keep) continue;
        outputs.push(await keptOutput(h,contents));
        // A partial export to a different directory must never redirect automatic updates.
        // For the same file, keep the active fingerprint current even if the next write fails.
        if (target?.outputs?.[i] && await h.isSameEntry(target.outputs[i].handle)) {
          target.outputs[i] = outputs[i];
          await put(key, target);
        }
        if (i < wanted.length - 1 || companion) await put(partial, {format, suggested:name, name, outputs}).catch(() => {});
      }
      let created;
      const beforehand = companion && await existing(dir, companion.name);
      if (companion && !(beforehand && (await beforehand.getFile()).size)) {
        await writeChecked(await dir.getFileHandle(companion.name, create), companion.text);
        created = companion.name;
      }
      if (keep) { await put(key, {format, suggested:name, name, outputs}); await remove(partial); }
      return {name, created, beside:besideNames, keep:!!keep};
    });
  }

  async function simFile(action, data) {
    if (Object.hasOwn(imports, action)) return open(action);
    if(window.TorqueTemporary){
      if(action==='export-update')return null;
      if(action.endsWith('-save')&&action!=='model-save')throw Error(temporaryMessage);
    }
    if((workspace()||window.TorqueTemporary)&&['project-move','project-bind','project-checkpoint'].includes(action))return null;
    switch (action) {
      case 'project-save': {
        const text = data?.text ?? data;
        if (typeof text !== 'string' || text.length > maxProject) throw Error('Project is too large to save.');
        return save(safeName(data.name,'Torque robot') + '.json', text, handle => bind(data.setupId, handle),'Setup',data.setupId);
      }
      // The robot moved to another setup (ui/simulation.js refreshStarter): its linked file goes with it.
      case 'project-move': return enqueue(async () => {
        const entry = await get('project:' + data.from);
        if (!entry) return;
        await put('project:' + data.to, entry);
        await remove('project:' + data.from);
      });
      case 'project-bind': return enqueue(async () => {
        const entry = opened.get(data.openToken);
        opened.delete(data.openToken);
        if (!entry) throw Error('Choose the robot file again.');
        await bind(data.setupId, entry.handle, entry);
      });
      case 'project-checkpoint': return enqueue(() => checkpoint(data));
      case 'robot-save':
        if (typeof data !== 'string' || data.length > maxStored) throw Error('Robot is too large to save.');
        return save('robot.deckrobot.json',data);
      case 'config-save':
        if (typeof data?.xml !== 'string' || data.xml.length > MB || !/<Robot\b/.test(data.xml))
          throw Error('That is not a robot configuration.');
        return save(safeName(data.name,'robot') + '.xml', data.xml,null,'Setup',data.setupId);
      case 'code-save':
        if (typeof data?.text !== 'string' || data.text.length > 2000000) throw Error('There is nothing to save.');
        return (await save(safeName(data.name,'Torque.java'),data.text,null,data.category||'Calibrate',data.setupId,data.files))?.name ?? null;
      case 'log-save':
        if (!(data?.bytes instanceof Uint8Array) || data.bytes.length > 64 * MB) throw Error('Invalid run log.');
        return save(safeName(data.name,'deck-run') + '.wpilog', data.bytes,null,'Autonomous',data.setupId);
      case 'video-save':
        if (!(data?.bytes instanceof Uint8Array) || !data.bytes.length || data.bytes.length > 2048 * MB ||
            !['mp4','webm'].includes(data.ext)) throw Error('Invalid run video.');
        return save(safeName(data.name,'Torque run') + '.' + data.ext, data.bytes,null,'Videos',data.setupId);
      case 'teamcode-save': return teamCode(data);
      case 'export-save': case 'export-status': case 'export-update': case 'export-forget':
        return exportFiles(action, data);
      case 'model-drop': return readModel(data?.file ?? data);
      case 'model-save': return storeModel(data);
      case 'model-read': {
        if (!/^[0-9a-f]{32}\.glb$/.test(data)) throw Error('Invalid model id.');
        const bytes = await get('model:' + data);
        return bytes ? {id:data,bytes} : null;
      }
      case 'assets': return {robots:window.TorqueStrafer ? ['strafer'] : [],
        fields:{decode:false, biobuzz:true}};
      case 'kit-cache': return cacheKit(data);
      case 'builtin-model':
        if(['kiwi','demon','coax','diffy'].includes(data)){
          const name={kiwi:'Kiwi Swerve V2',demon:'Demon Dogs',coax:'Final Bot',diffy:'Diffy Swerve V8'}[data];
          const response=await fetch('assets/robots/'+data+'.glb.gz');
          if(!response.ok)throw Error('Could not load '+name+'.');
          let bytes=await bytesOf(response);
          if(bytes[0]===31&&bytes[1]===139)bytes=await bytesOf(new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))));
          return {bytes,meta:{id:data,name}};
        }
        if (data !== 'strafer') throw Error('Unknown bundled robot.');
        return loadingKit ??= builtinKit().finally(() => { loadingKit = null; });
      case 'motionmodule-model': {
        const response = await fetch('assets/robots/components/motionmodule.glb.gz');
        if (!response.ok) throw Error('Could not load the controller model.');
        const bytes = await bytesOf(response);
        if (bytes[0] !== 31 || bytes[1] !== 139) return bytes;
        return bytesOf(new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))));
      }
      case 'test-robot': return window.DeckTestRobot.result(window.TorqueModel);
      case 'preset-robot': {
        const id = data?.id ?? data;
        if (!window.DeckPresetRobots.has(id)) throw Error('Unknown preset robot.');
        return window.DeckPresetRobots.result(id,window.TorqueModel);
      }
      default: throw Error('Unknown simulator file action.');
    }
  }
  window.TorqueFiles = {
    // Auxiliary file tools share the selected robot and temporary-session rules.
    async saveAttachment(name,bytes,category='Setup'){
      return (await save(safeName(name,'Torque file'),bytes,null,category))?.name;
    },
    async simFile(action,data){
      try{return await simFile(action,data);}
      catch(error){
        // Calibrate writes checkpoints by itself while the robot moves, and a dialog would cover Stop. Its own notice says what failed.
        if(action==='project-checkpoint'||action==='export-update')throw Object.assign(Error(window.TorquePlainError?.(error,error.message)??error.message),{name:error.name});
        window.TorqueAccessHelp?.(error);
        throw error;
      }
    },
    simDropPath
  };
})();
