import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {JSDOM}=require(process.env.JSDOM_PATH||'jsdom');
const repo=process.env.SUPPORT_DESK_SOURCE||process.cwd(), dist=join(repo,'dist');
export const api=file=>import(pathToFileURL(join(dist,file+'.js')).href);
let count=0;
export async function boot(){
 const {window:w}=new JSDOM(readFileSync(join(dist,'index.html'),'utf8'),{url:'http://localhost/'});
 w.scrollTo=()=>{};w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
 w.HTMLDialogElement.prototype.close=function(){this.open=false};
 Object.assign(globalThis,{document:w.document,window:w,FormData:w.FormData,setInterval:()=>0});
 const err=[];w.addEventListener('error',e=>err.push(e.error.message));
 await import(pathToFileURL(join(dist,'portal.js')).href+'?audit='+count++);
 const $=s=>document.querySelector(s),all=s=>Array.from(document.querySelectorAll(s)),text=s=>$(s)?.textContent?.trim()||'';
 const verify=()=>{if(err.length)throw Error('UI exception '+err.pop());};
 const el=s=>{let e=$(s);if(!e)throw Error('Missing '+s+' on '+text('h1')+' modal '+text('dialog[open] h2')+' /'+text('#form-error')+' /'+text('#note-error')+' toast '+text('#toast'));return e};
 const click=s=>{const e=el(s);assert.ok(!e.disabled,'Disabled '+s);e.click();verify()};
 const act=(name,arg='',container='')=>click(container+'[data-act="'+name+'"]'+(arg?'[data-arg="'+arg+'"]':''));
 const nav=id=>click('[data-nav="'+id+'"]');
 const input=(s,v)=>{const e=el(s);if(e.type==='checkbox')e.checked=!!v;else {e.value=String(v);if(e.tagName==='SELECT')assert.equal(e.value,String(v),s+' choices '+[...e.options].map(x=>x.value));}
 for(const type of ['input','change'])e.dispatchEvent(new w.Event(type,{bubbles:true}));verify()};
 const role=id=>input('#demo-user',id);
 const submit=(fields={},selector='#edit-form',allow=false)=>{for(const [n,v] of Object.entries(fields))input(n.startsWith('#')?n:selector+' [name="'+n+'"]',v);let form=el(selector);if(!form.checkValidity())throw Error('invalid '+all(selector+' :invalid').map(e=>e.name||e.id));form.requestSubmit();verify();const msg=all('.form-error').filter(e=>e.closest('dialog')?.open||!e.closest('dialog')).map(e=>e.textContent).filter(Boolean).join(' ');if(!allow&&msg)throw Error(msg);return msg};
 const make=(order='UK-DESK')=>{role('U2');nav('new');input('#intake-contact','maya.demo@example.com');act('intake-proceed');input('#order',order);click('[data-topic-index="0"]');click('[data-q-action="answer"]');input('#answerRef','MAIL-TEST-CASE');click('[name="mode"][value="open"]');let id=text('h1').split(' ')[0];assert.match(id,/^DEMO-/);act('claim',id);return id};
 const ticket=id=>{if($('dialog[open]'))act('close','','dialog ');input('#global-search',id);act('ticket',id,'.search-results ')};
 const request=(kind,path,qty=1,reason='I received a damaged filter')=>{act('service');input('#kind',kind);if(path)input('#condition',path);if($('#items-product-0')){input('#items-product-0','SKU-1');input('#items-qty-0',qty)}if($('#out-product-0'))input('#out-product-0','SKU-1');if($('#exceptionReason')&&!$('#exceptionReason').disabled)input('#exceptionReason','Broken product, unsafe to ship');submit({reason,orderVerified:true});return all('main [data-act="approval"]').at(-1)?.dataset.arg};
 const decide=(req,result='Approve',manager='U4')=>{role(manager);nav('requests');act('approval',req);act('approval-next',req);if($('#waiverConfirmed')&&result==='Approve')input('#waiverConfirmed',true);submit({result,reason:'Reviewed case '+result},'#decision-form');act('decision-save',req);assert.ok(!$('dialog[open]'),text('#toast'))};
 const register=req=>{role('U6');nav('requests');act('approval',req);act('rma',req);submit({rma:'RMA-'+req,proof:'Label-'+req,sent:'Confirmed sent'});return all('main [data-act="return"]').at(-1).dataset.arg};
 const receive=(ret,qty=1,condition='Inspected — acceptable')=>{role('U6');nav('logistics');act('return',ret);act('receipt',ret);return submit({qty0:qty,condition,proof:'Receipt-'+qty})};
 const ship=(req,ref,allow=false)=>{role('U6');nav('logistics');act('tab','Replacements');const e=all('main [data-act="dispatch"]').find(e=>e.dataset.arg===req||e.closest('tr').textContent.includes(req));if(!e)throw Error('dispatch unavailable '+text('main').slice(-520));e.click();return submit({shipment:ref,proof:'Scanned with carrier',destination:true},'#edit-form',allow)};
 const note=(id,req,task='')=>{role('U2');ticket(id);input('#note-kind',req?'Remedy outcome confirmed':'Customer update sent');if(req){input('#remedy-request',req);input('#remedy-refund','No refund due')}else {const o=Array.from(el('#linked-task').options).find(x=>x.value&&x.text.includes(task));assert.ok(o,'No outstanding notification '+task);input('#linked-task',o.value)}input('#sent-confirm',true);submit({'#note-text':req?'Customer confirmed final resolution':'Sent customer notice for '+task},'#note-form')};
 const status=(id,status='Resolved',allow=false)=>{role('U2');ticket(id);act('status',id);return submit({status,note:'Customer confirms resolution',confirmed:true},'#edit-form',allow)};
 const close=id=>{status(id);status(id,'Closed');assert.match(text('main'),/Closed/)};
 return {$,all,text,el,click,act,nav,input,role,submit,make,ticket,request,decide,register,receive,ship,note,status,close};
}
