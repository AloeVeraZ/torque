'use strict';
const path = require('node:path');
async function build(outDir) {
  const esbuild = require('../.cache/simulation-deps/node_modules/esbuild');
  const web = path.resolve(__dirname,'../web');
  const fflate = path.resolve(__dirname,'../.cache/simulation-deps/node_modules/three/examples/jsm/libs/fflate.module.js');
  await esbuild.build({
    entryPoints:[path.join(web,'camera.js')], outfile:path.join(outDir,'camera.js'),
    bundle:true, platform:'browser', target:'chrome110', minify:true,
    inject:[path.join(web,'camera-buffer.js')],
    loader:{'.md':'text','.sh':'text','.py':'text'},
    alias:{fflate},
    plugins:[{name:'camera-browser', setup(build) {
      // The desktop transport and folder writers are unused in the browser.
      build.onResolve({filter:/^node:(fs|path|http|zlib)$/}, ({path}) => ({path,namespace:'browser'}));
      build.onLoad({filter:/.*/,namespace:'browser'}, ({path}) => path === 'node:zlib'
        ? {contents:'export {deflateSync as deflateRawSync, zlibSync as deflateSync} from "fflate"',resolveDir:web}
        : {contents:'module.exports = Object.freeze({})'});
    }}]
  });
}
module.exports = {build};
