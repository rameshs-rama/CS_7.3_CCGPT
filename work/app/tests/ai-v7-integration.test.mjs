import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {initialiseFinance} from '../dist/finance.js';
import {initialiseReturnHistory} from '../dist/rma-waivers.js';
import {scopeKey} from '../dist/replacements.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {hasGrant} from '../dist/v7-config.js';
import {initShopify,searchShopify} from '../dist/shopify-v7.js';
import {initReviews,queueReview} from '../dist/reviews-v7.js';
import {initAIAccess,developerDiagnostics} from '../dist/access-v7.js';
import {initEmail,classifyEmailTicket,markEmailReviewed,queueReply,simulateReplyResult,receiveEmail,demoEmailScenario} from '../dist/email-v7.js';
import {initKnowledge,listKnowledge,saveKnowledgeDraft,publishKnowledge,archiveKnowledge} from '../dist/knowledge-v7.js';
import {initAI,generateAIDraft,reviewAIDraft,useAIDraft,saveAutomationSettings,aiInsights} from '../dist/ai-assist-v7.js';

const at='2026-12-10T12:00:00.000Z';
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);initialiseFinance(db);
 db.returns.forEach(initialiseReturnHistory);db.requests.filter(r=>r.status==='Approved').forEach(r=>r.approvedScope=scopeKey(r));db.unmatched=[];
 prepareV7(db,at);initShopify(db,at);initReviews(db,at);initAIAccess(db,at);
 const agent=db.users.find(u=>u.id==='U2'),admin=db.users.find(u=>u.id==='U1'),manager=db.users.find(u=>u.id==='U4'),head=db.users.find(u=>u.id==='U5'),developer=db.users.find(u=>u.id==='U-DEVELOPER');
 const flow=new TaskBook(db,{clock:()=>at,actor:()=>agent});flow.seed();
 // This order is intentional: seeding legacy tasks after email intake would
 // rebuild next-action state and could obscure incoming classification work.
 initEmail(db,at);initKnowledge(db,at);initAI(db,at);
 return {db,agent,admin,manager,head,developer,flow};
}
function prepared(f,id='EMAIL-2',worker=f.agent){
 const t=f.db.tickets.find(t=>t.id===id);assert(t,'Real seeded email ticket '+id+' exists');t.worker=worker.name;t.workerId=worker.id;
 const node=f.db.categoryNodes.find(n=>n.name==='Dimensions');
 classifyEmailTicket(f.db,t.id,worker,{baseVersion:t.version,queryTypeId:node.queryTypeId,mainCategoryId:node.parentId||node.id,childCategoryId:node.parentId?node.id:'',productId:'SKU-1'},at);
 markEmailReviewed(f.db,t.id,worker,{baseVersion:t.version},at);return t;
}
const business=db=>structuredClone({customers:db.customers,tickets:db.tickets,requests:db.requests,returns:db.returns,refunds:db.refunds,disputes:db.disputes,tasks:db.tasks,corrections:db.corrections,unmatched:db.unmatched,messages:db.v7.messages,outbox:db.v7.outbox,reviews:db.v7.reviews});
const remedies=db=>structuredClone({requests:db.requests,returns:db.returns,refunds:db.refunds,disputes:db.disputes,tasks:db.tasks,reviews:db.v7.reviews,statuses:db.tickets.map(t=>({id:t.id,status:t.status,resolvedAt:t.resolvedAt}))});
const generate=(f,t,user=f.agent,language='English')=>generateAIDraft(f.db,t.id,user,{baseVersion:t.version,language},at);
const approve=(f,t,d,user=f.agent,text=d.text)=>reviewAIDraft(f.db,d.id,user,{baseVersion:t.version,draftVersion:d.version,action:'approve',text},at);
const use=(f,t,d,user=f.agent)=>useAIDraft(f.db,d.id,user,{baseVersion:t.version,draftVersion:d.version},at);
const settingValues=f=>({baseVersion:f.db.v7.ai.settings.version,provider:'OpenAI',mode:'Drafts for review',knowledgeRequired:true,autoSend:false,autoClose:false,autoReviews:false,globalPaused:false});

test('full V7 initialisation preserves legacy obligations and assigns exactly one task to each seeded new email',()=>{
 const f=fixture(),{db}=f;
 assert.equal(db.tickets.find(t=>t.id==='EMAIL-2').email.threadId,'demo-v7-new-uk');
 assert.equal(db.tickets.find(t=>t.id==='EMAIL-3').email.threadId,'demo-v7-new-us');
 assert.equal(db.tickets.find(t=>t.id==='EMAIL-5').email.threadId,'demo-v7-new-fr');
 assert.equal(db.tickets.find(t=>t.id==='EMAIL-7').email.threadId,'demo-v7-new-shared');
 for(const id of ['EMAIL-2','EMAIL-3','EMAIL-5','EMAIL-7']){
  const tasks=db.tasks.filter(t=>t.ticketId===id&&t.step==='email-initial-classification'&&t.status==='open');assert.equal(tasks.length,1);assert.equal(tasks[0].ownerId,'U2');
 }
 assert.equal(db.requests.find(r=>r.id==='AR-104').approvedScope,scopeKey(db.requests.find(r=>r.id==='AR-104')));
 assert.equal(db.returns.find(r=>r.id==='RET-611').items[0].received,1);assert.equal(db.returns.find(r=>r.id==='RET-611').items[1].received,0);
 assert(db.returns.find(r=>r.id==='RET-611').receiptHistory.length>0);
 assert(db.refunds.find(r=>r.id==='RF-410').attempts.some(a=>a.imported));
 assert.equal(db.tickets.find(t=>t.id==='DEMO-041').status,'Closed');assert.equal(db.tickets.find(t=>t.id==='V7-RESOLVED').status,'Resolved');
 const before=business(db);initEmail(db,at);initKnowledge(db,at);initAI(db,at);initAIAccess(db,at);assert.deepEqual(business(db),before);
});
test('combined draft generation, human review and composer use preserve every service, receipt and lifecycle record',()=>{
 const f=fixture(),t=prepared(f),before=business(f.db),revision=t.version;
 const d=generate(f,t);assert(!d.requiresHandoff);assert.deepEqual(d.sources.map(s=>s.id),['KB-V7-DIMENSIONS']);
 approve(f,t,d,f.agent,d.text+'\nI have reviewed this demonstration guidance.');const text=use(f,t,d);
 assert.equal(text,d.text);assert.equal(d.status,'Used in reply');assert.equal(t.version,revision);assert.equal(f.db.v7.ai.events.length,3);
 assert.deepEqual(business(f.db),before);assert.equal(f.db.v7.outbox.length,0);assert.equal(f.db.v7.messages.filter(m=>m.direction==='outbound').length,0);
 assert.equal(f.db.v7.reviews.length,0);assert.equal(t.status,'Open');
});
test('only the existing email queue creates an outgoing attempt; simulated acceptance does not approve remedies or close tickets',()=>{
 const f=fixture(),t=prepared(f),d=generate(f,t);approve(f,t,d);const text=use(f,t,d),before=remedies(f.db);
 assert.equal(f.db.v7.outbox.length,0);const beforeRevision=t.version;
 const queued=queueReply(f.db,t.id,f.agent,{baseVersion:t.version,text,finalConfirmed:true},at);
 assert.equal(f.db.v7.outbox.length,1);assert.equal(queued.status,'Queued');assert.equal(queued.text,text);assert.equal(queued.from,'support@phoenixwaterfilters.co.uk');assert.equal(queued.to,'alex.gravity@example.com');
 assert.equal(t.version,beforeRevision+1);assert.equal(f.db.v7.messages.filter(m=>m.direction==='outbound').length,0);assert.deepEqual(remedies(f.db),before);
 simulateReplyResult(f.db,queued.id,f.agent,'accepted',at);
 const outbound=f.db.v7.messages.filter(m=>m.direction==='outbound');assert.equal(outbound.length,1);assert.equal(outbound[0].state,'Accepted');assert(outbound[0].simulated);
 assert.deepEqual(remedies(f.db),before);assert.equal(t.status,'Open');assert.equal(f.db.v7.reviews.length,0);
 assert.match(t.events.at(-1).text,/delivery and remedy completion are not confirmed/);
});
test('existing return and partial receipt complaints produce handoff without changing approved scope or received quantities',()=>{
 const f=fixture();for(const id of ['DEMO-104','DEMO-611']){
  const t=f.db.tickets.find(t=>t.id===id);t.worker=f.agent.name;t.workerId=f.agent.id;const before=business(f.db),d=generate(f,t);
  assert(d.requiresHandoff);assert.match(d.handoffReason,/Human service review/);
  assert.throws(()=>approve(f,t,d,f.agent,'The return is waived and your refund approved.'),/Human handoff/);
  assert.throws(()=>use(f,t,d),/Approve/);assert.deepEqual(business(f.db),before);
 }
 assert.equal(f.db.returns.find(r=>r.id==='RET-611').items[0].received,1);assert.equal(f.db.returns.find(r=>r.id==='RET-611').items[1].received,0);
});
test('closed and resolved sample tickets are never reopened by any draft or send attempt',()=>{
 const f=fixture();for(const id of ['DEMO-041','V7-RESOLVED','V7-CLOSED']){
  const t=f.db.tickets.find(t=>t.id===id);t.worker=f.agent.name;t.workerId=f.agent.id;const before=business(f.db);
  assert.throws(()=>generate(f,t),/Reopen/);assert.throws(()=>queueReply(f.db,id,f.agent,{baseVersion:t.version,text:'Reviewed response'},at),/Reopen/);assert.deepEqual(business(f.db),before);
 }
 assert.equal(f.db.v7.ai.drafts.length,0);assert.equal(f.db.v7.outbox.length,0);
});
test('developer can read global demo knowledge and diagnostics but no customer, AI, mail, review or automation work',()=>{
 const f=fixture(),t=prepared(f),d=generate(f,t);approve(f,t,d);const before=business(f.db),aiBefore=structuredClone(f.db.v7.ai);
 assert(listKnowledge(f.db,f.developer).length>0);assert(!listKnowledge(f.db,f.developer).some(k=>k.storeId==='fr'));
 const diagnostic=developerDiagnostics(f.db,f.developer);assert(diagnostic.connections.every(c=>c.status==='Not connected'));assert(!JSON.stringify(diagnostic).includes('maya.demo@example.com'));
 for(const grant of ['read','work','aiDraft','aiInsights','emailSend','shopifyRead','reviewSend','automationManage','users','roles','finance'])assert(!hasGrant(f.db,f.developer,grant),grant);
 assert.throws(()=>searchShopify(f.db,f.developer,'maya.demo@example.com'),/cannot look up/);
 assert.throws(()=>generate(f,t,f.developer),/permission/);assert.throws(()=>use(f,t,d,f.developer),/permission/);
 assert.throws(()=>queueReply(f.db,t.id,f.developer,{baseVersion:t.version,text:'Not authorised'},at),/permission/);
 assert.throws(()=>receiveEmail(f.db,demoEmailScenario('new-inquiry',at),f.developer,at),/permission/);
 assert.throws(()=>queueReview(f.db,'V7-RESOLVED',f.developer,{type:'store',storeId:'uk',baseVersion:1},at),/permission/);
 assert.throws(()=>saveAutomationSettings(f.db,f.developer,settingValues(f),at),/management permission/);
 assert.throws(()=>aiInsights(f.db,f.developer),/insights permission/);
 assert.throws(()=>saveKnowledgeDraft(f.db,f.developer,{title:'Not allowed',body:'No edit access'},at),/knowledge permission/);
 assert.deepEqual(business(f.db),before);assert.deepEqual(f.db.v7.ai,aiBefore);
});
test('CS may draft knowledge but cannot publish, archive or change settings under the actual access bootstrap',()=>{
 const f=fixture(),k=saveKnowledgeDraft(f.db,f.agent,{title:'Synthetic UK response',body:'Demonstration guidance only.',storeId:'uk',language:'English',productId:'SKU-1',categoryId:'CAT-12',reviewDueAt:'2027-01-09',ownerId:f.agent.id},at);
 assert.equal(k.status,'Draft');const knowledgeBefore=structuredClone(f.db.v7.knowledge),settingsBefore=structuredClone(f.db.v7.ai.settings);
 for(const user of [f.agent,f.manager]){
  assert.throws(()=>publishKnowledge(f.db,user,k.id,k.version,at),/knowledge permission/);
  assert.throws(()=>archiveKnowledge(f.db,user,k.id,k.version,'No publication rights',at),/knowledge permission/);
  assert.throws(()=>saveAutomationSettings(f.db,user,settingValues(f),at),/management permission/);
 }
 assert.deepEqual(f.db.v7.knowledge,knowledgeBefore);assert.deepEqual(f.db.v7.ai.settings,settingsBefore);
 const published=publishKnowledge(f.db,f.head,k.id,k.version,at);assert.equal(published.status,'Published');assert.equal(published.publishedSnapshot.publishedBy,'U5');
});
test('country manager access remains UK-scoped across AI, knowledge, Shopify and email',()=>{
 const f=fixture(),uk=prepared(f,'EMAIL-2',f.manager),us=prepared(f,'EMAIL-3',f.agent);
 const ukDraft=generate(f,uk,f.manager);assert(!ukDraft.requiresHandoff);approve(f,uk,ukDraft,f.manager);use(f,uk,ukDraft,f.manager);
 const before=business(f.db),events=f.db.v7.ai.events.length;
 assert.throws(()=>generate(f,us,f.manager),/within this market/);
 assert.throws(()=>queueReply(f.db,us.id,f.manager,{baseVersion:us.version,text:'Wrong market'},at),/within this market/);
 assert.throws(()=>searchShopify(f.db,f.manager,'#1001','us'),/outside your assigned market/);
 assert.throws(()=>listKnowledge(f.db,f.manager,{market:'fr'}),/outside your scope/);
 assert.throws(()=>saveKnowledgeDraft(f.db,f.manager,{title:'Wrong market',body:'Not authorised',storeId:'fr',language:'French',reviewDueAt:'2027-01-09',ownerId:f.manager.id},at),/outside your permitted market/);
 assert.deepEqual(business(f.db),before);assert.equal(f.db.v7.ai.events.length,events);
 generate(f,us);const scoped=aiInsights(f.db,f.manager,{from:'2026-12-10',to:'2026-12-10'});
 assert.equal(scoped.metrics.generated,1);assert(scoped.events.every(e=>e.storeId==='uk'));assert(!JSON.stringify(scoped).includes(us.id));
 assert.throws(()=>aiInsights(f.db,f.manager,{storeId:'us'}),/outside your market scope/);
 assert.equal(aiInsights(f.db,f.admin).metrics.generated,2);
});
test('a CS knowledge draft is not used until a publisher replaces the source; publication invalidates already-approved AI text',()=>{
 const f=fixture(),t=prepared(f),d=generate(f,t);approve(f,t,d);const oldBody=d.sources[0].body;
 const changed=saveKnowledgeDraft(f.db,f.agent,{id:'KB-V7-DIMENSIONS',baseVersion:1,body:'UNPUBLISHED SYNTHETIC CHANGE — awaiting publisher review.'},at);
 assert.equal(use(f,t,d),d.text);assert.equal(d.sources[0].body,oldBody);assert(!d.text.includes('UNPUBLISHED SYNTHETIC CHANGE'));
 const second=generate(f,t);approve(f,t,second);publishKnowledge(f.db,f.head,changed.id,changed.version,at);
 const before=business(f.db);assert.throws(()=>use(f,t,second),/guidance changed/);assert.equal(second.status,'Approved');assert.deepEqual(business(f.db),before);
 assert.equal(f.db.v7.outbox.length,0);
});
test('new customer replies and administrator pause each stop stale composer use without completing any work',()=>{
 const f=fixture(),t=prepared(f),d=generate(f,t);approve(f,t,d);
 receiveEmail(f.db,{...demoEmailScenario('new-inquiry',at),id:'integration-new-context',text:'Please check one more detail before replying.'},f.agent,at);
 const afterInbound=business(f.db);assert.throws(()=>use(f,t,d),/fresh draft/);assert.deepEqual(business(f.db),afterInbound);
 markEmailReviewed(f.db,t.id,f.agent,{baseVersion:t.version},at);const next=generate(f,t);approve(f,t,next);
 saveAutomationSettings(f.db,f.admin,{...settingValues(f),globalPaused:true},at);const paused=business(f.db);
 assert.throws(()=>use(f,t,next),/paused/);assert.throws(()=>generate(f,t),/paused/);assert.deepEqual(business(f.db),paused);
 assert.equal(t.status,'Open');assert.equal(f.db.v7.outbox.length,0);assert.equal(f.db.v7.reviews.length,0);
});
