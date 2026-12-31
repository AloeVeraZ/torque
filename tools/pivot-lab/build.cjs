'use strict';
// Local-only instrumented web build. Fail closed if the diagnostic entry points change.
const fs=require('node:fs'),path=require('node:path');
const {headingFinish,labLines}=require('./compare.cjs');
module.exports=function instrument(out,validation=false){
  function edit(name,replacements){
    const file=path.join(out,name);
    let text=fs.readFileSync(file,'utf8');
    for(const [from,to] of replacements){
      const next=text.replaceAll(from,()=>to);
      if(next===text)throw Error('Missing pivot lab entry point in '+name+': '+from);
      text=next;
    }
    fs.writeFileSync(file,text);
  }
  const title=['Heading settling time','Pivot experiment'];
  edit('field-camera-auto.js',[title]);
  edit('robot-hardware-tests.js',[title,
    ['},Math.random,start,minimum);','},Math.random,start,minimum,false,'+validation+');'],
    [/async function headingFinish\([\s\S]*?(?=async function diagnostic\()/g,headingFinish+'\n'+labLines+'\n'],
    ['||!raw.problem&&!raw.approach&&raw.rounds.length!==5',''],
    [/if\(id==='heading-finish'&&r.rounds.some[\s\S]*?(?=if\(id==='imu-still'\))/g,"if(id==='heading-finish')return labLines(r);\n"],
    ['Final error must stay within 0.5% of each turn.','Local comparison only. Results will not be saved.']
  ]);
  edit('simulation.js',[
    ['async function saveProgress(record,expectedTarget,ids=[]){','async function saveProgress(record,expectedTarget,ids=[]){return true;'],
    ['function saveResult(id,result,source=tuningSource()){','function saveResult(id,result,source=tuningSource()){return;'],
    ['syncHubTuning=window.DeckHubTuningSync.create','syncHubTuning=()=>{}; void window.DeckHubTuningSync.create']
  ]);
};
if(require.main===module)require('../web.cjs').build({pivotLab:process.argv.includes('--validate')?'validate':true});
