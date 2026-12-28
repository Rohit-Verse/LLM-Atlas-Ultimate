import { PAGE_PROTOCOL } from "./protocol";

/**
 * The scripts Atlas puts into a page it looks after.
 *
 * `watchScript` goes into every page: it knows what is on it, what it is
 * called, whether anything listens to it, and whether its text can be read.
 * `bridgeScript` answers Atlas's questions with that. The try-out
 * (`lib/chat/page-tryout.ts`) uses the same knowledge.
 *
 * They run in the page's own world, so nothing in here is a secret and nothing
 * the page says through it is trusted. They stand in the head after Atlas's
 * other scripts and before anything of the page, so that they hear about every
 * listener the page adds and about none of Atlas's.
 */

const script = (code: string) => `<script data-atlas>${code}</script>`;

export function watchScript(): string {
  return script(WATCH);
}

export function bridgeScript(opts: {
  /** Atlas's own address: nobody else is answered. */
  host: string;
  /** Atlas uses this page itself, unseen: what waits for a person is answered at once. */
  alone?: boolean;
}): string {
  return script(bridgeCode(opts));
}

/** For the Chrome window on the person's computer: Atlas is reached through the browser itself, and presses are real ones. */
export const chromeScript = (): string => `if(window.top===window){${WATCH}\n${bridgeCode({ host: "", real: true })}}`;

/** The same without tags, for the pages of a server that is told what to put into them. */
export function serverScript(host: string): string {
  return `if(window.parent!==window){${WATCH}\n${bridgeCode({ host })}}`;
}

const bridgeCode = ({ host, alone = false, real = false }: { host: string; alone?: boolean; real?: boolean }) =>
  BRIDGE.replace("$PROTOCOL", () => JSON.stringify(PAGE_PROTOCOL)).replace("$HOST", () => JSON.stringify(host)).replace("$ALONE", () => String(alone)).replace("$REAL", () => String(real));

const WATCH = String.raw`(function(w){
if(w.__atlasPage)return;
var D=document,heard=new WeakMap(),HEARD=/^(click|dblclick|mousedown|mouseup|pointerdown|pointerup|touchstart|touchend|submit|keydown|contextmenu)$/;
var add=EventTarget.prototype.addEventListener;
EventTarget.prototype.addEventListener=function(t,f,o){
  if(f&&HEARD.test(t)){var to=this||w;try{var s=heard.get(to);if(!s)heard.set(to,s={});s[t]=1}catch(e){}}
  return add.call(this||w,t,f,o);
};
function own(e){return !!(e&&e.closest&&e.closest('[data-atlas]'))}
function shown(e){
  if(!e.getBoundingClientRect)return false;
  var c=getComputedStyle(e);
  if(c.display==='none'||c.visibility!=='visible')return false;
  if(c.display==='contents')return true;
  var r=e.getBoundingClientRect();
  return r.width>0&&r.height>0;
}
function off(e){return !!(e.disabled||e.getAttribute('aria-disabled')==='true'||e.closest('[inert],fieldset:disabled'))}
function flat(s){return String(s||'').replace(/\s+/g,' ').trim()}
function cut(s,n){s=flat(s);return s.length>n?s.slice(0,n)+'…':s}
function quoted(s,n){return '"'+cut(s,n||80).replace(/"/g,"'")+'"'}
function words(e){return flat(e.innerText===undefined?e.textContent:e.innerText)}
function named(e){
  var t=e.tagName,by=e.getAttribute('aria-labelledby'),n='';
  if(by)n=by.split(/\s+/).map(function(i){var x=D.getElementById(i);return x?words(x):''}).join(' ');
  n=flat(n)||flat(e.getAttribute('aria-label'));
  var field=/^(INPUT|SELECT|TEXTAREA)$/.test(t);
  if(!n&&e.labels&&e.labels[0]){
    var l=e.labels[0].cloneNode(true);
    Array.prototype.forEach.call(l.querySelectorAll('input,select,textarea,script,style'),function(x){x.remove()});
    n=flat(l.textContent);
  }
  if(!n&&t==='INPUT'&&/^(button|submit|reset)$/i.test(e.type))n=e.value||e.type;
  if(!n&&!field)n=words(e);
  if(!n){var i=e.querySelector&&e.querySelector('img[alt],svg title');if(i)n=flat(i.getAttribute('alt')||i.textContent)}
  return cut(n||e.getAttribute('placeholder')||e.getAttribute('title')||e.getAttribute('name')||e.id||'',80);
}
var ROLES={BUTTON:'button',SELECT:'list to choose from',TEXTAREA:'text field',SUMMARY:'button',CANVAS:'drawing area',VIDEO:'video',AUDIO:'sound'};
var KINDS={checkbox:'checkbox',radio:'radio',range:'slider',button:'button',submit:'button',reset:'button',image:'button',color:'color field',file:'file field'};
function role(e){
  var r=e.getAttribute('role');
  if(r&&/^(button|link|tab|checkbox|radio|switch|menuitem|option|slider|textbox|combobox|menuitemcheckbox|menuitemradio|treeitem|gridcell)$/.test(r))return r==='textbox'?'text field':r;
  if(e.tagName==='A')return e.hasAttribute('href')?'link':null;
  if(e.tagName==='INPUT'){var k=(e.getAttribute('type')||'text').toLowerCase();return k==='hidden'?null:KINDS[k]||(k==='text'?'text field':k+' field')}
  if(e.isContentEditable&&!(e.parentElement&&e.parentElement.isContentEditable))return 'text field';
  if(e.tagName==='LABEL')return null;
  return ROLES[e.tagName]||null;
}
/** What React was given for this element, which it keeps on it. */
function given(e){for(var k in e)if(k.indexOf('__reactProps$')===0)return e[k];return null}
function isRoot(e){for(var k in e)if(k.indexOf('__reactContainer$')===0||k==='_reactListening')return true;return false}
var ON=['onclick','ondblclick','onmousedown','onmouseup','onpointerdown','onpointerup','ontouchstart','ontouchend'];
/** Whether pressing it can do anything: true, false, or null when that cannot be told from here. */
function answers(e){
  var form=e.form||null,k=(e.getAttribute('type')||(e.tagName==='BUTTON'?'submit':'')).toLowerCase();
  if(form&&k==='reset')return true;
  if(form&&(k==='submit'||k==='image')){
    var p=given(form);
    if(form.onsubmit||(heard.get(form)||{}).submit||(p&&p.onSubmit))return true;
  }
  if(e.closest('a[href]:not([href="#"]):not([href=""]),label,summary'))return true;
  if(e.hasAttribute('popovertarget')||e.hasAttribute('commandfor'))return true;
  var maybe=false;
  for(var n=e;n;n=n.parentNode||n.host){
    var top=n===D||n===D.documentElement||n===D.body,h=heard.get(n),i;
    for(i=0;i<ON.length;i++)if(n[ON[i]]){if(top)maybe=true;else return true}
    var g=n.nodeType===1?given(n):null;
    if(g)for(var a in g)if(typeof g[a]==='function'&&/^on(Click|DoubleClick|Mouse(Down|Up)|Pointer(Down|Up)|Touch(Start|End)|KeyDown)/.test(a))return true;
    if(h&&!isRoot(n)){
      for(var t in h)if(t!=='submit'&&t!=='contextmenu'&&(t!=='keydown'||n===e)){if(top)maybe=true;else return true}
      if(h.submit&&top)maybe=true;
    }
  }
  var W=heard.get(w);
  if(W)for(var y in W)if(y!=='keydown')maybe=true;
  if(w.onclick||w.onmousedown||w.onpointerdown)maybe=true;
  return maybe?null:false;
}
// ── Can it be read ──
var pen,seen={};
function rgba(c){
  if(!c||c==='transparent')return [0,0,0,0];
  if(seen[c])return seen[c];
  var m=/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+)(%?))?\s*\)$/.exec(c);
  if(m)return seen[c]=[+m[1],+m[2],+m[3],m[4]===undefined?1:m[5]?m[4]/100:+m[4]];
  try{
    if(!pen){var v=D.createElement('canvas');v.width=v.height=1;pen=v.getContext('2d',{willReadFrequently:true})}
    pen.clearRect(0,0,1,1);pen.fillStyle='#000';pen.fillStyle=c;pen.fillRect(0,0,1,1);
    var d=pen.getImageData(0,0,1,1).data;
    return seen[c]=[d[0],d[1],d[2],d[3]/255];
  }catch(e){return null}
}
function over(a,b){var o=a[3]+b[3]*(1-a[3]);return o?[0,1,2].map(function(i){return (a[i]*a[3]+b[i]*b[3]*(1-a[3]))/o}).concat(o):[0,0,0,0]}
function light(c){var v=[0,1,2].map(function(i){var x=c[i]/255;return x<=.03928?x/12.92:Math.pow((x+.055)/1.055,2.4)});return .2126*v[0]+.7152*v[1]+.0722*v[2]}
function ratio(a,b){var x=light(a),y=light(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
function hex(c){return '#'+[0,1,2].map(function(i){return ('0'+Math.round(c[i]).toString(16)).slice(-2)}).join('')}
/** The colors that may lie behind it, or null when a picture or something else does. */
function behind(e){
  var under=[0,0,0,0];
  for(var n=e;n&&n.nodeType===1;n=n.parentElement||(n.getRootNode&&n.getRootNode().host)){
    var c=getComputedStyle(n),b=rgba(c.backgroundColor);
    if(!b)return null;
    if(n!==e&&(+c.opacity<.99||/blend/.test(c.mixBlendMode)))return null;
    if(n!==D.body&&n!==D.documentElement)for(var p=0;p<2;p++){
      var x=getComputedStyle(n,p?'::after':'::before');
      if(x.content&&x.content!=='none'&&x.content!=='normal'&&x.position==='absolute'&&(x.backgroundImage!=='none'||(rgba(x.backgroundColor)||[0,0,0,1])[3]>.05))return null;
    }
    if(c.backgroundImage&&c.backgroundImage!=='none'){
      if(/url\(|image-set|paint\(/.test(c.backgroundImage))return null;
      var stops=(c.backgroundImage.match(/rgba?\([^)]*\)|(?:oklch|oklab|lab|lch|color|hsla?)\([^)]*\)|#[0-9a-f]{3,8}\b/gi)||[]).map(rgba);
      if(!stops.length||stops.some(function(s){return !s||s[3]<.95}))return null;
      return stops.map(function(s){return over(under,s)});
    }
    under=over(under,b);
    if(under[3]>.98)return [under];
    if(c.position==='fixed'||c.position==='absolute')return null;
  }
  return [over(under,[255,255,255,1])];
}
function inFront(){
  return Array.prototype.filter.call(D.querySelectorAll('img,video,canvas,svg,picture,iframe'),shown).map(function(e){return {e:e,r:e.getBoundingClientRect()}});
}
/** Text that is hard to read, worst first: {ratio, need, text, ink, paper}. */
function faint(){
  var out=[],n=0,pics=null,walk=D.createTreeWalker(D.body||D.documentElement,4),t,done=new Set();
  while((t=walk.nextNode())&&n<1500){
    if(!flat(t.data))continue;
    var e=t.parentElement;
    if(!e||done.has(e)||/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TITLE)$/.test(e.tagName)||own(e))continue;
    done.add(e);n++;
    if(!shown(e)||off(e)||e.closest('[aria-hidden=true],svg'))continue;
    var c=getComputedStyle(e),size=parseFloat(c.fontSize);
    if(size>=60||+c.opacity<.5||/text/.test(c.webkitBackgroundClip||''))continue;
    var ink=rgba(c.webkitTextFillColor||c.color)||rgba(c.color);
    if(!ink||ink[3]<.1||(c.textShadow&&c.textShadow!=='none')||(parseFloat(c.webkitTextStrokeWidth)>0))continue;
    var papers=behind(e);
    if(!papers)continue;
    var best=null,at=0;
    papers.forEach(function(p){var r=ratio(over(ink,p),p);if(r>at){at=r;best=p}});
    var need=size>=24||(size>=18.6&&+c.fontWeight>=700)?3:4.5;
    if(at>=need)continue;
    pics=pics||inFront();
    var b=e.getBoundingClientRect();
    if(pics.some(function(x){return !e.contains(x.e)&&!x.e.contains(e)&&x.r.left<b.right-2&&x.r.right>b.left+2&&x.r.top<b.bottom-2&&x.r.bottom>b.top+2}))continue;
    out.push({ratio:at,need:need,text:cut(t.data,40),ink:hex(over(ink,best)),paper:hex(best)});
  }
  return out.sort(function(a,b){return a.ratio-b.ratio});
}
/** The same colors once, with how often. */
function sayFaint(list){
  var by={},keys=[];
  list.forEach(function(f){var k=f.ink+f.paper;if(!by[k]){by[k]=[f,0];keys.push(k)}by[k][1]++});
  return keys.map(function(k){var f=by[k][0],n=by[k][1]-1;
    return (f.ratio<2?'Text that can hardly be seen: ':'Text that is hard to read: ')+quoted(f.text,40)+(n?' and '+n+' more':'')+' in '+f.ink+' on '+f.paper+' (contrast '+f.ratio.toFixed(1)+', it needs '+f.need+').'});
}
Object.defineProperty(w,'__atlasPage',{value:{own:own,shown:shown,off:off,flat:flat,cut:cut,quoted:quoted,words:words,named:named,role:role,answers:answers,faint:faint,sayFaint:sayFaint,heard:heard,add:add}});
})(window);`;

const BRIDGE = String.raw`(function(w){
var P=$PROTOCOL,HOST=$HOST,ALONE=$ALONE,REAL=$REAL,D=document,K=w.__atlasPage,now=function(){return performance.now()};
if(!K||w.__atlasBridge)return;
Object.defineProperty(w,'__atlasBridge',{value:true});
var told=0,marks=new WeakMap(),byMark={},last=0,drawn=0,logs=[],open=0;
var tell=REAL&&w.__atlasTell,THEIRS=REAL&&!/^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/i.test(location.hostname);
function post(m){m.protocol=P;try{REAL?tell(JSON.stringify(m)):parent.postMessage(m,HOST||'*')}catch(e){}}
/** What only a hand on the mouse and the keys can do. Done when the browser says so. */
var hands={},hand1=0;
function handOnce(does){return new Promise(function(ok){var id=++hand1;hands[id]=ok;post({kind:'hand',id:id,does:does})})}
/** Now and then a browser drops a press on a page that has just come. What never arrived did nothing, so it is done again. */
async function hand(does){
  await firstDrawn;
  var kind=does.press?'mousedown':does.key?'keydown':'',came=false,hear=function(e){if(e.isTrusted)came=true};
  if(!kind)return handOnce(does);
  K.add.call(w,kind,hear,true);
  for(var i=0;i<6&&!came;i++){
    if(i)await new Promise(function(ok){w.setTimeout(ok,150)});
    await handOnce(does);
  }
  EventTarget.prototype.removeEventListener.call(w,kind,hear,true);
  // Chrome's own dialogs, such as its warning about a leaked password, lie over the page until they are answered.
  if(!came)throw new Error('Chrome does not pass on what is pressed. It is probably showing a question or a warning of its own in its window. Ask the person to answer it there, and go on when they say it is done.');
}
/** A browser drops what is pressed before a page has been drawn for the first time. One that nobody looks at is never drawn. */
var firstDrawn=REAL&&new Promise(function(ok){
  var later=w.setTimeout.bind(w);
  try{new PerformanceObserver(function(l){if(l.getEntriesByName('first-contentful-paint').length)later(ok,30)}).observe({type:'paint',buffered:true})}catch(e){}
  function wait(){later(ok,1500)}
  if(D.readyState==='loading')D.addEventListener('DOMContentLoaded',wait);else wait();
});
function text(a){
  if(a===null||a===undefined)return String(a);
  if(typeof a==='string')return a;
  try{
    if(a instanceof Error||(a.stack&&a.message))return String(a.stack||a.message);
    if(a.nodeType===1)return '<'+a.tagName.toLowerCase()+(a.id?'#'+a.id:'')+'>';
    if(typeof a==='function')return 'function '+(a.name||'');
    if(typeof a==='object'){var had=new WeakSet();return JSON.stringify(a,function(k,v){if(v&&typeof v==='object'){if(had.has(v))return '…';had.add(v);if(v.nodeType===1)return text(v)}return typeof v==='bigint'?String(v):v})}
  }catch(e){}
  return String(a);
}
function log(level,t){
  t=K.cut(t,600);
  logs.push({kind:level,text:t});
  if(logs.length>400)logs.splice(0,100);
  if(++told<=500)post({kind:'log',level:level,text:t});
}
['log','info','warn','error','debug'].forEach(function(k){
  var real=console[k];
  console[k]=function(){log(k==='debug'?'log':k,Array.prototype.map.call(arguments,text).join(' '));if(real)real.apply(console,arguments)};
});
K.add.call(w,'error',function(e){
  var t=e.target;
  if(t&&t!==w&&t.tagName){log('error','Could not load <'+t.tagName.toLowerCase()+'> '+K.cut(t.src||t.href||'',200));return}
  var at=e.lineno&&e.filename&&!/^about:/.test(e.filename)?' ('+e.filename.replace(/^https?:\/\/[^/]+/,'').replace(/\?.*$/,'')+', line '+e.lineno+')':'';
  log('error',(e.message||text(e.error)||'Script error')+at);
},true);
K.add.call(w,'unhandledrejection',function(e){log('error','Uncaught (in promise) '+K.cut(text(e.reason),500))});
// ── What it asks the network for ──
var ask=w.fetch;
if(ask)w.fetch=function(q,o){
  var what=((o&&o.method)||(q&&q.method)||'GET').toUpperCase()+' '+K.cut(typeof q==='string'?q:(q&&q.url)||String(q),200);
  open++;
  return ask.apply(w,arguments).then(function(r){open--;log('net',what+' '+r.status);return r},function(e){open--;log('net',what+' failed: '+(e&&e.message));throw e});
};
if(w.XMLHttpRequest){
  var start=XMLHttpRequest.prototype.open,send=XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open=function(m,u){this.__atlas=String(m).toUpperCase()+' '+K.cut(String(u),200);return start.apply(this,arguments)};
  XMLHttpRequest.prototype.send=function(){var x=this;open++;K.add.call(x,'loadend',function(){open--;log('net',x.__atlas+' '+(x.status||'failed'))});return send.apply(x,arguments)};
}
// ── What only a person can answer ──
function put(o,k,v){try{Object.defineProperty(o,k,{value:v,configurable:true,writable:true})}catch(e){}}
if(ALONE){
  put(w,'alert',function(m){log('ask','It showed a message: '+K.quoted(m,300))});
  put(w,'confirm',function(m){log('ask','It asked '+K.quoted(m,300)+' and was told yes');return true});
  put(w,'prompt',function(m,d){d=d||'Test';log('ask','It asked '+K.quoted(m,300)+' and was given '+K.quoted(d));return d});
  put(w,'print',function(){log('ask','It opened the print window')});
  var yes=function(){return Promise.resolve()},E=Element.prototype;
  put(E,'requestFullscreen',function(){log('ask','It asked to fill the screen');return yes()});
  put(E,'requestPointerLock',yes);put(E,'setPointerCapture',function(){});put(E,'releasePointerCapture',function(){});
  // The cursor stays with the person, whatever the page would like.
  put(HTMLElement.prototype,'focus',function(){});
  if(navigator.clipboard)put(navigator.clipboard,'writeText',function(t){log('ask','It copied '+K.quoted(t,200));return yes()});
  if(w.speechSynthesis)put(w.speechSynthesis,'speak',function(){log('ask','It spoke')});
  if(HTMLAnchorElement.prototype.click){var press0=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.hasAttribute('download')){log('ask','It saved a file: '+K.quoted(this.download||'download'));return}return press0.call(this)}}
}
['CanvasRenderingContext2D','WebGLRenderingContext','WebGL2RenderingContext'].forEach(function(n){
  var c=w[n]&&w[n].prototype;
  if(c)['fillRect','clearRect','stroke','fill','drawImage','fillText','putImageData','drawArrays','drawElements'].forEach(function(f){var r=c[f];if(typeof r==='function')c[f]=function(){drawn++;return r.apply(this,arguments)}});
});

// ── The page as text ──
function mark(e){var m=marks.get(e);if(!m){marks.set(e,m='e'+(++last));byMark[m]=new WeakRef(e)}return m}
function pointed(e){
  if(e===D.body||e===D.documentElement)return false;
  var h=K.heard.get(e);
  if((h&&h.click)||e.onclick)return !e.querySelector('button,a[href],input,select,textarea');
  return getComputedStyle(e).cursor==='pointer'&&e.parentElement&&getComputedStyle(e.parentElement).cursor!=='pointer'&&!e.querySelector('button,a[href],input,select,textarea')&&!e.closest('label');
}
function worth(e){
  var t=e.tagName,k=(e.type||'').toLowerCase(),o='';
  if(t==='SELECT'){
    var s=e.options[e.selectedIndex],all=Array.prototype.map.call(e.options,function(x){return K.cut(x.text,30)});
    o=' = '+K.quoted(s?s.text:'')+' (choices: '+all.slice(0,12).join(', ')+(all.length>12?', and '+(all.length-12)+' more':'')+')';
  }else if(k==='checkbox'||k==='radio')o=e.checked?' (ticked)':' (not ticked)';
  else if(k==='password'||/^(cc-|one-time-code)/.test(e.autocomplete||''))o=e.value?' (filled in)':' (empty)';
  else if(t==='TEXTAREA'||(t==='INPUT'&&!/^(button|submit|reset|image|file)$/.test(k)))o=e.value?' = '+K.quoted(e.value,120):' (empty)';
  else if(t==='VIDEO'||t==='AUDIO')o=e.paused?' (not playing)':' (playing)';
  else if(t==='CANVAS')o=' '+Math.round(e.getBoundingClientRect().width)+' x '+Math.round(e.getBoundingClientRect().height);
  ['checked','pressed','selected','expanded'].forEach(function(a){var v=e.getAttribute('aria-'+a);if(v==='true')o+=' ('+a+')';else if(v==='false'&&a==='expanded')o+=' (closed)'});
  if(e.getAttribute('aria-current')&&e.getAttribute('aria-current')!=='false')o+=' (current)';
  if(t==='A')o+=' to '+K.cut(e.getAttribute('href')||'nowhere',80);
  if(K.off(e))o+=' (switched off)';
  return o;
}
var SKIP=/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|META|LINK|TITLE|OPTION)$/;
function outline(){
  var out=[],run='';
  function flush(){var t=K.flat(run);run='';if(t)out.push(K.cut(t,300))}
  function line(s){flush();out.push(s)}
  function kids(n){for(var c=(n.shadowRoot||n).firstChild;c;c=c.nextSibling)walk(c);if(n.shadowRoot&&n.childNodes.length&&n.shadowRoot.querySelector('slot'))for(c=n.firstChild;c;c=c.nextSibling)walk(c)}
  function walk(n){
    if(out.length>1100)return;
    if(n.nodeType===3){run+=n.data;return}
    if(n.nodeType!==1||SKIP.test(n.tagName)||n.hasAttribute('data-atlas'))return;
    var c=getComputedStyle(n);
    if(c.display==='none')return;
    var r=K.role(n),t=n.tagName;
    if(r||(c.visibility==='visible'&&pointed(n))){
      if(c.visibility!=='visible'||!K.shown(n)){if(t==='INPUT')return;return kids(n)}
      var nm=K.named(n);
      line('['+mark(n)+'] '+(r||'thing to press')+(nm?' '+K.quoted(nm):' without a name')+worth(n));
      if(!r||/^(gridcell|treeitem)$/.test(r)||!/^(BUTTON|A|INPUT|SELECT|TEXTAREA|CANVAS|SUMMARY)$/.test(t)){
        Array.prototype.forEach.call(n.querySelectorAll('button,a[href],input,select,textarea'),function(x){walk(x)});
      }
      return;
    }
    if(t==='svg'||t==='SVG'){var st=n.querySelector('title');if(st||n.getAttribute('aria-label'))line('picture '+K.quoted(n.getAttribute('aria-label')||st.textContent));
      else{var sx=Array.prototype.map.call(n.querySelectorAll('text'),function(x){return K.flat(x.textContent)}).filter(Boolean);if(sx.length)line('drawing with the words '+K.quoted(sx.join(', '),200))}return}
    if(t==='IMG'){if(c.visibility==='visible')line('picture '+(n.alt?K.quoted(n.alt):'without a description')+(n.complete&&!n.naturalWidth?' (did not load)':''));return}
    if(t==='LABEL'&&n.control){
      // Its words are the name of the field, which says them.
      if(!K.shown(n.control)&&K.shown(n))line('['+mark(n)+'] '+(K.role(n.control)||'field')+' '+K.quoted(K.named(n))+worth(n.control));
      Array.prototype.forEach.call(n.querySelectorAll('input,select,textarea,button,a[href]'),walk);
      return;
    }
    if(t==='BR'){run+=' ';return}
    if(t==='IFRAME'){line('another page inside this one');return}
    if(t==='TR'){flush();var cells=Array.prototype.filter.call(n.children,function(x){return /^T[DH]$/.test(x.tagName)});
      if(!n.querySelector('button,a[href],input,select,textarea,[role=button]')){line('row: '+cells.map(function(x){return K.cut(K.words(x),80)}).join(' | '));return}
      line('row:');kids(n);flush();return}
    var block=!/^(inline|contents)/.test(c.display)||c.position==='absolute'||c.position==='fixed';
    var h=/^H([1-6])$/.exec(t),d=n.getAttribute('role');
    if(block)flush();
    if(h){run='';line('heading '+h[1]+': '+K.cut(K.words(n),160));Array.prototype.forEach.call(n.querySelectorAll('a[href],button'),walk);return}
    if(t==='DIALOG'||d==='dialog'||d==='alertdialog')line('window '+K.quoted(K.named(n),60)+':');
    if(d==='alert'||d==='status'){var said=K.words(n);if(said)line('notice: '+K.cut(said,200));if(!n.querySelector('button,a[href],input'))return}
    if(t==='LI')run+='- ';
    kids(n);
    if(block)flush();
  }
  if(D.body)kids(D.body);
  flush();
  return out.filter(function(l){return l!=='-'});
}
function faults(){
  var out=K.sayFaint(K.faint()).slice(0,4),de=D.documentElement;
  if(de.scrollWidth>w.innerWidth+4&&getComputedStyle(D.body||de).overflowX!=='hidden'&&getComputedStyle(de).overflowX!=='hidden')out.push('The page is '+de.scrollWidth+' px wide on a screen of '+w.innerWidth+' px, so it has to be scrolled sideways.');
  Array.prototype.forEach.call(D.querySelectorAll('button,[role=button],input[type=button]'),function(e){
    if(out.length>7||K.own(e)||!K.shown(e)||K.off(e)||K.answers(e)!==false)return;
    out.push('Nothing in the code answers when the button '+K.quoted(K.named(e))+' ['+mark(e)+'] is pressed.');
  });
  return out;
}
function look(){
  var de=D.documentElement;
  return {title:D.title,lines:outline(),faults:faults(),width:w.innerWidth,height:w.innerHeight,full:Math.max(de.scrollHeight,(D.body||de).scrollHeight),at:Math.round(w.scrollY)};
}

// ── Using it ──
var USABLE='a[href],button,input:not([type=hidden]),select,textarea,summary,canvas,[role],[onclick],[contenteditable],[tabindex]';
function find(target,action){
  var t=K.flat(target),m=/^\[?(e\d+)\]?$/i.exec(t);
  if(m){
    var e=byMark[m[1].toLowerCase()];e=e&&e.deref();
    return e&&e.isConnected?{e:e}:{no:'There is nothing marked ['+m[1]+'] on the page any more. Look again for the marks as they are now.'};
  }
  t=t.replace(/^(the )?(button|link|field|text field|input|checkbox|tab)\s+/i,'').replace(/^["'“”]|["'“”]$/g,'');
  var low=t.toLowerCase(),all=[];
  (function each(root){Array.prototype.forEach.call(root.querySelectorAll('*'),function(e){if(e.shadowRoot)each(e.shadowRoot);if(!K.own(e)&&(e.matches(USABLE)||pointed(e))&&K.shown(e)&&(K.role(e)||pointed(e)))all.push(e);else if(e.tagName==='LABEL'&&e.control&&!K.shown(e.control)&&K.shown(e))all.push(e)})})(D);
  if(/^(type|select)$/.test(action)){var f=all.filter(function(e){return e.matches('input,select,textarea,[contenteditable],[role=textbox],[role=combobox]')});if(f.length)all=f}
  function by(ok){return all.filter(function(e){return ok(K.named(e).toLowerCase(),e)})}
  var hit=by(function(n){return n===low});
  if(!hit.length)hit=by(function(n,e){return (e.getAttribute('placeholder')||'').toLowerCase()===low||e.id.toLowerCase()===low||(e.getAttribute('name')||'').toLowerCase()===low});
  if(!hit.length)try{hit=Array.prototype.filter.call(D.querySelectorAll(t),function(e){return K.shown(e)&&!K.own(e)})}catch(x){}
  if(!hit.length)hit=by(function(n){return n.indexOf(low)>=0});
  if(!hit.length)hit=Array.prototype.filter.call(D.querySelectorAll('body *'),function(e){return !e.children.length&&!K.own(e)&&K.shown(e)&&K.flat(e.textContent).toLowerCase()===low});
  if(hit.length===1)return {e:hit[0]};
  if(hit.length>1)return {no:'There are '+hit.length+' things called '+K.quoted(t)+'. Say which one by its mark: '+hit.slice(0,8).map(function(e){return '['+mark(e)+'] '+say(e)}).join(', ')+'.'};
  return {no:'There is nothing called '+K.quoted(t)+' on the page. It has: '+(all.slice(0,14).map(function(e){return '['+mark(e)+'] '+say(e)}).join(', ')||'nothing that can be used')+'.'};
}
function say(e){return (K.role(e)||(e.tagName==='LABEL'&&e.control&&K.role(e.control))||(pointed(e)?'the thing':'<'+e.tagName.toLowerCase()+'>'))+' '+K.quoted(K.named(e)||e.id||'',50)}
function fire(e,type,Kind,more){return e.dispatchEvent(new (Kind||Event)(type,Object.assign({bubbles:true,cancelable:true,composed:true},more)))}
function spot(e){var r=Array.prototype.reduce.call(e.getClientRects(),function(a,b){return !a||b.width*b.height>a.width*a.height?b:a},null)||e.getBoundingClientRect();return {view:w,clientX:r.left+r.width/2,clientY:r.top+r.height/2,button:0,buttons:1,detail:1,pointerId:1,pointerType:'mouse',isPrimary:true}}
/** What a person would hit there instead, if anything. */
function covered(e){
  var a=spot(e);
  if(a.clientX<0||a.clientY<0||a.clientX>=w.innerWidth||a.clientY>=w.innerHeight||!D.elementFromPoint)return null;
  var root=e.getRootNode&&e.getRootNode(),t=(root&&root.elementFromPoint?root:D).elementFromPoint(a.clientX,a.clientY);
  if(!t||t===e||e.contains(t)||t.contains(e)||K.own(t))return null;
  if(e.labels&&Array.prototype.some.call(e.labels,function(l){return l.contains(t)}))return null;
  var P=w.PointerEvent||w.MouseEvent;
  return P?t:null;
}
function press(e){
  if(REAL){var at=spot(e);return hand({press:[at.clientX,at.clientY]})}
  var a=spot(e),P=w.PointerEvent||w.MouseEvent;
  fire(e,'pointerover',P,a);fire(e,'mouseover',MouseEvent,a);fire(e,'pointermove',P,a);fire(e,'mousemove',MouseEvent,a);
  fire(e,'pointerdown',P,a);if(fire(e,'mousedown',MouseEvent,a)&&e.matches('input,textarea,select,button,[tabindex],[contenteditable]'))fire(e,'focusin',w.FocusEvent);
  a.buttons=0;fire(e,'pointerup',P,a);fire(e,'mouseup',MouseEvent,a);
  if(e.tagName==='svg'||!e.click||e instanceof w.SVGElement)fire(e,'click',MouseEvent,a);else fire(e,'click',MouseEvent,a);
}
function set(e,v){
  if(e.isContentEditable){e.textContent=v;fire(e,'input',w.InputEvent,{data:v,inputType:'insertText'});return}
  var Kind=e.tagName==='TEXTAREA'?HTMLTextAreaElement:e.tagName==='SELECT'?HTMLSelectElement:HTMLInputElement;
  Object.getOwnPropertyDescriptor(Kind.prototype,'value').set.call(e,v);
  fire(e,'input',w.InputEvent,{data:v,inputType:'insertText'});fire(e,'change');
}
var CODES={' ':['Space',32],Enter:['Enter',13],Escape:['Escape',27],Tab:['Tab',9],Backspace:['Backspace',8],Delete:['Delete',46],ArrowLeft:['ArrowLeft',37],ArrowUp:['ArrowUp',38],ArrowRight:['ArrowRight',39],ArrowDown:['ArrowDown',40],Home:['Home',36],End:['End',35],PageUp:['PageUp',33],PageDown:['PageDown',34]};
var ALSO={space:' ',esc:'Escape',return:'Enter',left:'ArrowLeft',right:'ArrowRight',up:'ArrowUp',down:'ArrowDown',del:'Delete'};
function strike(e,combo){
  var parts=combo.length>1?combo.split('+'):[combo],k=parts.pop()||'+',o={};
  parts.forEach(function(p){p=p.trim().toLowerCase();if(/^(ctrl|control)$/.test(p))o.ctrlKey=true;else if(p==='shift')o.shiftKey=true;else if(p==='alt')o.altKey=true;else if(/^(meta|cmd|command)$/.test(p))o.metaKey=true});
  if(k.length>1){k=ALSO[k.toLowerCase()]||k;for(var c in CODES)if(c.toLowerCase()===k.toLowerCase())k=c}
  var code=CODES[k]||(/^[a-z]$/i.test(k)?['Key'+k.toUpperCase(),k.toUpperCase().charCodeAt(0)]:/^\d$/.test(k)?['Digit'+k,48+ +k]:[k,0]);
  Object.assign(o,{key:k,code:code[0],keyCode:code[1],which:code[1]});
  if(REAL){if(e.focus&&e!==D.activeElement&&e!==D.body)e.focus();return hand({key:o})}
  var went=fire(e,'keydown',KeyboardEvent,o);
  if(went&&k.length===1)fire(e,'keypress',KeyboardEvent,o);
  if(went&&k==='Enter'){
    if(e.tagName==='INPUT'&&e.form){var s=e.form.querySelector('button:not([type]),[type=submit]');if(s){if(!K.off(s))fire(s,'click',MouseEvent)}else if(e.form.requestSubmit)e.form.requestSubmit()}
    else if(e.matches&&e.matches('button,a[href]'))press(e);
  }
  if(went&&k===' '&&e.matches&&e.matches('button,[type=checkbox]'))press(e);
  if(went&&e.matches&&e.matches('input[type=range],input[type=number]')){
    var was=e.value,far=e.type==='range',by=/^Arrow(Up|Right)$/.test(k)?1:/^Arrow(Down|Left)$/.test(k)?-1:/^Page/.test(k)?(k==='PageUp'?10:-10):0;
    if(by&&(far||/^Arrow(Up|Down)$/.test(k))){try{if(by>0)e.stepUp(by);else e.stepDown(-by)}catch(x){}}
    else if(far&&/^(Home|End)$/.test(k))e.value=k==='Home'?e.min||'0':e.max||'100';
    if(e.value!==was){var now=e.value;e.value=was;set(e,now)}
  }
  if(went&&k==='Escape'){var d=D.querySelector('dialog[open]');if(d&&d.close)d.close()}
  fire(e,'keyup',KeyboardEvent,o);
}
/** Writing as the keys do it. What is there is replaced. */
async function write(e,v,enter){
  await press(e);
  if(D.activeElement!==e&&e.focus)e.focus();
  if(e.select)e.select();else{var r=D.createRange();r.selectNodeContents(e);var s=getSelection();s.removeAllRanges();s.addRange(r)}
  if(v)await hand({write:v});else await strike(e,'Backspace');
  if(enter)await strike(e,'Enter');
}
var WEIGHS=/\b(send|submit|post|publish|share|tweet|reply|comment|buy|pay|purchase|order|check ?out|subscribe|donate|transfer|withdraw|bid|book|reserve|delete|remove|erase|discard|deactivate|close (my |your )?account|cancel|unsubscribe|unfollow|block|report|confirm|approve|accept|agree|authori[sz]e|allow|grant|invite|merge|deploy|release|install|sign out|log ?out)\b/i;
function sends(b){return !!(b&&b.form&&/^(submit|image)$/.test(b.type||'')&&/^post$/i.test(b.form.method||''))}
/** On a site that is not the person's own: what cannot be taken back is theirs to allow. In words, or nothing. */
function weighs(kind,e,t){
  if(!THEIRS)return '';
  var enter=(kind==='press'&&/^(enter|return)$/i.test(t))||(kind==='type'&&/\n$/.test(t));
  if(enter){
    var on=e||D.activeElement;
    if(on&&(on.tagName==='TEXTAREA'||on.isContentEditable))return 'Press Enter in '+say(on);
    var b=on&&on.form&&on.form.querySelector('button:not([type]),[type=submit]');
    if(b&&(sends(b)||WEIGHS.test(K.named(b))))return 'Press '+say(b);
    if(on&&on.matches&&on.matches('button,a[href],[role=button]'))e=on;else return '';
  }else if(!/^(click|select)$/.test(kind)||!e)return '';
  if(e.tagName==='SELECT')return '';
  return sends(e)||WEIGHS.test(K.named(e))?'Press '+say(e):'';
}
function wait(ms){
  return new Promise(function(done){
    if(!D.hidden)return setTimeout(done,ms);
    // Timers are slowed down where nobody is looking. Messages are not.
    var end=now()+ms,c=new MessageChannel();c.port1.onmessage=function(){now()<end?c.port2.postMessage(0):done()};c.port2.postMessage(0);
  });
}
/** Lines that went and lines that came, in order. */
function differ(a,b){
  var had={},has={},out=[];
  a.forEach(function(l){had[l]=(had[l]||0)+1});b.forEach(function(l){has[l]=(has[l]||0)+1});
  a.forEach(function(l){if(has[l]>0)has[l]--;else out.push('- '+l)});
  b.forEach(function(l){if(had[l]>0)had[l]--;else out.push('+ '+l)});
  return out;
}
function mine(list){return !!list&&list.length>0&&Array.prototype.every.call(list,function(x){return x.nodeType===1&&x.hasAttribute('data-atlas')})}
async function during(what){
  var before=outline(),at=logs.length,ink=drawn,y=w.scrollY,url=location.href,moved=0,looks=[],touch=now();
  var mo=new MutationObserver(function(list){list.forEach(function(m){
    var e=m.target.nodeType===1?m.target:m.target.parentElement;
    if(!e||K.own(e)||mine(m.addedNodes)||mine(m.removedNodes))return;
    moved++;touch=now();
    if(m.type==='attributes'&&looks.length<3){var s='<'+e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+'> now has '+m.attributeName+'='+K.quoted(e.getAttribute(m.attributeName)||'',60);if(looks.indexOf(s)<0)looks.push(s)}
  })});
  mo.observe(D,{subtree:true,childList:true,characterData:true,attributes:true});
  var r=what();
  if(r&&r.then)await r;
  var end=now()+1500;
  await wait(90);
  while(now()<end&&(open>0||now()-touch<120)){if(open>0&&end<now()+400&&end<touch+5000)end=now()+400;await wait(40)}
  mo.disconnect();
  var changed=differ(before,outline()),also=[],fresh=logs.slice(at);
  if(!changed.length&&looks.length)also.push('No words changed, but '+looks.join('; '));
  if(!changed.length&&!looks.length&&moved)also.push('Something was redrawn, with the same words as before');
  if(drawn>ink)also.push('The drawing is being painted');
  if(Math.abs(w.scrollY-y)>2)also.push('The page scrolled from '+Math.round(y)+' to '+Math.round(w.scrollY)+' px');
  if(location.href!==url)also.push('The address now ends in '+K.quoted(location.pathname==='srcdoc'?location.hash:location.pathname+location.search+location.hash));
  fresh.forEach(function(l){if(l.kind==='ask')also.push(l.text);else if(l.kind==='net')also.push('It asked the network: '+l.text)});
  return {changed:changed.slice(0,40).concat(changed.length>40?['… and '+(changed.length-40)+' more lines']:[]),also:also.slice(0,8),errors:fresh.filter(function(l){return l.kind==='error'}).length};
}
/** For whoever is watching: where Atlas pressed. */
function show(e){
  if(!ALONE&&!REAL)return;
  var r=e.getBoundingClientRect(),d=D.createElement('div');
  d.setAttribute('data-atlas','');
  d.style.cssText='all:initial;position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #f26a21;border-radius:8px;left:'+(r.left-4)+'px;top:'+(r.top-4)+'px;width:'+(r.width+4)+'px;height:'+(r.height+4)+'px';
  D.documentElement.appendChild(d);setTimeout(function(){d.remove()},700);
}
async function act(a){
  var kind=a.action,said='',e=null,t=a.text===undefined||a.text===null?'':String(a.text);
  if(kind==='wait'){var ms=Math.min(Math.max(parseInt(t,10)||1000,50),8000),q=await during(function(){return wait(ms)});return {ok:true,said:'Waited '+ms+' ms.',changed:q.changed,also:q.also}}
  if(a.target){
    var f=find(a.target,kind);
    if(!f.e)return {ok:false,said:f.no,changed:[],also:[]};
    e=f.e;
    if(e.tagName==='LABEL'&&e.control&&/^(type|select)$/.test(kind))e=e.control;
  }
  if(!e&&!/^(press|scroll)$/.test(kind))return {ok:false,said:'Say what to use: its mark from the last look, such as e3, or what it is called.',changed:[],also:[]};
  if(e&&kind!=='scroll'){
    if(K.off(e))return {ok:false,said:say(e)+' is switched off, so a person could not use it now.',changed:[],also:[]};
    if(e.scrollIntoView)e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    var c=/^(click|type|select)$/.test(kind)&&!/^(file|color|date)$/.test(e.type||'')?covered(e):null;
    if(c&&!(e.type==='checkbox'||e.type==='radio'))return {ok:false,said:'A person could not press '+say(e)+': '+say(c)+' lies over it'+(c.className&&typeof c.className==='string'?' (class '+K.quoted(c.className,60)+')':'')+'.',changed:[],also:[]};
    if(THEIRS&&kind==='type'&&(e.type==='password'||/^(cc-|one-time-code|current-password|new-password)/.test(e.autocomplete||'')))return {ok:false,said:say(e)+' is for a password, a code or a card. Only the person types those, in the Chrome window. Ask them to, and go on when they say it is done.',changed:[],also:[]};
    show(e);
  }
  var heavy=a.sure?'':weighs(kind,e,t);
  if(heavy)return {ok:false,said:'Only the person can allow this here.',changed:[],also:[],asks:heavy};
  var does;
  if(kind==='click'){said='Pressed '+say(e)+'.';does=function(){return press(e)}}
  else if(kind==='type'){
    if(!e.matches('input,textarea,[contenteditable],[contenteditable] *'))return {ok:false,said:say(e)+' is not a field that can be written in.',changed:[],also:[]};
    var enter=/\n$/.test(t)&&e.tagName==='INPUT',v=enter?t.replace(/\n+$/,''):t;
    said='Wrote '+K.quoted(v,120)+' into '+say(e)+(enter?' and pressed Enter':'')+'.';
    does=REAL&&!/^(date|time|datetime-local|month|week|color|range)$/.test(e.type||'')?function(){return write(e,v,enter)}:function(){if(!REAL)press(e);if(v)fire(e,'keydown',KeyboardEvent,{key:v.slice(-1)});set(e,v);if(v)fire(e,'keyup',KeyboardEvent,{key:v.slice(-1)});if(enter)strike(e,'Enter');else fire(e,'focusout',w.FocusEvent)};
  }else if(kind==='select'){
    if(e.tagName!=='SELECT'){said='Pressed '+say(e)+'.';does=function(){return press(e)}}
    else{
      var o=Array.prototype.find.call(e.options,function(x){return x.value===t||K.flat(x.text).toLowerCase()===K.flat(t).toLowerCase()})||Array.prototype.find.call(e.options,function(x){return K.flat(x.text).toLowerCase().indexOf(K.flat(t).toLowerCase())>=0});
      if(!o)return {ok:false,said:say(e)+' has no choice '+K.quoted(t)+'. It has: '+Array.prototype.map.call(e.options,function(x){return x.text}).join(', ')+'.',changed:[],also:[]};
      said='Chose '+K.quoted(o.text)+' in '+say(e)+'.';does=function(){set(e,o.value)};
    }
  }else if(kind==='press'){
    if(!t)return {ok:false,said:'Say in text which key, such as Enter or ArrowLeft.',changed:[],also:[]};
    said='Pressed the key '+t+(e?' in '+say(e):'')+'.';does=function(){return strike(e||(D.activeElement&&D.activeElement!==D.documentElement?D.activeElement:D.body)||D,t)};
  }else if(kind==='hover'){
    said='Moved the pointer over '+say(e)+'.';does=function(){var p=spot(e),X=w.PointerEvent||MouseEvent;if(REAL)return hand({move:[p.clientX,p.clientY]});p.buttons=0;fire(e,'pointerover',X,p);fire(e,'pointerenter',X,p);fire(e,'mouseover',MouseEvent,p);fire(e,'mouseenter',MouseEvent,p);fire(e,'mousemove',MouseEvent,p)};
  }else if(kind==='scroll'){
    said=e?'Scrolled to '+say(e)+'.':'Scrolled '+(/up|top/i.test(t)?'up':'down')+'.';
    does=function(){if(e)e.scrollIntoView({block:'center',behavior:'instant'});else w.scrollTo({top:/top/i.test(t)?0:/bottom|end/i.test(t)?1e9:w.scrollY+(/up/i.test(t)?-1:1)*w.innerHeight*.8,behavior:'instant'})};
  }else if(kind==='drag'){
    if(e.type==='range')return {ok:false,said:'To move '+say(e)+', use type with the value as text. It goes from '+(e.min||'0')+' to '+(e.max||'100')+'.',changed:[],also:[]};
    var to=find(t,'click');
    if(!to.e)return {ok:false,said:to.no,changed:[],also:[]};
    said='Dragged '+say(e)+' to '+say(to.e)+'.';
    does=async function(){
      var a1=spot(e),b1=spot(to.e),X=w.PointerEvent||MouseEvent,data=w.DataTransfer?new DataTransfer():null;if(REAL&&!e.draggable)return hand({drag:[[a1.clientX,a1.clientY],[b1.clientX,b1.clientY]]});
      var g=Object.assign({},a1,{dataTransfer:data}),h=Object.assign({},b1,{dataTransfer:data});
      fire(e,'pointerdown',X,a1);fire(e,'mousedown',MouseEvent,a1);
      if(e.draggable&&w.DragEvent){fire(e,'dragstart',DragEvent,g);await wait(20);fire(to.e,'dragenter',DragEvent,h);fire(to.e,'dragover',DragEvent,h);await wait(20);fire(to.e,'drop',DragEvent,h);fire(e,'dragend',DragEvent,h)}
      else for(var i=1;i<=6;i++){var p=Object.assign({},a1,{clientX:a1.clientX+(b1.clientX-a1.clientX)*i/6,clientY:a1.clientY+(b1.clientY-a1.clientY)*i/6}),u=(D.elementFromPoint&&D.elementFromPoint(p.clientX,p.clientY))||to.e;fire(u,'pointermove',X,p);fire(u,'mousemove',MouseEvent,p);await wait(16)}
      fire(to.e,'pointerup',X,b1);fire(to.e,'mouseup',MouseEvent,b1);
    };
  }else return {ok:false,said:'There is no action '+K.quoted(kind)+'. Use click, type, select, press, hover, scroll, drag or wait.',changed:[],also:[]};
  var dead=kind==='click'&&K.answers(e)===false,res=await during(does);
  if(!res.changed.length&&!res.also.length)res.also.push(res.errors?'Nothing on the page changed, because of the error below':'NOTHING HAPPENED: nothing on the page changed and nothing was logged'+(dead?'. No code answers when this is pressed':''));
  return {ok:true,said:said,changed:res.changed,also:res.also};
}
async function run(code){
  var got;
  try{got=(0,eval)(code)}catch(e){
    if(!(e instanceof SyntaxError))throw e;
    // With an await or a return in it, it is the inside of a function.
    got=new (Object.getPrototypeOf(async function(){}).constructor)(code)();
  }
  if(got&&typeof got.then==='function')got=await Promise.race([got,wait(8000).then(function(){throw new Error('It was not done after 8 seconds')})]);
  if(got&&got.nodeType===1)return K.cut(got.outerHTML,2000);
  if(w.NodeList&&(got instanceof NodeList||got instanceof HTMLCollection))return got.length+' elements: '+Array.prototype.slice.call(got,0,10).map(function(e){return K.cut(e.outerHTML,160)}).join('\n');
  return K.cut(text(got),4000);
}

// ── Pointing at something ──
var box=null,tag=null,over=null;
function path(e){
  var out=[];
  for(var n=e;n&&n.nodeType===1&&n!==D.body&&out.length<5;n=n.parentElement){
    if(n.id){out.unshift('#'+CSS.escape(n.id));break}
    var s=n.tagName.toLowerCase(),c=typeof n.className==='string'?n.className.trim().split(/\s+/).filter(function(x){return /^[a-z][\w-]*$/i.test(x)})[0]:'';
    if(c)s+='.'+c;
    var p=n.parentElement,like=p?Array.prototype.filter.call(p.children,function(x){return x.tagName===n.tagName}):[];
    if(like.length>1)s+=':nth-of-type('+(like.indexOf(n)+1)+')';
    out.unshift(s);
  }
  return out.join(' > ');
}
function frameIt(e){
  over=e;
  if(!box){
    box=D.createElement('div');box.setAttribute('data-atlas','');box.style.cssText='all:initial;position:fixed;pointer-events:none;z-index:2147483647;outline:2px solid #f26a21;background:rgba(242,106,33,.12);border-radius:3px';
    tag=D.createElement('div');tag.setAttribute('data-atlas','');tag.style.cssText='all:initial;position:fixed;pointer-events:none;z-index:2147483647;font:500 12px/20px system-ui,sans-serif;color:#fff;background:#1c1917;border-radius:4px;padding:0 6px;white-space:nowrap';
    D.documentElement.append(box,tag);
  }
  var r=e.getBoundingClientRect();
  Object.assign(box.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});
  tag.textContent=what(e);
  Object.assign(tag.style,{left:Math.max(4,Math.min(r.left,w.innerWidth-160))+'px',top:(r.top>26?r.top-24:Math.min(r.bottom+4,w.innerHeight-24))+'px'});
}
var CALLED={P:'text',SPAN:'text',STRONG:'text',EM:'text',SMALL:'text',B:'text',I:'text',LABEL:'text',IMG:'picture',PICTURE:'picture',svg:'picture',UL:'list',OL:'list',LI:'list item',TABLE:'table',TR:'row',TD:'cell',TH:'cell',NAV:'menu',FORM:'form',HEADER:'top of the page',FOOTER:'bottom of the page',BODY:'page',HTML:'page'};
function what(e){var n=K.named(e),r=K.role(e)||(/^H[1-6]$/.test(e.tagName)?'heading':CALLED[e.tagName]||'part');return r+(n?' '+K.quoted(n,40):'')}
/** A line of a drawing is not what is meant, but the drawing, or the button it stands on. */
function whole(e){
  var s=null;for(var n=e;n&&n.closest;n=n.parentElement){n=n.closest('svg');if(!n)break;s=n}
  return s?s.closest('button,a[href]')||s:e;
}
function hovers(ev){var e=ev.target;if(e&&e.nodeType===1&&!K.own(e))frameIt(whole(e))}
function stop(ev){ev.preventDefault();ev.stopImmediatePropagation()}
function takes(ev){
  stop(ev);
  if(ev.type!=='click')return;
  var e=over||whole(ev.target),c=getComputedStyle(e),r=e.getBoundingClientRect();
  post({kind:'picked',thing:{name:what(e),selector:path(e),html:K.cut(e.outerHTML,1500),text:K.cut(K.words(e),300),width:r.width,height:r.height,
    style:['color','background-color','font-size','font-weight','padding','margin','border-radius','display'].map(function(k){return k+': '+c.getPropertyValue(k)}).join('; ')}});
  pick(false);
}
function leaves(ev){if(ev.key==='Escape'){stop(ev);pick(false);post({kind:'unpicked'})}}
var CATCH=['pointerdown','pointerup','mousedown','mouseup','click','touchstart','touchend'];
function pick(on){
  var f=on?K.add:EventTarget.prototype.removeEventListener;
  f.call(w,'mousemove',hovers,true);f.call(w,'keydown',leaves,true);
  CATCH.forEach(function(t){f.call(w,t,takes,{capture:true,passive:false})});
  D.documentElement.style.cursor=on?'crosshair':'';
  if(!on){if(box){box.remove();tag.remove()}box=tag=over=null}
}

var DOES={look:look,faults:faults,act:function(a){return act(a||{})},eval:function(a){return run(String(a&&a.code||''))},pick:function(a){pick(!!(a&&a.on));return true}};
function does1(d){
  Promise.resolve().then(function(){return DOES[d.op](d.args)}).then(function(v){post({kind:'answer',id:d.id,ok:true,value:v})},function(x){post({kind:'answer',id:d.id,ok:false,value:text(x)})});
}
if(REAL)Object.defineProperty(w,'__atlasAsk',{value:function(d){if(d.op==='handed'){var h=hands[d.args.id];delete hands[d.args.id];if(h)h()}else if(DOES[d.op])does1(d)}});
else K.add.call(w,'message',function(e){
  var d=e.data;
  if(e.source!==parent||(HOST&&e.origin!==HOST)||!d||d.protocol!==P||!DOES[d.op])return;
  e.stopImmediatePropagation();
  does1(d);
});
post({kind:'ready'});
if(/^https?:$/.test(location.protocol)){
  var here='',tellAt=function(){var p=location.pathname+location.search+location.hash;if(p+D.title!==here){here=p+D.title;post({kind:'at',path:p,title:D.title})}};
  ['pushState','replaceState'].forEach(function(k){var r=history[k];history[k]=function(){var v=r.apply(this,arguments);setTimeout(tellAt,60);return v}});
  K.add.call(w,'popstate',function(){setTimeout(tellAt,60)});K.add.call(w,'hashchange',tellAt);K.add.call(w,'load',function(){tellAt();setTimeout(tellAt,400)});
}
if(D.readyState==='complete')post({kind:'loaded'});else K.add.call(w,'load',function(){post({kind:'loaded'})});
})(window);`;
