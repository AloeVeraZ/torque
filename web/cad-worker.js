// OpenCascade runs outside the UI thread. Reuse the desktop splitter and mesh format.
import {plan} from '../src/step-split.cjs';
import {merge,groups,tree,names,deflectionFor} from '../src/sim-geometry.cjs';
self.onmessage=async ({data:file})=>{
  try {
    importScripts('occt/occt-import-js.js');
    const occt=await self.occtimportjs({locateFile:file=>new URL('occt/'+file,self.location.href).href});
    const bytes=new Uint8Array(await file.arrayBuffer()),pieceSize=2.5*1024*1024;
    let text='';
    for(let offset=0;offset<bytes.length;offset+=32768)text+=String.fromCharCode(...bytes.subarray(offset,offset+32768));
    const planned=plan(text,Math.min(64,Math.ceil(bytes.length/pieceSize)||1));
    const meshes=[];
    for(let i=0;i<planned.count;i++){
      const src=planned.piece(i),input=new Uint8Array(src.length);
      for(let j=0;j<input.length;j++)input[j]=src.charCodeAt(j);
      const result=occt.ReadStepFile(input,{linearUnit:'inch',linearDeflectionType:'absolute_value',linearDeflection:deflectionFor(bytes.length),angularDeflection:.5});
      if(!result.success)throw Error('Torque could not read that STEP file. Try STEP AP214 or AP242.');
      const paths=[];
      function walk(node,parents){
        const trail=node.name?[...parents,node.name]:parents;
        for(const index of node.meshes||[])paths[index]=trail;
        for(const child of node.children||[])walk(child,trail);
      }
      if(result.root)walk(result.root,[]);
      result.meshes.forEach((m,j)=>meshes.push({name:m.name||'',path:paths[j]||[],color:m.color,
        position:Float32Array.from(m.attributes.position.array),normal:m.attributes.normal?Float32Array.from(m.attributes.normal.array):null,
        index:Uint32Array.from(m.index.array)}));
    }
    if(!meshes.length)throw Error('No solid parts were found in this STEP file.');
    const value={name:file.name,...merge(meshes),groups:groups(meshes),names:names(meshes),tree:tree(meshes),pieces:planned.count,simplified:0};
    self.postMessage({value},[value.positions,value.normals,value.colors,value.index,value.part].map(x=>x.buffer));
  }catch(e){self.postMessage({error:e?.message||'Torque could not read that STEP file. Try STEP AP214 or AP242.'});}
};
