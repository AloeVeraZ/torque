// Report a bug (in the ⋮ menu): a title, what happened and up to 3 pictures (chosen, pasted or dropped). It opens on
// GitHub's new issue page (src/bug-report.cjs, web/bug-report.js); the website can also save it as a file.
(function(){
  'use strict';
  const MAX_IMAGES=3,MAX_BYTES=3*1024*1024,$=s=>document.querySelector(s),api=window.deck;
  const dialog=$('#bug-dialog');if(!dialog)return;
  // done: this report was sent or saved whole, and nothing in it changed since. Until then it stays when the dialog closes.
  let images=[],done=false,revision=0;
  // An edit made while a report is being saved belongs to the next draft.
  function changed(){revision++;done=false;}
  // The notice is under the title, so words bring the dialog back to its top; clearing it leaves the dialog where the person is.
  const say=(text,error=false)=>{const s=$('#bug-status');s.textContent=text;s.className=text?error?`notice ${error===true?'bad':error}`:'notice':'';if(text)dialog.scrollTop=0;};
  const report=()=>({title:$('#bug-title').value,body:$('#bug-body').value,images:images.map(({name,data})=>({name,data}))});
  function renderImages(){
    changed();const list=$('#bug-images');list.replaceChildren(...images.map((image,i)=>{const li=document.createElement('li'),pic=document.createElement('img'),remove=document.createElement('button');
      pic.src=image.url;pic.alt=image.name;remove.type='button';remove.className='icon-button';remove.textContent='×';remove.title='Remove';remove.setAttribute('aria-label',`Remove ${image.name}`);
      remove.onclick=()=>{URL.revokeObjectURL(image.url);images.splice(i,1);say('');renderImages();};li.append(pic,remove);return li;}));
    $('#bug-add').disabled=images.length>=MAX_IMAGES;}
  const base64=file=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]||'');r.onerror=()=>reject(r.error);r.readAsDataURL(file);});
  async function addFiles(files){
    say('');// once, so what was said about one picture stays when the next one is taken
    for(const file of files){if(!file.type.startsWith('image/'))continue;
      if(images.length>=MAX_IMAGES){say(`A report can have up to ${MAX_IMAGES} pictures. Remove one to add another.`,true);break;}
      if(file.size>MAX_BYTES){say(`${file.name||'That picture'} is over 3 MB. Choose a smaller picture.`,true);continue;}
      let data;try{data=await base64(file);}catch{say(`${file.name||'That picture'} couldn’t be read. Choose it again.`,true);continue;}
      // Another paste or drop can have filled the last place while this one was read.
      if(images.length>=MAX_IMAGES){say(`A report can have up to ${MAX_IMAGES} pictures. Remove one to add another.`,true);break;}
      images.push({name:file.name||`picture-${images.length+1}.png`,data,url:URL.createObjectURL(file)});}
    renderImages();}
  function reset(){for(const image of images)URL.revokeObjectURL(image.url);images=[];$('#bug-form').reset();renderImages();}
  function close(){dialog.close();$('#more').focus();void api.overlay(false).catch(()=>{});}
  const open=()=>{$('#menu').hidden=true;$('#more').setAttribute('aria-expanded','false');if(done)reset();$('#bug-browser').hidden=!api.web;$('#bug-send').hidden=false;$('#bug-cancel').textContent='Cancel';say('');dialog.showModal();void api.overlay(true).catch(()=>{});$('#bug-title').focus();};
  $('#bug-quick').onclick=open;
  $('#bug-cancel').onclick=close;$('#bug-form').addEventListener('input',changed);
  // Backing out of the picture picker is a cancel event too, and it bubbles up to here.
  dialog.addEventListener('cancel',e=>{if(e.target!==dialog)return;e.preventDefault();close();});
  $('#bug-add').onclick=()=>$('#bug-file').click();$('#bug-file').onchange=e=>{void addFiles([...e.target.files]);e.target.value='';};
  // Word and spreadsheets copy a picture of their words beside them: a field takes the words, pasted or dragged.
  const field=e=>e.target.closest?.('input,textarea'),words=e=>!e.dataTransfer.types.includes('Files')&&field(e);
  dialog.addEventListener('paste',e=>{const {files,types}=e.clipboardData;if(types.includes('text/plain')&&types.includes('text/html')&&field(e))return;if(files.length){e.preventDefault();void addFiles([...files]);}});
  dialog.addEventListener('dragover',e=>{if(!words(e))e.preventDefault();});dialog.addEventListener('drop',e=>{if(words(e))return;e.preventDefault();void addFiles([...e.dataTransfer.files]);});
  $('#bug-form').onsubmit=e=>{e.preventDefault();void(async()=>{const send=$('#bug-send');send.disabled=true;window.DeckMotion?.busy(send,true);say('Opening GitHub…');
    try{const sent=revision,result=await api.bugReport(report());if(sent!==revision)return;say(result.message,!result.opened||(result.copy&&'warn'));$('#bug-cancel').textContent='Close';done=!!result.opened&&!result.copy;}
    catch(error){say(error.message,true);}finally{send.disabled=false;window.DeckMotion?.busy(send,false);}})();};
  // The website's Save report.
  $('#bug-browser').onclick=()=>void(async()=>{try{const sent=revision,r=await api.bugReportBrowser(report());if(sent!==revision)return;say(r.message);done=true;}catch(error){say(error.message,true);}})();
  renderImages();
})();
