// Run after packaging the web app. Capture the live field and five environment
// details once, so opening Appearance never needs a WebGL context.
'use strict';
const {env}=require('../../tests/no-robot.cjs');
const {isolate}=require('../../tests/fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../web.cjs');
const fs=require('node:fs'),path=require('node:path');
const views={
  plain:[[200,-115,160],[72,72,0],44],
  christmas:[[131,-40,85],[132,246,66],42],
  championship:[[72,-120,80],[72,72,18],52],
  forest:[[100,65,58],[195,236,31],35],
  roosevelt:[[72,-120,80],[72,72,58],59],
  space:[[89,-21,58],[100,229,52],35]
};
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  const browser=await chromium.launch({channel:'chrome',env:env(),args:['--enable-unsafe-swiftshader']});
  try{
    const ctx=await browser.newContext({serviceWorkers:'block',colorScheme:'light'});
    await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      let lib;
      Object.defineProperty(window,'DeckThree',{configurable:true,get:()=>lib,set:v=>{
        class Renderer extends v.THREE.WebGLRenderer {
          constructor(...args){
            super(...args);
            const draw=this.render;
            this.render=(scene,camera)=>{
              draw.call(this,scene,camera);
              if(this.domElement.closest('#sim-3d .sim-3d-canvas'))window.field={renderer:this,scene,camera};
            };
          }
        }
        lib=Object.create(v,{THREE:{value:Object.create(v.THREE,{WebGLRenderer:{value:Renderer}})}});
      }});
    });
    const page=await ctx.newPage();
    await page.goto(url);
    await page.click('#web-browser-store');
    await page.click('#simulate-tab');
    await page.waitForFunction(()=>/Route ready/.test(document.querySelector('#sim-plan-status').textContent));
    if(!await page.isVisible('#sim-3d .sim-3d-canvas canvas'))await page.click('[data-view="3d"]:visible');
    await page.waitForFunction(()=>window.field&&document.querySelector('#sim-3d').dataset.fieldReady==='biobuzz');
    const shots=await page.evaluate(views=>{
      const {renderer,scene,camera}=window.field,T=DeckThree.THREE,shots={};
      renderer.setPixelRatio(1);
      renderer.setSize(480,270,false);
      for(const [id,[eye,target,fov]] of Object.entries(views)){
        const cam=camera.clone();
        cam.aspect=16/9;cam.fov=fov;cam.layers.enable(1);cam.position.set(...eye);
        cam.lookAt(...target);cam.updateProjectionMatrix();
        let stage=scene;
        if(id!=='plain'){
          stage=new T.Scene();
          for(const child of scene.children)if(child.isLight)stage.add(child.clone());
          stage.add(DeckSimScenes.build(id,T,DeckThree).group);
        }
        renderer.render(stage,cam);
        shots[id]=renderer.domElement.toDataURL('image/webp',.91).split(',')[1];
      }
      return shots;
    },views);
    for(const [id,data] of Object.entries(shots))fs.writeFileSync(path.resolve(__dirname,'../../ui/assets/scenes',id+'.webp'),Buffer.from(data,'base64'));
  }finally{await browser.close();server.close();}
})();
