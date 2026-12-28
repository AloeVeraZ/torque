// Measure actual field and chassis geometry in an isolated browser. Usage: node tests/field-scale-ui.cjs [built site]
'use strict';
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',browser=await chromium.launch({channel:'chrome',headless:true,env:env(),args:['--enable-unsafe-swiftshader']});
  try{
    const ctx=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'});await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      const kept=window.measure={};let value;
      Object.defineProperty(window,'DeckThree',{configurable:true,get:()=>value,set:v=>{
        const T=v.THREE;
        class Renderer extends T.WebGLRenderer{
          constructor(...args){
            super(...args);const draw=this.render;
            this.render=(s,c)=>{
              draw.call(this,s,c);
              if(!c.isPerspectiveCamera)return;
              if(this.domElement.closest('#sim-3d .sim-3d-canvas'))kept.scene=s;
              if(this.domElement.closest('#film')){kept.film=c.position.z;kept.recording=s;}
            };
          }
        }
        class Orbit extends v.OrbitControls{constructor(...a){super(...a);if(a[1].closest('#sim-3d .sim-3d-canvas'))kept.controls=this;}}
        value=Object.create(v,{THREE:{value:Object.create(T,{WebGLRenderer:{value:Renderer}})},OrbitControls:{value:Orbit}});
      }});
    });
    const page=await ctx.newPage();page.setDefaultTimeout(35000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.click('#web-browser-store');await page.click('#simulate-tab');
    await page.waitForFunction(()=>/Route ready/.test(document.querySelector('#sim-plan-status').textContent));
    await page.waitForFunction(()=>+document.querySelector('#sim-robot-image').getAttribute('width')>0);
    const plan=await page.evaluate(()=>{
      const size=sel=>{const el=document.querySelector(sel),b=el.getBBox(),m=el.getScreenCTM();return [b.width*Math.hypot(m.a,m.b),b.height*Math.hypot(m.c,m.d)];};
      const mat=size('[data-field-art=biobuzz] [data-role=floor]'),robot=size('#sim-robot-image'),box=size('#field-robot rect');
      return {mat,robot,box};
    });
    await page.click('[data-view="3d"]:visible');
    await page.waitForFunction(()=>measure.scene&&document.querySelector('#sim-3d').dataset.robot==='model');
    const field=await page.evaluate(()=>{
      const T=DeckThree.THREE,size=o=>new T.Box3().setFromObject(o,true).getSize(new T.Vector3()).toArray();
      let kit,mat;
      measure.scene.traverse(o=>{
        if(o.userData.nativeSize&&o.userData.keep)kit=size(o.clone());
        // The tiled floor is the field-wide mesh as thick as the foam, not the tape on it.
        if(o.isMesh&&o.geometry.attributes.uv1&&o.geometry.attributes.color){
          const d=size(o);if(d[0]>140&&Math.abs(d[2]-DeckFieldBiobuzz.tiles.thickness)<.001)mat=d;
        }
      });
      return {kit,mat};
    });
    const close=(a,b,label)=>assert.ok(Math.abs(a-b)<.01,label+': '+a+' vs '+b);
    for(const [axis,inches] of [17.32,17.79].entries()){
      close(field.mat[axis],141.4,'mat inside the walls');
      close(field.kit[axis],inches,'Starter Mecanum CAD in inches');
      close(plan.robot[axis]/plan.mat[axis]*field.mat[axis],field.kit[axis],'2D image vs 3D chassis');
      close(plan.box[axis]/plan.mat[axis]*field.mat[axis],inches,'2D collision footprint');
    }
    const cube=page.locator('#sim-3d .sim-field-cube');
    await cube.locator('[data-side=bottom]').dispatchEvent('click');
    const z=()=>page.evaluate(()=>measure.controls.object.position.z);
    assert.ok(await z()>0);
    assert.equal(await cube.locator('.cube-part[role=button]').count(),17);
    await cube.locator('[data-side=front]').dispatchEvent('click');
    await cube.locator('[data-side=front]').dispatchEvent('keydown',{key:'ArrowUp',shiftKey:true});
    assert.ok(await z()>0);
    const over=await page.evaluate(()=>{
      const c=measure.controls;c.object.position.copy(c.target);c.object.position.z-=120;c.update();return c.object.position.z;
    });
    assert.ok(over>0);
    const film=await page.evaluate(async()=>{
      const T=DeckThree.THREE,host=document.createElement('div');host.id='film';
      const view=DeckSim3D.create(host,{video:true,width:320,height:240});
      const pose={p:[50,25,-100],l:[60,60,4],fov:50},state={layout:{zones:[],pins:[]},start:{x:50,y:50,heading:0}};
      const body=DeckRobotModel.place(new T.BoxGeometry(304.8,406.4,101.6),{units:'mm',front:'+x',top:'+z'},{front:9,rear:9,half:9});
      const pic=DeckRobotModel.silhouette(body),custom=[pic.x1-pic.x0,pic.y1-pic.y0];
      await view.setField({field:'empty',bounds:{x0:0,y0:0,x1:96,y1:96},footprint:{front:6,rear:6,half:8}});
      view.setModel(body);view.shoot(null,state,.02,'chase',pose);const chase=measure.film;
      measure.film=null;view.picture(null,state,[{pose,rect:[0,0,320,240]}]);let model,mat;
      measure.recording.traverse(o=>{
        if(o.userData.nativeSize&&o.userData.keep)model=new T.Box3().setFromObject(o,true).getSize(new T.Vector3()).toArray();
        if(o.geometry?.parameters?.depth===.6)mat=new T.Box3().setFromObject(o,true).getSize(new T.Vector3()).toArray();
      });
      const picture=measure.film;
      // Enlarging the empty field must move the trees outside the walls.
      DeckSimScenes.set('christmas');
      await view.setField({field:'empty',bounds:{x0:0,y0:0,x1:216,y1:288},footprint:{front:6,rear:6,half:8}});
      const shots=[{pose:{p:[108,20,100],l:[108,450,36],fov:50},rect:[0,0,320,240]}];
      const draw=time=>view.picture({time},state,shots).toDataURL();
      const first=draw(0),later=draw(5),again=draw(0);
      const scene=measure.recording.children.find(o=>o.isGroup&&o.layers.mask===2);
      const center=scene.localToWorld(new T.Vector3(72,72,0)).toArray();
      const north=scene.localToWorld(new T.Vector3(72,144,0)).y;
      view.dispose();
      return {chase,picture,original:pose.p[2],custom,model,mat,center,north,moved:first!==later,repeatable:first===again};
    });
    for(const [axis,inches] of [12,16].entries()){
      close(film.mat[axis],96,'custom mat');
      close(film.custom[axis],inches,'2D mm to inches');
      close(film.model[axis],inches,'3D mm to inches');
    }
    assert.ok(film.chase>0&&film.picture>0);assert.equal(film.original,-100);
    assert.deepEqual(film.center,[108,144,0]);assert.ok(film.north>=288);
    assert.ok(film.moved&&film.repeatable,'the editor animates scenery and seeking back restores the picture');
    assert.deepEqual(errors,[]);
    console.log('PASS: kit and custom CAD match the mat scale in 2D and 3D. Field cube, orbit and video stay above the mat.');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
