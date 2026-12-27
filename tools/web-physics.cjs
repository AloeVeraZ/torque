'use strict';
// The simulation build supplies the physics with Rapier's WASM embedded.
const fs=require('node:fs'),path=require('node:path');

async function build(outDirectory){
  const root=path.resolve(__dirname,'..'),runtime=path.join(root,'sim-runtime','torque-physics.cjs');
  if(!fs.existsSync(runtime))throw Error('Build the simulation runtime first with node tools/simulation/build.cjs.');
  const esbuild=require('../.cache/simulation-deps/node_modules/esbuild');
  await esbuild.build({
    entryPoints:[path.join(root,'web/physics-worker.js')],
    outfile:path.join(outDirectory,'physics-worker.js'),bundle:true,
    platform:'browser',target:'chrome110',minify:true,
    // Desktop-only paths in SimEngine are lazy and unreachable with the local controller.
    external:['node:fs','node:os','node:path','node:child_process','*/sim-ftc.js']
  });
  fs.copyFileSync(path.join(root,'web/physics.js'),path.join(outDirectory,'physics.js'));
}
module.exports={build};
