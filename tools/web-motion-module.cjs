'use strict';
const path = require('node:path');
async function build(outDir) {
  const esbuild = require('../.cache/simulation-deps/node_modules/esbuild');
  await esbuild.build({
    entryPoints:[path.resolve(__dirname,'../web/motion-module.js')],
    outfile:path.join(outDir,'motion-module.js'),bundle:true,platform:'browser',target:'chrome110',minify:true,
    // The editor uses the shared Python literal parser. Desktop project ZIP
    // download and deployment are deliberately absent from the web API.
    plugins:[{name:'local-motion-module',setup(build) {
      build.onResolve({filter:/^node:zlib$/},({path}) => ({path,namespace:'desktop'}));
      build.onLoad({filter:/.*/,namespace:'desktop'},() => ({contents:'module.exports = Object.freeze({})'}));
    }}]
  });
}
module.exports = {build};
