// Report a bug on the website: GitHub's new issue page in a new tab, filled in, on the repository the desktop's browser path uses
// (src/bug-report.cjs). Pictures cannot ride in an address, and a long description is cut; the download has all of it.
import {clean} from '../src/bug-report.cjs';
import {repository} from '../package.json';

const NEW_ISSUE=repository.url.replace(/\.git$/,'')+'/issues/new?';
// Someone signed out goes through GitHub's sign-in page, whose address carries this one encoded once more: that is what is measured.
const MAX_ADDRESS=7000,CUT='\n\n(cut short: paste the rest here)';
export function issueUrl(report,about){
  const {title,body}=clean({title:report?.title,body:report?.body});
  const url=text=>NEW_ISSUE+new URLSearchParams({title,body:`${text}\n\n---\n${about}`}),fits=text=>encodeURIComponent(url(text)).length<=MAX_ADDRESS;
  if(fits(body))return {url:url(body),cut:false};
  // By character, so an emoji is never halved.
  const all=Array.from(body);let low=0,high=all.length;
  while(low<high){const mid=Math.ceil((low+high)/2);if(fits(all.slice(0,mid).join('')+CUT))low=mid;else high=mid-1;}
  return {url:url(all.slice(0,low).join('')+CUT),cut:true};
}
// link: 'usb', 'wifi' or nothing. Only these fixed words go in, never the robot's name, address or serial number.
export function aboutText({version,channel,build,link},nav=navigator){
  const data=nav.userAgentData,brand=data?.brands?.find(b=>!/brand|^chromium$/i.test(b.brand));
  return `Torque ${version} (${channel}) on the website${build?`, build ${build}`:''}\nBrowser: ${brand?`${brand.brand} ${brand.version} on ${data.platform}`:nav.userAgent}\nRobot: ${
    link==='usb'?'connected over USB':link==='wifi'?'connected over Wi-Fi':'none open in Drive or over USB'}`;
}
// Runs inside the press with nothing awaited before the tab, or the browser blocks it.
export function openReport(report,about){
  const {url,cut}=issueUrl(report,about),tab=window.open(url,'_blank'),pictures=report.images?.length||0;
  if(!tab)return {opened:false,copy:true,message:'The browser blocked the new tab, so nothing was sent. Allow pop-ups for Torque with the icon at the right of the address bar, then press Open on GitHub again, or press Save report to keep a copy.'};
  tab.opener=null;
  return {opened:true,copy:cut,message:['Your report is open in a new tab. It is sent once you create the issue on GitHub.',
    pictures&&`Drag or paste your ${pictures===1?'picture':`${pictures} pictures`} into the issue there before you create it.`,
    cut?'The description was too long to fit, so its end is missing there. Copy the rest from here into the issue. Save report keeps the whole report.':'If GitHub does not load, press Save report to keep a copy.'].filter(Boolean).join(' ')};
}
// Save report: the whole report, pictures and all, for when GitHub is no help. Its words are checked as the issue's are.
export function savedCopy(report,about){
  clean({title:report?.title,body:report?.body});
  return {name:'Torque report.json',text:JSON.stringify({...report,about},null,2),
    message:'Torque report.json was downloaded with the whole report in it. If you cannot use GitHub, send that file to whoever helps your team.'};
}
