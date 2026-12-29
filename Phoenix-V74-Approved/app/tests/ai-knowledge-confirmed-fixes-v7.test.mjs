import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,stamp} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initAIAccess} from '../dist/access-v7.js';
import {initEmail,classifyEmailTicket,markEmailReviewed} from '../dist/email-v7.js';
import {initKnowledge,listKnowledge,saveKnowledgeDraft,publishKnowledge,publishedKnowledge} from '../dist/knowledge-v7.js';
import {initAI,generateAIDraft,reviewAIDraft,useAIDraft,aiReplyProvenance,aiInsights,saveAutomationSettings} from '../dist/ai-assist-v7.js';
import {createAIUI} from '../dist/ai-ui-v7.js';
import {hasGrant} from '../dist/v7-config.js';
import {validateManualActivity} from '../dist/intake-history.js';
import {addContact} from '../dist/email-outcomes.js';
import {requireAction} from '../dist/workflow-access.js';

const at='2026-12-12T12:00:00.000Z';
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initAIAccess(db,at);initEmail(db,at);initKnowledge(db,at);initAI(db,at);
 const u=db.users.find(u=>u.id==='U2'),admin=db.users.find(u=>u.id==='U1'),uk=db.users.find(u=>u.id==='U4'),t=db.tickets.find(t=>t.id==='EMAIL-2');
 t.worker=u.name;t.workerId=u.id;const n=db.categoryNodes.find(n=>n.name==='Dimensions');
 classifyEmailTicket(db,t.id,u,{baseVersion:t.version,queryTypeId:n.queryTypeId,mainCategoryId:n.parentId,childCategoryId:n.id,productId:'SKU-1'},at);
 markEmailReviewed(db,t.id,u,{baseVersion:t.version},at);return {db,u,admin,uk,t};
}
const generate=f=>generateAIDraft(f.db,f.t.id,f.u,{baseVersion:f.t.version},at);
const approve=(f,d,text=d.text)=>reviewAIDraft(f.db,d.id,f.u,{baseVersion:f.t.version,draftVersion:d.version,action:'approve',text},at);
const use=(f,d)=>useAIDraft(f.db,d.id,f.u,{baseVersion:f.t.version,draftVersion:d.version},at);
function recordCustomerReply(f,text){
 // Execute the real ticket-update callback so this test covers the supported
 // manual chat/call/email update route, not an invented model field.
 const source=fs.readFileSync(new URL('../dist/portal.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
 const start=source.indexOf(" const version=t.version;$('#note-form').onsubmit"),end=source.indexOf('\n}\nfunction denied',start);
 assert(start>0&&end>start,'Original ticket update callback is available');
 const elements=new Map(),$=key=>{if(!elements.has(key))elements.set(key,{value:'',textContent:'',checked:false});return elements.get(key);};
 $('#note-kind').value='Customer reply received';$('#note-text').value=text;$('#note-time').value='2026-12-12T17:30';
 const log=source.split('\n').find(line=>line.startsWith('function log('));
 const context={validateManualActivity,addContact,db:f.db,t:f.t,$,writable:(g,t)=>requireAction(f.db,f.u,g,t),ownsWork:t=>t.workerId===f.u.id,stamp,now:()=>at,person:()=>f.u.name,actor:f.u.id,user:()=>f.u,toast(){},render(){},Date};
 vm.runInNewContext(log+'\n'+source.slice(start,end),context);
 $('#note-form').onsubmit({preventDefault(){}});assert.equal($('#note-error').textContent,'');
 assert.equal(f.t.events.at(-1).type,'Customer reply received');assert.equal(f.t.events.at(-1).text,text);
}
function moveFrenchDraft(f){return saveKnowledgeDraft(f.db,f.admin,{id:'KB-V7-FR',baseVersion:1,storeId:'uk',language:'English',body:'New UK draft guidance for review.'},at);}

test('AIKB-01: a market-moved draft cannot expose the prior published market or content to a new scoped reader',()=>{
 const f=fixture(),original=structuredClone(f.db.v7.knowledge.find(k=>k.id==='KB-V7-FR'));
 moveFrenchDraft(f);const record=listKnowledge(f.db,f.uk).find(k=>k.id===original.id);
 assert(record);assert.equal(record.storeId,'uk');assert.equal(record.body,'New UK draft guidance for review.');
 assert.equal(record.publishedSnapshot,undefined);assert.equal(record.publishedVersion,undefined);assert(record.publishedScopeRestricted);assert(record.historyScopeRestricted);
 assert(!JSON.stringify(record).includes(original.body));assert(!record.history.some(h=>h.snapshot?.storeId==='fr'||h.before?.storeId==='fr'));
 const stored=f.db.v7.knowledge.find(k=>k.id===original.id);assert.deepEqual(stored.publishedSnapshot,original.publishedSnapshot);assert.equal(stored.history.length,2);
 assert.equal(listKnowledge(f.db,f.admin).find(k=>k.id===original.id).history.length,2);
});
test('AIKB-01: retained published guidance keeps its original market until explicit republication',()=>{
 const f=fixture(),draft=moveFrenchDraft(f),opts={productId:'SKU-1',categoryId:f.t.categoryId,at};
 assert(publishedKnowledge(f.db,{...opts,storeId:'fr',language:'French'}).some(k=>k.id==='KB-V7-FR'));
 assert(!publishedKnowledge(f.db,{...opts,storeId:'uk',language:'English'}).some(k=>k.id==='KB-V7-FR'));
 publishKnowledge(f.db,f.admin,draft.id,draft.version,at);
 const visible=listKnowledge(f.db,f.uk).find(k=>k.id===draft.id);assert.equal(visible.publishedSnapshot.storeId,'uk');assert(visible.historyScopeRestricted);
 assert(!JSON.stringify(visible).includes('EXEMPLE SYNTHÉTIQUE'));
 assert(f.db.v7.knowledge.find(k=>k.id===draft.id).history.some(h=>h.snapshot?.storeId==='fr'));
});
test('AIKB-01: restricted history is explained and out-of-scope edit/publish/archive controls are absent',()=>{
 const f=fixture();moveFrenchDraft(f);let markup='',buttons='';
 const str=x=>String(x??''),ui=createAIUI({db:f.db,user:()=>f.uk,can:g=>hasGrant(f.db,f.uk,g),now:()=>at,fmt:str,esc:str,btn:(label,action)=>`[${action}:${label}]`,badge:str,card:(a,b)=>a+b,modal:(title,body,footer)=>{markup=body;buttons=footer;},toast:e=>{throw Error(e);}});
 assert.equal(ui.action('ai-kb-view','KB-V7-FR'),true);assert.match(markup,/outside your market access/);assert.match(markup,/complete audit trail is retained/);
 assert.doesNotMatch(markup,/EXEMPLE SYNTHÉTIQUE/);assert.doesNotMatch(buttons,/ai-kb-edit|ai-kb-publish|ai-kb-archive/);
});
test('AIKB-05: actual Customer reply received callback forces safety handoff',()=>{
 const f=fixture();recordCustomerReply(f,'Customer says the water made my child sick and is unsafe.');
 const d=generate(f);assert(d.requiresHandoff);assert.match(d.handoffReason,/Human safety review/);assert.throws(()=>approve(f,d),/Human handoff/);assert.equal(f.db.v7.outbox.length,0);
});
test('AIKB-05: a newly recorded cancellation request cannot remain a routine enquiry reply',()=>{
 const f=fixture();recordCustomerReply(f,'Please cancel my order and refund the payment.');const d=generate(f);
 assert(d.requiresHandoff);assert.match(d.handoffReason,/Human service review/);assert.equal(f.db.requests.filter(r=>r.ticketId===f.t.id).length,0);
});
for(const text of [
 'My child cannot breathe after drinking the water from this filter.',
 'I am struggling to breathe.',
 'She is choking after drinking this water.',
 'He fainted and then passed out.',
 'The customer is unconscious.',
 "Mon enfant n'arrive pas à respirer après avoir bu cette eau.",
 "Elle s'étouffe après avoir bu cette eau.",
 'Il a perdu connaissance après avoir bu cette eau.'
])test('AIKB-02: urgent wording requires human handling: '+text,()=>{
 const f=fixture(),m=f.db.v7.messages.find(m=>m.ticketId===f.t.id&&m.direction==='inbound');m.text=text;
 const d=generate(f);assert(d.requiresHandoff);assert.match(d.handoffReason,/Human safety review/);assert.throws(()=>approve(f,d),/Human handoff/);
});
test('AIKB-05: recorded customer replies participate in freshness even without a revision bump',()=>{
 const f=fixture(),d=generate(f);approve(f,d);f.t.events.push({type:'Customer reply received',text:'My child feels sick.',at});
 assert.throws(()=>use(f,d),/customer message changed/);assert.equal(d.status,'Approved');assert(generate(f).requiresHandoff);
});
test('AIKB-05: recorded internal call note and linked CloudTalk note both participate in safety context',()=>{
 for(const channel of ['activity','call']){const f=fixture();if(channel==='activity')f.t.events.push({type:'Internal note',text:'Customer says the water made them sick.',at});else f.db.v7.cloudtalk={calls:[{id:'CALL-TEST',ticketId:f.t.id,note:'Customer reports difficulty breathing.',history:[]}]};
 const d=generate(f);assert(d.requiresHandoff);assert.match(d.handoffReason,/Human safety review/);}
});
test('AIKB-05: late call notes invalidate old approval; ordinary clarifications can generate a fresh routine draft',()=>{
 const f=fixture(),d=generate(f);approve(f,d);f.db.v7.cloudtalk={calls:[{id:'CALL-TEST',ticketId:f.t.id,note:'Customer confirms the 8 litre model.',history:[]}]};
 assert.throws(()=>use(f,d),/customer message changed/);const fresh=generate(f);assert.equal(fresh.requiresHandoff,false);approve(f,fresh);use(f,fresh);assert.equal(fresh.status,'Used in reply');
});
test('AIKB-03: an older composer cannot attribute its text to a newer approved draft',()=>{
 const f=fixture(),a=generate(f);approve(f,a,'Reviewed reply A');use(f,a);const tokenA=structuredClone(f.db.v7.replyProvenance[JSON.stringify([f.t.id,f.u.id])]);
 const b=generate(f);approve(f,b,'Reviewed reply B');use(f,b);const tokenB=structuredClone(f.db.v7.replyProvenance[JSON.stringify([f.t.id,f.u.id])]);
 assert.throws(()=>aiReplyProvenance(f.db,f.t.id,f.u,{baseVersion:f.t.version,text:'Reviewed reply A',composerProvenance:tokenA},at),/composer opened/);
 assert.throws(()=>aiReplyProvenance(f.db,f.t.id,f.u,{baseVersion:f.t.version,text:'Human draft',composerProvenance:null},at),/composer opened/);
 const current=aiReplyProvenance(f.db,f.t.id,f.u,{baseVersion:f.t.version,text:'Reviewed reply B',composerProvenance:tokenB},at);assert.equal(current.draftId,b.id);assert.equal(current.editedAfterApproval,false);
});
test('AN-02: test-ticket and dangling-ticket events are excluded while ordinary events and allowed settings remain',()=>{
 const f=fixture(),d=generate(f);approve(f,d);use(f,d);
 f.t.test=true;assert.equal(aiInsights(f.db,f.admin).events.length,0);
 f.db.v7.ai.events.push({id:'ORPHAN',ticketId:'MISSING',at,type:'Draft generated',storeId:'uk'});
 saveAutomationSettings(f.db,f.admin,{baseVersion:f.db.v7.ai.settings.version,provider:'OpenAI',mode:'Drafts for review',knowledgeRequired:true},at);
 const r=aiInsights(f.db,f.admin);assert.equal(r.events.length,1);assert.equal(r.metrics.generated,0);assert.equal(r.metrics.settingsChanges,1);
 f.t.test=false;const normal=aiInsights(f.db,f.admin);assert.equal(normal.events.length,4);assert.equal(normal.metrics.generated,1);assert.equal(normal.metrics.usedInReply,1);
});
test('AN-02: original AI export callback agrees with Insights and retains canonical ticket link plus handoff',()=>{
 const f=fixture(),normal=generate(f);approve(f,normal);use(f,normal);f.t.test=true;const excluded=generate(f);assert(excluded);
 let rows;const ui=createAIUI({db:f.db,user:()=>f.admin,can:g=>hasGrant(f.db,f.admin,g),downloadRows:(name,value)=>{assert.equal(name,'ai-demo-activity');rows=value;},toast:e=>{throw Error(e);}});
 ui.action('ai-report-export','');assert.deepEqual(rows,[]);
 f.t.test=false;f.t.events.push({type:'Customer reply received',text:'I want a refund.',at});generate(f);
 ui.action('ai-report-export','');const screen=aiInsights(f.db,f.admin);assert.equal(rows.length,screen.events.length);assert(rows.every(r=>r.ticketId===f.t.id&&r.ticket===r.ticketId));assert(rows.some(r=>r.handoff));
});
