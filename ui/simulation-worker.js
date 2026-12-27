'use strict';
// Route planning runs here so a large visibility graph cannot stall the driver station UI.
// A route that cannot keep clear of everything still comes back, driven on physics: its blocked paths are listed in
// result.unclear (ui/sim-planner.js planLoose). Only what physics cannot settle comes back as an error.
// WebKit can cancel a pending import when the user reloads or switches
// libraries. A failed import belongs to that request. The next one can retry.
let loaded=false;
onmessage=event=>{
  const {id,project,footprint,fieldZones,field}=event.data||{};
  if(!loaded){
    try{
      importScripts('vendor/planning.js','sim-planner.js');
      loaded=true;
    }catch(error){
      if(error.name!=='NetworkError')throw error;
      const message='The route planner could not load. Reconnect and try again.';
      postMessage({id,error:message,issues:[{pin:null,code:'path',message}]});
      return;
    }
  }
  try{postMessage({id,result:DeckPlanner.plan(project,footprint,fieldZones,field)});}
  catch(error){
    let issues=[];
    try{issues=DeckPlanner.analyze(project,footprint,fieldZones,field,true);}catch{}
    try{postMessage({id,result:DeckPlanner.planLoose(project,footprint,fieldZones,field,issues)});}
    catch{postMessage({id,error:error.message,issues});}
  }
};
