import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog,categoryPath} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initAIAccess} from '../dist/access-v7.js';
import {initEmail,classifyEmailTicket,markEmailReviewed,queueReply,simulateReplyResult,receiveEmail,latestInboundMessage} from '../dist/email-v7.js';
import {initKnowledge} from '../dist/knowledge-v7.js';
import {initAI,generateAIDraft,reviewAIDraft,useAIDraft} from '../dist/ai-assist-v7.js';
import {createV7UI} from '../dist/v7-ui.js';
import {initialiseQuestions,prepareQuestions,recordQuestions} from '../dist/questions.js';
import {suggestQuestions,questionReview} from '../dist/question-suggestions.js';

const at='2026-12-23T09:00:00.000Z';
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);
 initialiseQuestions(db);initAIAccess(db);
 const u=db.users.find(u=>u.id==='U2'),flow=new TaskBook(db,{clock:()=>at,actor:()=>u});
 flow.seed();initEmail(db,at);initKnowledge(db,at);initAI(db,at);
 const t=db.tickets.find(t=>t.id==='EMAIL-2');
 return {db,u,t,flow};
}
function ui(f){
 const {db,u}=f,noop=()=>'',api={db,user:()=>u,can:()=>true,now:()=>at,fmt:String,esc:String,btn:String,head:noop,card:noop,table:noop,stats:noop,badge:String,opt:noop,field:noop,sel:(name,field,options)=>options.join('|'),area:noop,
  close:noop,toast:s=>f.toast=s,navigate:(page,id)=>{f.t=db.tickets.find(t=>t.id===id);},render:noop,customer:id=>db.customers.find(c=>c.id===id),ticket:id=>db.tickets.find(t=>t.id===id),
  modal:(title,body,actions)=>f.html=body+actions,formModal:(title,body,label,submit)=>{f.html=body;f.submit=submit;},openQuestions:id=>f.opened=id};
 return createV7UI(api);
}
function sample(f,scenario='Four product questions',mailboxId='uk'){
 const v=ui(f);v.action('v7-sample');assert.ok(f.html.includes(scenario));f.submit({scenario,mailboxId});
 assert.equal(f.t.type,'Unclassified');return suggestQuestions(f.db,f.t);
}
function save(f,rows){
 const {db,u,t,flow}=f;
 t.workerId=u.id;t.worker=u.name;
 const initial=t.type==='Unclassified',sourceMessageId=latestInboundMessage(db,t.id).id;
 const prepared=prepareQuestions(db,t,u,rows.map(q=>({...q,ownerId:u.id,dueAt:'2026-12-24T18:00'})),at,{initial,sourceMessageId});
 if(initial)classifyEmailTicket(db,t.id,u,{...rows[0],productId:rows[0].productIds[0]||'',baseVersion:t.version},at);
 recordQuestions(t,prepared,flow);markEmailReviewed(db,t.id,u,{baseVersion:t.version},at);
}
const draft=({db,t,u},language='English')=>generateAIDraft(db,t.id,u,{language,baseVersion:t.version},at);
const approve=({db,t,u},d)=>reviewAIDraft(db,d.id,u,{action:'approve',draftVersion:d.version,baseVersion:t.version,text:d.text},at);
const use=({db,t,u},d)=>useAIDraft(db,d.id,u,{baseVersion:t.version,draftVersion:d.version},at);
const queue=({db,t,u},text,finalConfirmed=true)=>queueReply(db,t.id,u,{text,baseVersion:t.version,finalConfirmed},at);
const replaceBody=({db,t},text)=>{latestInboundMessage(db,t.id).text=text;return suggestQuestions(db,t);};

for(const market of ['uk','us','fr'])test('Email '+market+' · one message, four topics, two immediate answers, two follow-ups and a single review',()=>{
 const f=fixture(),{db}=f,before=db.tickets.length;
 const rows=sample(f,'Four product questions',market);
 assert.equal(db.tickets.length,before+1);assert.equal(f.t.questions,undefined);
 assert.deepEqual(rows.map(q=>q.childCategoryId),['QCAT-1','QCAT-2','QCAT-3','QCAT-4']);
 assert.ok(rows.every(q=>q.status==='Follow-up'&&q.origin==='Email suggestion'&&q.sourceMessageId===latestInboundMessage(db,f.t.id).id));
 assert.deepEqual(rows[2].productIds,[],'unknown cartridge never mapped to the carbon SKU');
 rows[0].status=rows[1].status='Answered';save(f,rows);
 assert.equal(f.t.categoryId,'QCAT-1');assert.equal(f.t.questions.length,4);
 assert.equal(db.tasks.filter(task=>task.ticketId===f.t.id&&task.status==='open'&&task.questionId).length,2);
 assert.equal(db.tasks.filter(task=>task.ticketId===f.t.id&&task.status==='open'&&task.step==='email-initial-classification').length,0);
 assert.deepEqual(suggestQuestions(db,f.t),[]);
 assert.match(questionReview(f.t,String),/2 pending · 2 answered/);
 const d=draft(f,market==='fr'?'French':'English');
 assert.ok(d.requiresHandoff);assert.match(d.handoffReason,/Q3, Q4/);assert.doesNotMatch(d.handoffReason,/Q1, Q2/);
 assert.throws(()=>approve(f,d),/Human handoff/);assert.equal(db.v7.outbox.length,0);
});
test('Comparison · both products, one topic, no automatic writes',()=>{
 const f=fixture(),before=structuredClone(f.db);
 const suggestions=suggestQuestions(f.db,f.t);
 assert.equal(suggestions.length,1);assert.deepEqual(suggestions[0].productIds,['SKU-3','SKU-1']);assert.deepEqual(f.db,before);
 for(const text of ['Could you compare 6 L and 8 L?','6 L vs. 8 L?','Compare the 6 and 8 litre models?','Pouvez-vous comparer les filtres de 6 et 8 litres ?']){
  const rows=replaceBody(f,text);assert.equal(rows.length,1);assert.deepEqual(rows[0].productIds.sort(),['SKU-1','SKU-3']);
 }
 const list=replaceBody(f,'What sizes, models, Coco Cop cartridges and post-treatment options are available?');
 assert.deepEqual(list.map(q=>q.childCategoryId),['QCAT-1','QCAT-2','QCAT-3','QCAT-4']);
 assert.deepEqual(replaceBody(f,'What is the price of an 8 L filter?'),[]);
});
test('Later question · same country and original ticket, no duplicate, no change to the primary classification',()=>{
 const f=fixture(),v=ui(f),{db}=f,scenario='Ask again on latest classified email';
 v.action('v7-sample');assert.throws(()=>f.submit({scenario,mailboxId:'fr'}),/First capture/);
 save(f,sample(f,'Four product questions','fr'));
 const {t}=f,count=db.tickets.length,version=t.version;
 v.action('v7-sample');assert.throws(()=>f.submit({scenario,mailboxId:'us'}),/First capture/);
 f.submit({scenario,mailboxId:'fr'});assert.equal(f.t.id,t.id);assert.equal(db.tickets.length,count);assert.ok(t.version>version);
 assert.equal(t.questions.length,4);const next=suggestQuestions(db,t);
 assert.equal(next.length,1);assert.deepEqual(next[0].productIds,['SKU-3']);
 save(f,next);assert.equal(t.questions.length,5);assert.equal(t.categoryId,'QCAT-1');
 assert.equal(t.questions[4].sourceMessageId,latestInboundMessage(db,t.id).id);assert.deepEqual(suggestQuestions(db,t),[]);
});
test('Conversation · same timestamp, older quoted content and duplicate topics do not mask distinct requests',()=>{
 const f=fixture(),{db,t,u}=f,m=latestInboundMessage(db,t.id);
 const r=receiveEmail(db,{...m,id:'zz-reply',text:'Which models do you sell? Which models do you sell? Which models come in white?\nOn Tuesday, Ella wrote:\n> What sizes do you offer?'},u,at);
 assert.equal(r.ticketId,t.id);
 const result=suggestQuestions(db,t);assert.equal(result.length,2);assert.ok(result.every(q=>q.sourceMessageId==='zz-reply'&&q.childCategoryId==='QCAT-2'));
 assert.deepEqual(replaceBody(f,'Thank you.\nLe 2 juin, Alex a écrit :\nQuelles tailles proposez-vous ?'),[]);
});
test('Safety, service, blocked automation, inactive topics or products and unknown requests require manual input',()=>{
 const f=fixture();
 for(const body of ['What sizes? I was sick after drinking this.','Quelles tailles ? Je suis malade.','Which models? Is the water safe to drink?','Quelles tailles ? L’eau est-elle potable ?','Which models? I want a refund.','How do I change my address?','Could you help me please?','What sizes? There is a leak.'])assert.deepEqual(replaceBody(f,body),[],body);
 const ai=f.db.v7.ai.settings;ai.globalPaused=true;assert.deepEqual(replaceBody(f,'What sizes?'),[]);ai.globalPaused=false;
 ai.mode='Off';assert.deepEqual(replaceBody(f,'What sizes?'),[]);ai.mode='Drafts for review';
 const sizes=f.db.categoryNodes.find(n=>n.id==='QCAT-1');sizes.active=false;assert.deepEqual(replaceBody(f,'What sizes?'),[]);
 f.db.masters.Products.find(p=>p.id==='SKU-1').deleted=true;
 assert.deepEqual(replaceBody(f,'What are the dimensions of the 8 L filter?')[0].productIds,[]);
});
for(const market of ['uk','fr'])test('AI '+market+' · matched guidance, assigned agent, human review, simulated acceptance and preserved history',()=>{
 const f=fixture(),rows=sample(f,'8 L filter dimensions',market),{db,t,u}=f;
 assert.equal(rows.length,1);assert.deepEqual(rows[0].productIds,['SKU-1']);save(f,rows);
 const d=draft(f,market==='fr'?'French':'English');
 assert.equal(d.requiresHandoff,false);assert.match(d.text,market==='fr'?/Dimensions du filtre/:/Filter dimensions/);
 approve(f,d);const text=use(f,d);assert.throws(()=>queue(f,text,false),/Confirm/);
 const reply=queue(f,text);assert.equal(reply.attribution.kind,'ai-assisted-demo');assert.equal(reply.attribution.sentBy.id,u.id);
 assert.throws(()=>queue(f,text),/queued/);
 simulateReplyResult(db,reply.id,u,'accepted',at);assert.equal(db.v7.outbox.length,1);assert.equal(t.questions[0].status,'Follow-up');
 assert.equal(db.tasks.find(task=>task.id===t.questions[0].taskId).status,'open');
});
test('Every open question and compared SKU needs evidence, and customer/internal text stays out of the acknowledgement',()=>{
 const f=fixture(),rows=sample(f,'8 L filter dimensions'),{db,t}=f;
 const topic=db.categoryNodes.find(n=>categoryPath(db,n)==='Enquiry > Product > Compatibility');
 rows.push({...rows[0],childCategoryId:topic.id,productIds:['SKU-2'],text:'<x>Internal account notes</x>'});save(f,rows);
 const d=draft(f);assert.equal(d.requiresHandoff,false);assert.equal(d.sources.length,2);
 assert.match(d.text,/Filter dimensions/);assert.match(d.text,/Product compatibility/);assert.doesNotMatch(d.text,/Internal|<x>|SYNTHETIC/);
 approve(f,d);const text=use(f,d);t.questions[1].productIds.push('SKU-3');
 assert.throws(()=>queue(f,text),/changed/);assert.equal(db.v7.outbox.length,0);assert.match(draft(f).handoffReason,/Q2/);
 t.questions[1].status='Answered';assert.doesNotMatch(draft(f).text,/Product compatibility/);
 t.questions[1].text='I became sick.';assert.match(draft(f).handoffReason,/Human safety/);
 t.questions[1].text='';t.questions[1].type='Complaint';assert.match(draft(f).handoffReason,/Human service/);
 t.questions[0].status='Answered';assert.match(draft(f).handoffReason,/All captured questions/);
});
test('Composer · one human confirmation, visible question status, editing only for current worker and correct market',()=>{
 const f=fixture(),v=ui(f),rows=sample(f);
 v.action('v7-classify',f.t.id);assert.equal(f.opened,undefined);assert.match(f.toast,/Start working/);
 save(f,rows);v.action('v7-classify',f.t.id);assert.equal(f.opened,f.t.id);
 const previous=globalThis.document;globalThis.document={querySelector:()=>null};
 try{
  v.action('v7-conversation',f.t.id);assert.match(f.html,/4 pending/);assert.match(f.html,/Add questions/);
  assert.equal((f.html.match(/id="v7-final-confirm"/g)||[]).length,1);
  f.u.scope='France';v.action('v7-conversation',f.t.id);assert.doesNotMatch(f.html,/Add questions|v7-final-confirm/);
 }finally{globalThis.document=previous;}
});
