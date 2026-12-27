#!/usr/bin/env node
'use strict';
// Builds the simulator's physics (tools/simulation/physics, with Rapier inside) into sim-runtime/torque-physics.cjs, which
// src/sim-engine.cjs loads and tools/web-physics.cjs bundles again for the browser.
const fs=require('node:fs'),path=require('node:path'),{gzipSync}=require('node:zlib');
const root=path.resolve(__dirname,'../..'),deps=path.join(root,'.cache/simulation-deps/node_modules'),out=path.join(root,'sim-runtime/torque-physics.cjs');
async function build(){
  await require(path.join(deps,'esbuild')).build({entryPoints:[path.join(__dirname,'physics/index.js')],outfile:out,bundle:true,
    format:'cjs',platform:'neutral',target:'es2022',minify:true,legalComments:'inline',mainFields:['module','main'],nodePaths:[deps]});
  const file=fs.readFileSync(out);console.log(`${path.relative(root,out)}: ${file.length} bytes, ${gzipSync(file).length} gzipped`);
}
module.exports={build};
if(require.main===module)build().catch(e=>{console.error(e.message);process.exit(1);});
