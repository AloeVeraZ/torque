'use strict';
// Builds ui/vendor/react.js and its license text from the pinned react and react-dom in .cache/simulation-deps.
// build.cjs calls it; `node tools/simulation/react.cjs` builds only this.
const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'../..'),deps=path.join(root,'.cache/simulation-deps/node_modules'),vendor=path.join(root,'ui/vendor');
const pinned=require('./deps-package.json').dependencies;
module.exports=async()=>{
  for(const name of ['react','react-dom']){const found=require(path.join(deps,name,'package.json')).version;
    if(found!==pinned[name])throw Error(`${name} is ${found}; expected pinned ${pinned[name]}. Run node tools/simulation/fetch.cjs.`);}
  fs.mkdirSync(path.join(vendor,'licenses'),{recursive:true});
  await require(path.join(deps,'esbuild')).build({entryPoints:[path.join(__dirname,'react-entry.js')],outfile:path.join(vendor,'react.js'),bundle:true,minify:true,format:'iife',globalName:'DeckReact',platform:'browser',
    target:'es2022',nodePaths:[deps],legalComments:'eof',logLevel:'warning',define:{'process.env.NODE_ENV':'"production"'}});
  fs.copyFileSync(path.join(deps,'react/LICENSE'),path.join(vendor,'licenses/REACT-LICENSE'));
};
if(require.main===module)module.exports().catch(e=>{console.error(e.message||e);process.exitCode=1;});
