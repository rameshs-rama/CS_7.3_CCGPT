import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {JSDOM}=require(process.env.JSDOM_PATH||'jsdom');
export const repo=resolve(process.env.DESK_REPO||'../snapshot');
let index=0;
export async function boot(){
 const instance=new JSDOM(readFileSync(join(repo,'dist/index.html'),'utf8'),{url:'https://desk.demo.invalid/',pretendToBeVisual:true});
 const {window:w}=instance;const {document:d}=w;
 const errors=[];
 w.addEventListener('error',e=>{errors.push(String(e.error?.stack||e.message));e.preventDefault()});
 w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};
 w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};
 w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open')};
 for(const k of ['window','document','FormData','Event','CustomEvent','MouseEvent','HTMLFormElement','HTMLInputElement','HTMLSelectElement','localStorage','sessionStorage','location','navigator'])Object.defineProperty(globalThis,k,{value:w[k],configurable:true,writable:true});
 globalThis.setInterval=()=>0;
 await import(pathToFileURL(join(repo,'dist/portal.js')).href+'?qa='+(++index));
 const all=(s,r=d)=>[...r.querySelectorAll(s)];
 function get(s,r=d){const e=r.querySelector(s);assert.ok(e,'Missing '+s+' on '+d.querySelector('h1')?.textContent+' '+d.querySelector('#toast')?.textContent+' '+d.querySelector('#form-error')?.textContent);return e}
 const content=(s='#main')=>get(s).textContent.trim();
 function click(s){const target=typeof s==='string'?get(s):s;assert(!target.disabled,'Disabled '+target.textContent);target.click();check()}
 function check(){if(errors.length)throw Error(errors.join(' '))}
 const fire=(el,ev='change')=>{el.dispatchEvent(new w.Event(ev,{bubbles:true}));check()};
 function input(sel,v,event='change'){const el=get(sel);if(el.type==='checkbox')el.checked=v;else el.value=v;if(el.tagName==='SELECT')assert.equal(el.value,v,'Bad option '+v+' for '+sel);fire(el,event)}
 const role=id=>input('#demo-user',id);
 const nav=p=>click('[data-nav="'+p+'"]');
 const act=(x,id,root='#app')=>click(get('[data-act="'+x+'"]'+(id!=null?'[data-arg="'+id+'"]':''),get(root)));
 const dlg=(x,id)=>act(x,id,'#modal[open]');
 const submit=(fields={},form='#edit-form',suffix='')=>{for(const [k,v] of Object.entries(fields))input(form+' [name="'+k+'"]',v);click(form+' button[type="submit"]'+suffix);check()};
 const roleIds=()=>all('#demo-user option').map(o=>o.value);
 const data=()=>{role('U1');nav('exports');act('export-demo-package');const a=get('dialog[open] a[download]');const value=JSON.parse(decodeURIComponent(a.getAttribute('href').split(',').slice(1).join(',')));dlg('close');return value.datasets};
 const qtopic=i=>click('[data-topic-index="'+i+'"]');
 function start(email='maya.demo@example.com'){nav('new');input('#intake-contact',email,'input');act('intake-proceed')}
 function save(){submit({},'#new-form','[value="open"]');return get('h1').textContent.split(' ')[0]}
 function finish(id){act('status',id);submit({status:'Resolved',note:'Customer confirmed all answers'});act('status',id);submit({status:'Closed',note:'Customer confirmed closure',confirmed:true})}
 return {all,get,click,check,content,fire,input,role,nav,act,dlg,submit,roleIds,data,start,qtopic,save,finish,d,w};
}
export const run=async(prefix,tests)=>{const results=[];for(const [scenario,test] of Object.entries(tests)){try{const f=await boot();let details=await test(f);f.check();results.push({scenario,status:'pass',details});f.w.close()}catch(e){results.push({scenario,status:'check',message:String(e.message).slice(0,310),source:String(e.stack).split('\n').filter(l=>l.includes('.mjs:')).slice(0,2)})}}
writeFileSync(prefix+'-results.json',JSON.stringify(results,null,2));console.log(prefix,results.length,results.filter(r=>r.status==='pass').length);console.log(results.filter(r=>r.status!=='pass').map(r=>[r.scenario,r.message]));};
