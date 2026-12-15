#!/usr/bin/env node
'use strict';
// Builds src/mac-wifi/TorqueWiFi.app from src/mac-wifi/main.swift: the small app that tells Torque the Wi-Fi network's name on a
// Mac (src/network.cjs). Run it on an Apple Silicon Mac with Xcode after changing the Swift. The app is signed ad hoc; macOS ties
// its Location Services answer to that signature, so a rebuild asks the user again: rebuild only when the Swift changes.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.join(__dirname,'..'),dir=path.join(root,'src','mac-wifi'),app=path.join(dir,'TorqueWiFi.app'),contents=path.join(app,'Contents');
const why='Torque shows the name of the Wi-Fi network this computer is on, so you can see when you are on your robot’s network. macOS shares that name only with apps allowed to use Location Services. Torque never reads where you are.';
fs.rmSync(app,{recursive:true,force:true});fs.mkdirSync(path.join(contents,'MacOS'),{recursive:true});fs.mkdirSync(path.join(contents,'Resources'));
execFileSync('xcrun',['swiftc','-O','-target','arm64-apple-macos12','-o',path.join(contents,'MacOS','torque-wifi'),path.join(dir,'main.swift')],{stdio:'inherit'});
fs.copyFileSync(path.join(root,'ui','icon.icns'),path.join(contents,'Resources','torque.icns'));
const plist={CFBundleIdentifier:'dev.deckdriverstation.wifi',CFBundleName:'Torque Wi-Fi',CFBundleDisplayName:'Torque Wi-Fi',CFBundleExecutable:'torque-wifi',
  CFBundlePackageType:'APPL',CFBundleIconFile:'torque.icns',CFBundleShortVersionString:'1.0',CFBundleVersion:'1',LSMinimumSystemVersion:'12.0',LSUIElement:true,
  NSLocationUsageDescription:why,NSLocationWhenInUseUsageDescription:why};
const x=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
fs.writeFileSync(path.join(contents,'Info.plist'),`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n${
  Object.entries(plist).map(([k,v])=>`<key>${k}</key>${v===true?'<true/>':`<string>${x(v)}</string>`}`).join('\n')}\n</dict></plist>\n`);
execFileSync('/usr/bin/codesign',['--force','--sign','-',app],{stdio:'inherit'});
execFileSync('/usr/bin/codesign',['--verify','--strict',app],{stdio:'inherit'});
console.log(`${app}: ${fs.statSync(path.join(contents,'MacOS','torque-wifi')).size} bytes`);
