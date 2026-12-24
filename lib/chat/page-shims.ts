import type { FileMap } from "./page-files";
import { PERSON_ADDRESS, STAND_IN } from "./page-css";

/**
 * What a page expects of a browser and the frame withholds.
 *
 * The frame has an origin of its own that is nobody's (that is the security
 * boundary, see `artifact-sandbox.ts`). There the browser throws where a page
 * only wants to remember a theme or change its address, and one throw at the top
 * of a script is a page that does nothing. So each of these does what can be
 * done without leaving the frame. None of them opens a way out of it.
 */

/** Kinds of files a page reads while it runs, rather than being made of them. */
const READABLE = /\.(svg|json|csv|tsv|txt|md|xml|geojson|ya?ml|html?)$/i;

/** Files of the project the page names somewhere, so that it can read them. */
function readable(entry: string, files: FileMap): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, code] of files) {
    if (path === entry || !READABLE.test(path)) continue;
    const name = path.slice(path.lastIndexOf("/") + 1);
    for (const [other, text] of files) {
      if (other === path || !text.includes(name)) continue;
      out[path] = code;
      break;
    }
  }
  return out;
}

/** Text for a script tag that is data. */
const inScript = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

export function frameShims(entry = "", files: FileMap = new Map()): string {
  const folder = entry.includes("/") ? entry.slice(0, entry.lastIndexOf("/") + 1) : "";
  return `<script>(function(){
var F=${inScript(readable(entry, files))},D=${inScript(folder)};
function own(u){
  u=String(u||"").replace(/[?#].*$/,"");
  if(!u||/^[a-z][a-z0-9+.-]*:|^\\/\\//i.test(u))return null;
  var o=[],s=(u.charAt(0)==="/"?u.slice(1):D+u).split("/");
  for(var i=0;i<s.length;i++){if(s[i]==="..")o.pop();else if(s[i]&&s[i]!==".")o.push(s[i])}
  var p=o.join("/");
  return p in F?p:"public/"+p in F?"public/"+p:null;
}
function def(o,n,v){try{Object.defineProperty(o,n,v)}catch(e){}}
function mem(){var d=Object.create(null);return{
get length(){return Object.keys(d).length},
key:function(i){var k=Object.keys(d);return i<k.length?k[i]:null},
getItem:function(k){k=String(k);return k in d?d[k]:null},
setItem:function(k,v){d[String(k)]=String(v)},
removeItem:function(k){delete d[String(k)]},
clear:function(){d=Object.create(null)}}}
["localStorage","sessionStorage"].forEach(function(n){
var ok=false;try{ok=!!window[n]&&window[n].length>=0}catch(e){ok=false}
if(!ok)def(window,n,{value:mem(),configurable:true,enumerable:true})});
var jar={};
def(document,"cookie",{configurable:true,
get:function(){return Object.keys(jar).map(function(k){return k+"="+jar[k]}).join("; ")},
set:function(v){v=String(v);var kv=v.split(";")[0],i=kv.indexOf("="),k=kv.slice(0,i).trim();
if(/max-age=(0|-)|expires=thu, 01 jan 1970/i.test(v))delete jar[k];else jar[k]=kv.slice(i+1).trim()}});
def(navigator,"serviceWorker",{configurable:true,value:{controller:null,ready:new Promise(function(){}),register:function(){return new Promise(function(){})},getRegistrations:function(){return Promise.resolve([])},addEventListener:function(){},removeEventListener:function(){}}});
["pushState","replaceState"].forEach(function(n){var real=history[n];
history[n]=function(s,t,u){try{return real.call(history,s,t,u)}catch(e){try{return real.call(history,s,t)}catch(e2){}}}});
// A page may only move the cursor while somebody is in it. Otherwise it is in the box they write to Atlas in.
var focus=HTMLElement.prototype.focus,wanted=null,inside=false;
HTMLElement.prototype.focus=function(o){if(inside)focus.call(this,o);else wanted=this};
window.addEventListener("blur",function(){inside=false});
window.addEventListener("focus",function(){inside=true;var e=wanted;wanted=null;if(e&&e.isConnected&&document.activeElement===document.body)focus.call(e)});
var clip=navigator.clipboard,write=clip&&clip.writeText&&clip.writeText.bind(clip);
function byHand(t){return new Promise(function(ok,no){var a=document.createElement("textarea");a.value=t;a.style.cssText="position:fixed;opacity:0";
document.body.appendChild(a);a.select();var done=false;try{done=document.execCommand("copy")}catch(e){}a.remove();done?ok():no(new Error("The browser did not allow copying."))})}
var writeText=function(t){return write?write(t).catch(function(){return byHand(t)}):byHand(t)};
if(clip)def(clip,"writeText",{configurable:true,value:writeText});else def(navigator,"clipboard",{configurable:true,value:{writeText:writeText}});
var types={json:"application/json",geojson:"application/json",svg:"image/svg+xml",csv:"text/csv",html:"text/html",htm:"text/html",xml:"application/xml"};
var get=window.fetch;
if(get)window.fetch=function(q,o){var u,p=own(typeof q==="string"?q:q&&q.url||q);
return p?Promise.resolve(new Response(F[p],{status:200,headers:{"Content-Type":types[p.split(".").pop().toLowerCase()]||"text/plain"}})):/^https?:/i.test(u=typeof q==="string"?q:q&&q.url||String(q))?Promise.reject(new TypeError("The preview has no network, so "+u.split("/")[2]+" was not asked for data.")):get.apply(window,arguments)};
var person=new RegExp(${inScript(PERSON_ADDRESS)},"i"),S=${inScript(STAND_IN)};
window.addEventListener("error",function(e){var t=e.target;
if(!t||t===window||!/^(img|source|video|audio)$/i.test(t.tagName||""))return;
e.stopImmediatePropagation();
if(!/^img$/i.test(t.tagName)||t.__atlas)return;
t.__atlas=1;var u=t.getAttribute("src")||"",p=own(u);
if(p&&/\\.svg$/i.test(p)){t.src="data:image/svg+xml,"+encodeURIComponent(F[p]);return}
var h=0;for(var i=0;i<u.length;i++)h=(h*31+u.charCodeAt(i))%360;
t.removeAttribute("srcset");t.src=(person.test(u+" "+t.alt+" "+t.className)?S.person:S.hills).split("%7Bh%7D").join(h);
if(!t.style.objectFit)t.style.objectFit="cover"},true);
})();</script>`;
}
