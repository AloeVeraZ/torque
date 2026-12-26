'use strict';
// React for the unit tests: what a screen draws goes into its stand-in box as HTML text, written as the browser would write it.
const path=require('node:path'),deps=path.join(__dirname,'../../.cache/simulation-deps/node_modules');
const React=require(path.join(deps,'react')),{renderToStaticMarkup}=require(path.join(deps,'react-dom/server'));
globalThis.DeckReact={...React,flushSync:draw=>draw(),createRoot:box=>({render(el){
  box.innerHTML=renderToStaticMarkup(el).replace(/ (disabled|checked|selected|hidden|data-[a-z-]+)=""/g,' $1').replace(/ formNoValidate=""/g,' formnovalidate').replace(/&#x27;/g,'&#39;');}})};
require('../../ui/react-kit.js');require('../../ui/export-view.js');
