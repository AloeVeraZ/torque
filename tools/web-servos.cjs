'use strict';
const path = require('node:path');
async function build(outDir) {
  const esbuild = require('../.cache/simulation-deps/node_modules/esbuild');
  const web = path.resolve(__dirname, '../web');
  await esbuild.build({
    entryPoints: [path.join(web, 'servos.js')], outfile: path.join(outDir, 'servos.js'),
    bundle: true, platform: 'browser', target: 'chrome110', minify: true,
    inject: [path.join(web, 'servos-buffer.js')],
    // Desktop helpers, local files and firmware are never used by the browser API.
    plugins: [{name: 'servo-browser', setup(build) {
      build.onResolve({filter: /^node:(fs|path|child_process|crypto)$/}, ({path}) => ({path, namespace: 'desktop'}));
      build.onLoad({filter: /.*/, namespace: 'desktop'}, () => ({contents: 'module.exports = Object.freeze({})'}));
    }}]
  });
}
module.exports = {build};
