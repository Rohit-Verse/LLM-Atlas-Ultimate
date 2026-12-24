/**
 * Trying a page out the way a person would.
 *
 * A page that loads without a fault can still break at the first touch: a
 * converter that only fails once a number is typed looks fine to anybody who
 * just opens it. So in the frame nobody sees, the fields are filled, the lists
 * changed, the buttons pressed and a few keys struck, and whatever breaks is
 * reported together with what was done just before.
 *
 * Two more things are plain without taste: text nobody can see on what is
 * behind it, and a button no code listens to. What else a page looks like, and
 * whether it does the right thing, is not judged here.
 *
 * Needs `watchScript` (`lib/browser/bridge/script.ts`) in front of it, which
 * knows both.
 */

import { ERROR_PROTOCOL } from "./artifact-bridge";

/** The page has been used, and nothing more is coming. */
export const TRIED_PROTOCOL = "atlas-artifact-tried";

/** The longest a page is used, in milliseconds. */
const USE_MS = 3_000;
/** Things done to a page at most, and to things of the same kind. */
const MOST_STEPS = 60;
const MOST_ALIKE = 24;

/**
 * The script that uses the page. Goes into the head of the hidden frame only,
 * before anything of the page's own.
 *
 * It also stands in for what only a person can allow (dialogs, full screen, the
 * clipboard), so that a page is not blamed for being used by a program, and
 * keeps the page from taking the cursor out of the box somebody is typing in.
 * An offscreen frame draws no animation frames, so they are given by a timer: a
 * game that breaks in its first frame would otherwise count as whole.
 */
export function tryOutScript(): string {
  return `<script>(function(){
  var w=window,K=w.__atlasPage,step='',end=0,steps=0,used=new WeakSet(),alike={},frames=0,said={};
  function tell(kind,message){if(!said[message]){said[message]=1;try{parent.postMessage({protocol:${JSON.stringify(ERROR_PROTOCOL)},kind:kind,message:message},'*')}catch(e){}}}
  function readable(){if(K)try{K.sayFaint(K.faint().filter(function(f){return f.ratio<2})).slice(0,3).forEach(function(m){tell('look',m)})}catch(e){}}
  function silent(e){if(K&&/^(BUTTON|INPUT)$|button/.test(e.tagName+(e.getAttribute('role')||''))&&K.answers(e)===false)tell('dead','Nothing in the code answers when the button '+K.quoted(K.named(e))+' is pressed. Make it do what it says, or take it out.')}
  w.__atlasStep=function(){return step};
  function put(o,k,v){try{Object.defineProperty(o,k,{value:v,configurable:true,writable:true})}catch(e){}}
  var no=function(){},yes=function(){return Promise.resolve()};
  put(w,'alert',no);put(w,'print',no);put(w,'open',function(){return null});
  put(w,'confirm',function(){return true});put(w,'prompt',function(q,d){return d||'Test'});
  var E=Element.prototype;
  put(E,'requestFullscreen',yes);put(E,'requestPointerLock',yes);put(E,'setPointerCapture',no);put(E,'releasePointerCapture',no);
  put(HTMLElement.prototype,'focus',no);
  if(navigator.clipboard){put(navigator.clipboard,'writeText',yes);put(navigator.clipboard,'write',yes)}
  if(w.speechSynthesis)put(w.speechSynthesis,'speak',no);
  put(w,'requestAnimationFrame',function(f){return ++frames>400?0:setTimeout(function(){f(performance.now())},16)});
  put(w,'cancelAnimationFrame',function(id){clearTimeout(id)});

  function done(){step='';readable();try{parent.postMessage({protocol:${JSON.stringify(TRIED_PROTOCOL)}},'*')}catch(e){}}
  function shown(e){
    if(e.disabled||e.closest('[inert],fieldset:disabled'))return false;
    var r=e.getBoundingClientRect();
    return r.width>0&&r.height>0&&getComputedStyle(e).visibility==='visible';
  }
  function name(e){
    var l=e.labels&&e.labels[0];
    var n=e.getAttribute('aria-label')||(l&&l.textContent)||e.getAttribute('placeholder')||e.getAttribute('title')||(e.tagName==='SELECT'?'':e.textContent)||e.getAttribute('name')||e.id||e.tagName.toLowerCase();
    return '"'+n.trim().replace(/\\s+/g,' ').replace(/"/g,"'").slice(0,40)+'"';
  }
  function fire(e,type,Kind,more){e.dispatchEvent(new (Kind||Event)(type,Object.assign({bubbles:true,cancelable:true,composed:true},more)))}
  function press(e){
    var r=e.getBoundingClientRect(),at={view:w,clientX:r.left+r.width/2,clientY:r.top+r.height/2,button:0,pointerId:1,isPrimary:true};
    fire(e,'pointerdown',PointerEvent,at);fire(e,'mousedown',MouseEvent,at);
    fire(e,'pointerup',PointerEvent,at);fire(e,'mouseup',MouseEvent,at);
    fire(e,'click',MouseEvent,at);
  }
  function between(e,d){
    var a=parseFloat(e.min),b=parseFloat(e.max);
    if(isNaN(a)&&isNaN(b))return d;
    if(isNaN(a))return Math.min(d,b);
    if(isNaN(b))return Math.max(d,a);
    var s=parseFloat(e.step)||1;
    return a+Math.round((b-a)*0.6/s)*s;
  }
  var SAMPLE={number:12,range:50,email:'test@example.com',url:'https://example.com',tel:'5550100',password:'Test1234',date:'2026-01-15',time:'12:30','datetime-local':'2026-01-15T12:30',month:'2026-01',week:'2026-W03',color:'#336699'};
  /** The way a framework notices too: it watches the property, so the browser's own setter is used. */
  function set(e,v){
    var P=e.tagName==='TEXTAREA'?HTMLTextAreaElement:e.tagName==='SELECT'?HTMLSelectElement:HTMLInputElement;
    Object.getOwnPropertyDescriptor(P.prototype,'value').set.call(e,v);
    fire(e,'input',InputEvent);fire(e,'change');
  }
  function use(e){
    var t=e.tagName,k=(e.getAttribute('type')||'').toLowerCase();
    if(t==='SELECT'){
      var o=e.options[(e.selectedIndex+1)%(e.options.length||1)];
      if(!o)return;
      step='choosing "'+o.text.trim().slice(0,40)+'" in '+name(e);set(e,o.value);
    }else if(t==='INPUT'&&(k==='checkbox'||k==='radio')){step='ticking '+name(e);press(e)}
    else if(t==='TEXTAREA'||(t==='INPUT'&&!/^(button|submit|reset|image)$/.test(k))){
      var v=SAMPLE[k]||(e.inputMode==='numeric'||e.inputMode==='decimal'?12:'Test');
      if(typeof v==='number')v=String(between(e,v));
      step='entering "'+v+'" in '+name(e);
      fire(e,'focusin',FocusEvent);set(e,v);fire(e,'keyup',KeyboardEvent,{key:v.slice(-1)});
    }else if(e.isContentEditable){step='writing in '+name(e);e.textContent='Test';fire(e,'input',InputEvent)}
    else{step=t==='CANVAS'?'clicking in the drawing area':'pressing '+name(e);silent(e);press(e)}
  }
  function fresh(list,also){
    for(var i=0;i<list.length;i++){
      var e=list[i],kind=e.tagName+'.'+(e.getAttribute('class')||'');
      if(used.has(e)||!shown(e)||(also&&!also(e))||alike[kind]>=${MOST_ALIKE})continue;
      used.add(e);alike[kind]=(alike[kind]||0)+1;
      return e;
    }
  }
  function next(){
    return fresh(document.querySelectorAll('input:not([type=file]):not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]):not([readonly]),select,textarea:not([readonly]),[contenteditable=""],[contenteditable=true]'))||
      fresh(document.querySelectorAll('button,input[type=button],input[type=submit],input[type=reset],[role=button],[role=tab],[role=switch],[onclick],summary,a[href^="#"],canvas'))||
      fresh(document.querySelectorAll('body *'),function(e){return !e.closest('a,button,label')&&getComputedStyle(e).cursor==='pointer'&&getComputedStyle(e.parentElement).cursor!=='pointer'});
  }
  function later(f,ms){
    if(!document.hidden)return void setTimeout(f,ms);
    // The browser slows timers down where nobody is looking; messages it does not.
    var c=new MessageChannel();c.port1.onmessage=f;c.port2.postMessage(0);
  }
  function keys(){
    [['ArrowRight',39],['ArrowLeft',37],['ArrowUp',38],['ArrowDown',40],[' ',32],['Enter',13],['Escape',27],['a',65]].forEach(function(k){
      step='striking the key "'+(k[0]===' '?'Space':k[0])+'"';
      var o={key:k[0],code:k[0]===' '?'Space':k[0]==='a'?'KeyA':k[0],keyCode:k[1],which:k[1]},to=document.body||document;
      fire(to,'keydown',KeyboardEvent,o);fire(to,'keyup',KeyboardEvent,o);
    });
    setTimeout(done,350);
  }
  function go(){
    var e=steps<${MOST_STEPS}&&performance.now()<end?next():null;
    if(!e)return keys();
    steps++;
    try{use(e)}catch(x){}
    later(go,25);
  }
  w.addEventListener('load',function(){
    // A page that starts itself again is used once. Its name outlives a reload.
    if(w.name==='atlas-tried')return void setTimeout(done,350);
    // After the look at whether it shows anything, which must see it untouched.
    setTimeout(function(){w.name='atlas-tried';readable();end=performance.now()+${USE_MS};go()},650);
  });
})();</script>`;
}
