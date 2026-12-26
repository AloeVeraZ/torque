'use strict';
require('./no-robot.cjs');// no test copy of Torque reaches a real Control Hub
// The Wi-Fi icon: its parts light up to the signal level, the joining animation runs while a join is pending, and the
// bars fill to the real level when it resolves. Pictures of the chip go to DECK_WIFI_OUT when it is set.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.join(__dirname,'..'),out=process.env.DECK_WIFI_OUT;if(out)fs.mkdirSync(out,{recursive:true});
(async()=>{
 const env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:fs.mkdtempSync(path.join(os.tmpdir(),'deck-wifi-'))};delete env.ELECTRON_RUN_AS_NODE;let app;
 try{
  app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root,...(env.DECK_ELECTRON_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[])],env});
  await app.evaluate(({app,ipcMain})=>{
    const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json'),{Network}=req('./src/network.cjs');
    const fixture=globalThis.wifiFixture={status:{},joins:[],disconnects:[],systemOpens:0,pauseJoin:false};
    fixture.setNetwork=ssid=>fixture.status={connected:!!ssid,available:true,native:true,device:'wlan0',ssid,bars:ssid?3:0};
    fixture.setNetwork('');
    Network.prototype.status=async()=>fixture.status;
    Network.prototype.saved=async()=>['Robotics Lab'];
    Network.prototype.scan=async()=>['Robotics Lab','Workshop'].map(ssid=>({ssid,security:'WPA2',bars:3}));
    Network.prototype.join=async(...args)=>{
      fixture.joins.push(args);
      if(args[0]==='Workshop')throw Object.assign(Error('Use system Wi-Fi settings'),{code:'SYSTEM_WIFI'});
      if(fixture.pauseJoin)await new Promise((ok,no)=>{globalThis.joinOk=ok;globalThis.joinNo=no;});
      return fixture.setNetwork(args[0]);
    };
    Network.prototype.disconnect=async target=>{
      fixture.disconnects.push(target);
      const current=fixture.status;
      const matches=current.nameHidden?target?.ssid===''&&target.device===current.device:target===current.ssid;
      if(!matches)throw Error('The connected network changed');
      return fixture.setNetwork('');
    };
    ipcMain.removeHandler('system-wifi');ipcMain.handle('system-wifi',()=>{fixture.systemOpens++;return {ok:true};});
  });
  const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.waitForFunction(()=>typeof state==='object'&&typeof network==='function');
  const chip=page.locator('#network-chip'),lit=()=>page.evaluate(()=>[1,2,3,4].map(n=>document.querySelector('#network-chip .bar-'+n).hasAttribute('data-on')));
  const shot=async name=>{if(!out)return;await page.waitForTimeout(450);await chip.screenshot({path:path.join(out,name+'.png'),scale:'device'});};
  // Even a long SSID leaves each adjacent icon its own full click target.
  await page.evaluate(()=>network({connected:true,ssid:'Robotics Lab with a long access point name',bars:3}));
   for(const width of [360,811,850,1121,1280]){
    await page.setViewportSize({width,height:800});
    const wifi=await chip.boundingBox(),icon=await chip.locator('svg.network-icon').boundingBox(),pad=await page.locator('#controller-1').boundingBox();
    assert.ok(wifi.width>=44&&icon.x>=wifi.x&&icon.x+icon.width<=wifi.x+wifi.width&&wifi.x+wifi.width<=pad.x,'separate Wi-Fi and controller at '+width+'px');
   }
  const picker=page.locator('#wifi-popover'),dialog=page.locator('#wifi-dialog'),action=page.locator('#join-network');
  const row=ssid=>picker.getByRole('option').filter({has:page.getByText(ssid,{exact:true})});
  const external=async ssid=>{
    await app.evaluate((_,name)=>globalThis.wifiFixture.setNetwork(name),ssid);
    await page.evaluate(()=>deck.network()); // use the same native status event as the periodic refresh
    await page.waitForFunction(s=>document.querySelector('#network-chip span').textContent===(s||'Connect to Wi-Fi'),ssid);
  };
  await external('');await chip.click();await row('Robotics Lab').click();
  assert.equal(await row('Robotics Lab').evaluate(b=>b.closest('[role=group]').id),'wifi-known','a saved network is under Known networks');
  assert.equal(await row('Workshop').evaluate(b=>b.closest('[role=group]').id),'wifi-other','one not saved is under Other networks');
  assert.deepEqual(await picker.locator('.wifi-group:not([hidden]) h3').allTextContents(),['Known networks','Other networks']);
  // A long list: the known networks first, then the rest, in one list that the wheel scrolls without closing it.
  const scanned=await page.evaluate(()=>nearbyNetworks);
  const many=[{ssid:'Robotics Lab',security:'WPA2',bars:3,saved:true},...Array.from({length:18},(_,i)=>({ssid:'Nearby '+(i+1),security:'WPA2',bars:1+i%4,saved:i%6===0})),{ssid:'Workshop',security:'WPA2',bars:3}];
  await row('Workshop').focus();
  await page.evaluate(list=>showNearby(list.map(n=>n.ssid==='Workshop'?{...n,saved:true}:n)),many);
  assert.ok(await row('Workshop').evaluate(b=>b===document.activeElement),'a scan moving a network to Known networks keeps keyboard focus');
  await page.evaluate(list=>showNearby(list),many);
  assert.deepEqual((await picker.locator('#wifi-known [role=option] strong').allTextContents()),['Robotics Lab','Nearby 1','Nearby 7','Nearby 13']);
  assert.equal(await picker.locator('#wifi-other [role=option]').count(),16);
  await page.setViewportSize({width:1024,height:400});
  assert.ok(await picker.evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight),'Wi-Fi actions stay reachable on a short, wide display');
  await page.setViewportSize({width:1280,height:800});
  const list=picker.locator('#wifi-list');assert.ok(await list.evaluate(l=>l.scrollHeight>l.clientHeight+100),'more networks than fit');
  await list.hover();await page.mouse.wheel(0,2000);await page.waitForFunction(()=>{const l=document.querySelector('#wifi-list');return l.scrollTop+l.clientHeight>=l.scrollHeight-2;});
  assert.ok(await picker.isVisible(),'scrolling keeps the list open');assert.ok(await row('Workshop').isVisible(),'the last network can be reached');
  if(out)await picker.screenshot({path:path.join(out,'list-scrolled.png')});
  await page.evaluate(list=>{showNearby(list);document.querySelector('#wifi-list').scrollTop=0;},scanned);
  if(out)await picker.screenshot({path:path.join(out,'list-grouped.png')});
  assert.equal(await action.innerText(),'Connect');await action.click();await picker.waitFor({state:'hidden'});
  // A join passes the password a robot gave over its cable; Torque has none for these networks.
  assert.deepEqual(await app.evaluate(()=>globalThis.wifiFixture.joins),[['Robotics Lab',{password:undefined}]]);
  assert.equal(await app.evaluate(()=>globalThis.wifiFixture.systemOpens),0);
  await chip.click();await row('Robotics Lab').click();assert.equal(await action.innerText(),'Disconnect');
  await external('Workshop');assert.equal(await action.innerText(),'Connect');assert.match(await row('Workshop').innerText(),/Connected/);
  await row('Workshop').click();assert.equal(await action.innerText(),'Disconnect');await action.click();
  await picker.waitFor({state:'hidden'});assert.deepEqual(await app.evaluate(()=>globalThis.wifiFixture.disconnects),['Workshop']);
  assert.deepEqual(await lit(),[false,false,false,false]);

  await page.setViewportSize({width:360,height:720});
  await app.evaluate(()=>{globalThis.wifiFixture.status={available:true,native:true,connected:true,nameHidden:true,ssid:'',device:'en0'};});
  await page.evaluate(()=>deck.network());await chip.click();
  const hiddenDisconnect=picker.getByRole('button',{name:'Disconnect Wi-Fi',exact:true});
  await hiddenDisconnect.waitFor();
  assert.equal(await picker.locator('#wifi-location').isVisible(),false,'no Location Services button where the device gives no reason');
  // A Mac whose Torque Wi-Fi app may not use Location Services: the panel says where to allow it, and its button opens that page.
  await app.evaluate(({shell})=>{const f=globalThis.wifiFixture;f.opened=[];shell.openExternal=async url=>{f.opened.push(url);};f.status={...f.status,location:'denied'};});
  await page.evaluate(()=>deck.network());
  const allow=picker.getByRole('button',{name:'Open Location Services',exact:true});await allow.waitFor();
  assert.match(await page.locator('#wifi-summary').innerText(),/Turn on Torque Wi-Fi in System Settings → Privacy & Security → Location Services\.$/);
  assert.match(await page.locator('#drive-wifi-status').innerText(),/^Wi-Fi connected\./);
  assert.ok(await chip.evaluate(button=>button.hasAttribute('data-signal-unknown')),'connected icon stays visible without signal data');
  const rects=await picker.locator('button:visible').evaluateAll(buttons=>buttons.map(button=>{
    const {left,right}=button.getBoundingClientRect();return {label:button.textContent,left,right};
  }));
  for(const {label,left,right} of rects)assert.ok(left>=0&&right<=360&&right>left,label+' fits the 360px picker');
  await allow.click();for(let i=0;i<60&&!(await app.evaluate(()=>globalThis.wifiFixture.opened.length));i++)await page.waitForTimeout(50);
  assert.deepEqual(await app.evaluate(()=>globalThis.wifiFixture.opened),['x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices']);
  await hiddenDisconnect.click();await picker.waitFor({state:'hidden'});
  assert.deepEqual(await app.evaluate(()=>globalThis.wifiFixture.disconnects.at(-1)),{device:'en0',ssid:''});
  await page.waitForFunction(()=>document.querySelector('#network-chip').getAttribute('aria-label').startsWith('Wi-Fi not connected'));
  await page.setViewportSize({width:1280,height:800});

  await chip.click();await row('Workshop').click();await action.click();await dialog.waitFor();
  assert.equal(await page.locator('#wifi-popover input[type=password],#wifi-dialog input').count(),0);
  assert.match(await dialog.innerText(),/Workshop/);
  await page.click('#wifi-system-open');await page.click('#wifi-cancel');await dialog.waitFor({state:'hidden'});
  assert.equal(await app.evaluate(()=>globalThis.wifiFixture.systemOpens),2,'handoff and retry each open system settings');
  await chip.click();await row('Workshop').click();await action.click();await dialog.waitFor();
  await external('Robotics Lab');assert.ok(await dialog.isVisible(),'waits for the requested network');
  await external('Workshop');await dialog.waitFor({state:'hidden'});
  assert.equal(await app.evaluate(()=>globalThis.wifiFixture.systemOpens),3);
  assert.deepEqual(await app.evaluate(()=>globalThis.wifiFixture.joins),[['Robotics Lab',{password:undefined}],['Workshop',{password:undefined}],['Workshop',{password:undefined}]]);
  await external('');
  await page.evaluate(()=>requestSystemWifi('Workshop',{id:'saved-robot'}));
  await app.evaluate(()=>{globalThis.wifiFixture.status={available:true,native:true,connected:true,nameHidden:true,ssid:'',device:'en0'};});
  await page.evaluate(()=>deck.network());
  await dialog.getByText(/This device hides the network name/).waitFor();
  await page.click('#wifi-cancel');await dialog.waitFor({state:'hidden'});
  await app.evaluate(()=>{globalThis.wifiFixture.pauseJoin=true;});
  assert.deepEqual(await page.evaluate(()=>[0,1,2,3,4].map(wifiParts)),[[false,false,false,false],[true,false,false,false],[true,true,false,false],[true,true,true,false],[true,true,true,true]]);
  for(const scheme of ['light','dark']){
   await page.emulateMedia({colorScheme:scheme,reducedMotion:'no-preference'});
   for(const bars of [1,2,3,4]){await page.evaluate(b=>network({connected:true,ssid:'Robotics Lab',bars:b}),bars);assert.deepEqual(await lit(),[1,2,3,4].map(n=>n<=bars));await shot(`${scheme}-bars-${bars}`);}
   await page.evaluate(()=>network({connected:false}));assert.deepEqual(await lit(),[false,false,false,false]);await shot(`${scheme}-not-connected`);
   // A pending join: the chip says so and the parts animate (their colours change over time).
   await page.evaluate(()=>{window.__p=joinWifi('Robotics Lab').catch(()=>{});});
   await page.waitForFunction(()=>document.querySelector('#network-chip').hasAttribute('data-joining'));
   assert.match(await page.locator('#network-chip span').textContent(),/Connecting to Robotics Lab/);
   const colours=new Set();for(let i=0;i<12;i++){colours.add(await page.evaluate(()=>[2,3,4].map(n=>getComputedStyle(document.querySelector('#network-chip .bar-'+n)).color).join('|')));await page.waitForTimeout(150);}
   assert.ok(colours.size>2,'the joining animation changes the parts');
   if(out){await page.waitForTimeout(700);await chip.screenshot({path:path.join(out,`${scheme}-connecting.png`),scale:'device'});}
   // Success fills to the real level.
   await app.evaluate(()=>globalThis.joinOk());await page.evaluate(()=>window.__p);await page.evaluate(()=>network({connected:true,ssid:'Robotics Lab',bars:3}));
   assert.equal(await chip.getAttribute('data-joining'),null);assert.deepEqual(await lit(),[true,true,true,false]);
   // Failure leaves the previous state and the chip text returns.
   await page.evaluate(()=>{window.__p=joinWifi('Other').catch(()=>{});});await page.waitForFunction(()=>document.querySelector('#network-chip').hasAttribute('data-joining'));
   await app.evaluate(()=>globalThis.joinNo(Object.assign(Error('bad'))));await page.evaluate(()=>window.__p);await page.evaluate(()=>network(wifi));
   assert.equal(await chip.getAttribute('data-joining'),null);assert.deepEqual(await lit(),[true,true,true,false]);
  }
  // Reduced motion: a still connecting icon, the dot and first arc lit.
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForSelector('html[data-reduce-motion]');
  await page.evaluate(()=>{joinWifi('Robotics Lab');});await page.waitForFunction(()=>document.querySelector('#network-chip').hasAttribute('data-joining'));
  const still=()=>page.evaluate(()=>[1,2,3,4].map(n=>getComputedStyle(document.querySelector('#network-chip .bar-'+n)).color).join('|'));const a=await still();await page.waitForTimeout(500);assert.equal(await still(),a);
  if(out)await chip.screenshot({path:path.join(out,'reduced-motion-connecting.png'),scale:'device'});
  assert.deepEqual(errors,[]);console.log('Wi-Fi picker, system handoff and icon checks passed');
 }finally{await app?.close();fs.rmSync(env.DECK_DATA_DIR,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1);});
