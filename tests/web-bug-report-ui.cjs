'use strict';
// Report a bug on the website: the press opens the right GitHub address, and Save report is there for when GitHub is no help.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-bug-report');
fs.mkdirSync(results,{recursive:true});
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,p;
  try{
    const executablePath=process.env.TORQUE_CHROMIUM;
    browser=await chromium.launch({...(executablePath?{executablePath}:{channel:'chrome'}),env:env(),args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:768,height:540}});await isolate(ctx,url);
    p=await ctx.newPage();p.setDefaultTimeout(30000);
    const errors=[];p.on('pageerror',e=>errors.push(e.message));
    const click=s=>p.locator(s).click(),until=t=>p.waitForFunction(t=>document.querySelector('#bug-status').textContent.includes(t),t);
    // The notice is the first thing under the title, in view, and nothing runs sideways.
    const shots=async name=>{for(const [width,height] of [[1280,800],[390,844],[768,540]]){await p.setViewportSize({width,height});
      assert.ok(await p.evaluate(()=>{const d=document.querySelector('#bug-dialog');return d.scrollWidth<=d.clientWidth;}),name+' runs sideways at '+width);
      if(width!==768)await p.screenshot({path:path.join(results,`${name}-${width}.png`),animations:'disabled'});}};
    const look=async(name,kind)=>{
      assert.deepEqual(await p.evaluate(()=>{const s=document.querySelector('#bug-status'),r=s.getBoundingClientRect();
        return [s.className,s.previousElementSibling.id,r.top>=0&&r.bottom<=innerHeight];}),[kind,'bug-dialog-title',true],name);
      await shots(name);};
    const saved=async()=>{const [d]=await Promise.all([p.waitForEvent('download'),click('#bug-browser')]);await until('downloaded');return JSON.parse(fs.readFileSync(await d.path(),'utf8'));};
    await p.goto(url);await click('#web-browser-store');await p.locator('#open-wifi').waitFor();
    await p.evaluate(()=>{window.opened=[];window.blocked=false;window.open=(...a)=>{window.opened.push([...a,navigator.userActivation.isActive]);return window.blocked?null:{};};});
    await click('#more');await click('#bug-quick');
    assert.match(await p.textContent('#bug-form label span'),/drag them into the issue on GitHub/);
    assert.match(await p.textContent('#bug-form .hint'),/stops a test or tuning running on the robot/);
    const says=()=>p.textContent('#bug-status'),shown=()=>p.locator('#bug-browser').isVisible();
    await shots('empty');
    // Save report is there from the start, and a report with no words downloads nothing.
    assert.equal(await shown(),true);let downloads=0;p.on('download',()=>downloads++);
    await click('#bug-browser');await until('Give the report a short title.');assert.equal(downloads,0);
    // Four at once: three are kept and shown. One over 3 MB: said, and still said after the small one beside it is taken.
    const png=fs.readFileSync(path.resolve(__dirname,'../ui/icon.png')),file=(name,buffer=png)=>({name,mimeType:'image/png',buffer});
    const count=()=>p.locator('#bug-images img').count(),again=async()=>{await click('#bug-cancel');await click('#more');await click('#bug-quick');};
    await p.setInputFiles('#bug-file',['a','b','c','d'].map(n=>file(n+'.png')));await until('up to 3 pictures');await p.locator('#bug-images img').nth(2).waitFor();
    assert.equal(await count(),3);assert.equal(await p.locator('#bug-add').isDisabled(),true);
    await p.locator('#bug-images button').first().click();assert.equal(await p.locator('#bug-status').textContent(),'','“Remove one to add another” goes once one is removed');
    // Backing out of the picture picker closes only the picker, and Cancel and Escape keep what was typed for the next time.
    const draft=()=>p.evaluate(()=>[document.querySelector('#bug-title').value,document.querySelector('#bug-body').value]),empty=async()=>{while(await count())await p.locator('#bug-images button').first().click();};
    await p.fill('#bug-title','Half');await p.fill('#bug-body','A long story');
    await p.evaluate(()=>document.querySelector('#bug-file').dispatchEvent(new Event('cancel',{bubbles:true})));
    assert.equal(await p.locator('#bug-dialog').evaluate(d=>d.open),true);
    await again();assert.deepEqual([...await draft(),await count()],['Half','A long story',2],'after Cancel');
    await p.keyboard.press('Escape');await p.locator('#bug-dialog').waitFor({state:'hidden'});await click('#more');await click('#bug-quick');
    assert.deepEqual([...await draft(),await count()],['Half','A long story',2],'after Escape');
    await empty();await p.setInputFiles('#bug-file',[file('big.png',Buffer.alloc(3*1024*1024+1)),file('small.png')]);await p.locator('#bug-images img').waitFor();
    assert.equal(await count(),1);assert.match(await says(),/big\.png is over 3 MB\. Choose a smaller picture\./);await empty();
    // Word and spreadsheets copy a picture of their words beside them: a field takes the words, and words drag into it.
    const paste=(types,at='#bug-body')=>p.evaluate(([types,at,png])=>{const data=new DataTransfer();for(const t of types)t==='image'?data.items.add(new File([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],'image.png',{type:'image/png'})):data.setData(t,'words');
      const e=new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true});document.querySelector(at).dispatchEvent(e);return e.defaultPrevented;},[types,at,png.toString('base64')]);
    const drag=type=>p.evaluate(type=>{const data=new DataTransfer();data.setData('text/plain','words');const e=new DragEvent(type,{dataTransfer:data,bubbles:true,cancelable:true});document.querySelector('#bug-body').dispatchEvent(e);return e.defaultPrevented;},type);
    assert.deepEqual([await paste(['text/plain','text/html','image']),await drag('dragover'),await drag('drop'),await count()],[false,false,false,0],'words stay words');
    assert.equal(await paste(['text/plain','image']),true,'a picture file copied with its name');await p.locator('#bug-images img').waitFor();await empty();
    // Two pastes while the first is still being read, and one picture that can't be read among others.
    for(let i=0;i<2;i++)await paste(['image','image']);
    await p.locator('#bug-images img').nth(2).waitFor();await p.waitForTimeout(300);assert.equal(await count(),3,'never more than three');await empty();
    await p.evaluate(()=>{const read=FileReader.prototype.readAsDataURL;FileReader.prototype.readAsDataURL=function(file){if(file.name!=='gone.png')return read.call(this,file);setTimeout(()=>this.onerror());};window.readBack=()=>{FileReader.prototype.readAsDataURL=read;};});
    await p.setInputFiles('#bug-file',[file('a.png'),file('gone.png'),file('b.png')]);await p.locator('#bug-images img').nth(1).waitFor();
    assert.equal(await says(),'gone.png couldn’t be read. Choose it again.');assert.equal(await count(),2);await p.evaluate(()=>window.readBack());await empty();
    // Tab goes along the buttons as they are drawn.
    await p.locator('#bug-browser').focus();await p.keyboard.press('Tab');await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement.id),'bug-send');
    await p.fill('#bug-title','Stops & starts');await p.fill('#bug-body','100% of the time #1');
    // Adding a picture leaves the dialog where the person was.
    await p.evaluate(()=>{document.querySelector('#bug-dialog').scrollTop=1e4;});
    await p.setInputFiles('#bug-file',path.resolve(__dirname,'../ui/icon.png'));await p.locator('#bug-images img').waitFor();
    assert.ok(await p.evaluate(()=>document.querySelector('#bug-dialog').scrollTop>0));
    await click('#bug-send');await until('Drag or paste your picture into the issue');await look('opened','notice');
    const [[address,target,pressed]]=await p.evaluate(()=>window.opened),u=new URL(address);
    assert.equal(u.origin+u.pathname,'https://github.com/AloeVeraZ/torque/issues/new');assert.equal(target,'_blank');assert.equal(pressed,true);
    assert.equal(u.searchParams.get('title'),'Stops & starts');
    assert.match(u.searchParams.get('body'),/^100% of the time #1\n\n---\nTorque [\d.]+ \(testing\) on the website, build [\w+\/=]{8}\nBrowser: .+\nRobot: none open in Drive or over USB$/);
    assert.equal(await shown(),true);assert.match(await says(),/If GitHub does not load, press Save report/);

    const long='A long story. '.repeat(700).trim();
    await p.fill('#bug-body',long);await click('#bug-send');await until('too long to fit');await look('cut','notice warn');
    // Its end is only here, so it stays until it is saved.
    await again();assert.equal((await draft())[1],long);
    assert.equal((await saved()).body,long);

    // Changed since it was saved, and the new tab blocked: nothing was sent, so it stays.
    await p.fill('#bug-body',long+' More.');await p.evaluate(()=>{window.blocked=true;});await click('#bug-send');await until('blocked the new tab');await look('blocked','notice bad');
    await again();assert.deepEqual([...await draft(),await count()],['Stops & starts',long+' More.',1]);
    const report=await saved();assert.equal(report.title,'Stops & starts');assert.equal(report.images.length,1);assert.match(report.about,/^Torque /);
    // Saved, then closed and opened again, the dialog starts clean. So it does once the report is open on GitHub.
    await again();assert.equal(await shown(),true);assert.equal(await says(),'');assert.deepEqual([...await draft(),await count()],['','',0]);
    await p.fill('#bug-title','Short');await p.fill('#bug-body','One line');await p.evaluate(()=>{window.blocked=false;});await click('#bug-send');await until('open in a new tab');
    await again();assert.deepEqual(await draft(),['','']);
    // A keyboard edit after submitting but before the opener resolves is a new draft.
    await p.fill('#bug-title','Report');await p.fill('#bug-body','Original');
    await p.evaluate(()=>{
      document.querySelector('#bug-form').requestSubmit();
      const body=document.querySelector('#bug-body');
      body.value='New detail';body.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await again();assert.deepEqual(await draft(),['Report','New detail']);
    assert.deepEqual(errors,[]);console.log('Web bug report passed');
  }catch(e){
    await p?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw e;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
