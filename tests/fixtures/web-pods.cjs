'use strict';
module.exports=async page=>{
    // Exercise the normal disconnected state first. Only this isolated test can
    // opt into the built-in pod simulator. Never open a hardware session.
    await page.addInitScript(()=>Object.defineProperty(window,'DeckSwerveRun',{configurable:true,set(api){
      const create=api.create;
      api.create=opts=>{
        const {host}=opts,blocked=host.blocked;
        host.blocked=()=>window.testPods&&host.sim()?'':blocked();
        host.debug=()=>{throw Error('Unexpected hardware request in the pod simulator');};
        const pane=create(opts);
        window.enableTestPods=()=>{window.testPods=true;pane.paint();};
        return pane;
      };
      Object.defineProperty(window,'DeckSwerveRun',{value:api,writable:true,configurable:true});
    }}));
};
