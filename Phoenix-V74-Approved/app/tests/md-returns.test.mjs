import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initShopify,linkShopifyOrder} from '../dist/shopify-v7.js';
import {serviceIdentity} from '../dist/service-identity.js';
import {scopeKey,serviceDecisionSnapshot,approveScope,assertServiceDecision,dispatchIssue,recordShipment,resolutionIssue} from '../dist/replacements.js';
import {routeNoReturn,independentManagers,priorReplacements,replacementPlan,linkDuplicate} from '../dist/replacement-controls.js';
import {requestCorrection,reviewProtected,mergeHistory} from '../dist/protected-changes.js';
import {taskOwnerEligible} from '../dist/workflow-access.js';
import {initEmail,classifyEmailTicket,markEmailReviewed,queueReply,simulateReplyResult} from '../dist/email-v7.js';
import {v7Log} from '../dist/v7-config.js';
import {demoDataExport} from '../dist/cs-records.js';
const at='2026-12-29T09:00:00Z';
function setup(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initShopify(db,at);
 const [admin,cs,second,manager,head,warehouse,finance]=db.users;
 const newTicket=(order='#1001',country='United Kingdom',productId='SKU-1')=>{
  const t={...db.tickets[0],events:[],id:'TEST-'+(++db.next),order,status:'In progress',version:1,workerId:cs.id,country,productId};
  db.tickets.push(t);return t;
 };
 const t=newTicket();
 const request=(ticket=t,user=cs,extra={},commit=true)=>{
  const r={id:'AR-'+(++db.next),kind:'Replacement',revision:1,status:'Pending decision',condition:'Replace without a return',requesterId:user.id,ticketId:ticket.id,exceptionReason:'Faulty product, no collection needed',itemLines:[],replacementLines:[{productId:ticket.productId,expected:1}],orderSnapshot:serviceIdentity(db,ticket)};
  if(commit)Object.assign(r,replacementPlan(db,ticket,r,extra));
  r.submittedScope=scopeKey(r);db.requests.push(r);return r;
 };
 const approve=(r,user=manager,extra={})=>{
  approveScope(db,r,user,{at,expectedSnapshot:serviceDecisionSnapshot(r),reason:'Evidence checked',waiverConfirmed:true,...extra});
  r.status='Approved';r.final=true;
 };
 const send=(r,key='S-'+r.id)=>recordShipment(db,r,warehouse,{reference:key,proof:'Dispatch evidence',destination:true,at,dispatchKey:r.id+'/1'});
 const correction=(field,after,extra={},user=cs)=>requestCorrection(db,user,{customerId:t.customerId,field,after,baseVersion:1,reason:'Confirmed on case DEMO-2',source:'Customer confirmation',...extra},at);
 const review=(r,user=admin,extra={})=>reviewProtected(db,user,r,{result:'Approve',stage:r.status,reviewedById:user.id,note:'Verified identity and evidence',...extra},at);
 const link=(ticket,order='1001')=>linkShopifyOrder(db,ticket.id,cs,{customerId:ticket.customerId,storeId:'uk',orderId:'shopify-demo-uk-'+order,lineId:'line-uk-'+order+'-1',baseVersion:ticket.version,sourceVersion:1,confirmed:true,identityConfirmed:true,productConfirmed:true},at);
 return {db,admin,cs,second,manager,head,warehouse,finance,t,c:db.customers[0],newTicket,request,approve,send,correction,review,link};
}
test('MD-01-T01 requester manager cannot decide or dispatch own exception',()=>{
 const f=setup(),r=f.request(f.t,f.manager);
 assert.throws(()=>f.approve(r),/different eligible manager/);
 assert.equal(r.status,'Pending decision');assert(!r.waiver);
 assert.equal(r.history.at(-1).action,'Self-review refused');
 assert.throws(()=>f.send(r),/approved replacement/);
 assert.equal(taskOwnerEligible(f.db,f.manager,{sourceId:r.id,ticketId:f.t.id,sourceType:'request',step:'decision'}),false);
});
test('MD-01-T02 role and session change do not grant independent authority',()=>{
 const f=setup(),r=f.request(f.t,f.manager);f.manager.roles=['super'];
 assert.throws(()=>f.approve(r,{...f.manager}),/different eligible manager/);
 f.manager.personId='P4';f.head.personId='P4';
 assert.throws(()=>f.approve(r,f.head),/different eligible manager/);
 assert(!independentManagers(f.db,f.t,f.manager.id).some(x=>x.id===f.head.id));
});
test('MD-01-T03 executive needs only one eligible approval and no artificial receipt',()=>{
 const f=setup(),r=f.request();routeNoReturn(f.db,f.t,r,f.manager.id,at);f.approve(r);f.send(r);
 assert.equal(r.waiver.actorId,f.manager.id);assert.equal(r.shipment.actorId,f.warehouse.id);
 assert(!f.db.returns.some(x=>x.requestId===r.id));assert.match(resolutionIssue(f.db,f.t.id),/Verify/);
 r.confirmation={requestId:r.id,revision:1};assert.equal(resolutionIssue(f.db,f.t.id),'');
});
test('MD-01-T04 shortage holds the original deadline until independent coverage returns',()=>{
 const f=setup(),r=f.request(f.t,f.manager);f.admin.status=f.head.status='Inactive';r.due='2026-12-30T09:00:00Z';
 assert.equal(routeNoReturn(f.db,f.t,r,'',at),'');assert(r.escalatedAt);assert.equal(r.due,'2026-12-30T09:00:00Z');
 assert.throws(()=>f.send(r),/approved replacement/);f.head.status='Active';routeNoReturn(f.db,f.t,r,f.head.id,at);f.approve(r,f.head);f.send(r);assert.equal(r.waiver.actorId,f.head.id);
});
test('MD-01-T05 later decision on an already decided revision is stale',()=>{
 const f=setup(),r=f.request(),expectedSnapshot=serviceDecisionSnapshot(r);
 f.approve(r);assert.throws(()=>assertServiceDecision(f.db,r,f.head,{expectedSnapshot}),/request changed/);
 assert.equal(r.waiver.actorId,f.manager.id);assert.equal(r.history.filter(h=>h.action==='Approved replacement').length,1);
});
test('MD-02-T01 UK duplicate contacts link to one reservation before and after dispatch',()=>{
 const f=setup();f.link(f.t);const r=f.request(),other=f.newTicket('1001');f.link(other);
 assert.throws(()=>f.request(other),/Existing replacement/);
 for(let i=0;i<2;i++)linkDuplicate(f.db,other,r.id,f.cs,at);
 assert.equal(r.linkedContacts.length,1);f.approve(r);f.send(r);
 assert.throws(()=>f.request(other),/Existing replacement/);
 const duplicate=f.request(other,f.cs,{},false);Object.assign(duplicate,{status:'Approved',final:true,approvedScope:scopeKey(duplicate)});
 assert.match(dispatchIssue(f.db,duplicate),/Existing replacement/);
 assert.equal(f.db.requests.filter(q=>q.shipment).length,1);
});
test('MD-02-T02 a genuine repeat requires proof and fresh acknowledgement of the specific shipment',()=>{
 const f=setup(),r=f.request();f.approve(r);f.send(r);const first=structuredClone(r.shipment);
 const extra={repeatReason:'Defective replacement',priorRequestId:r.id};
 assert.throws(()=>f.request(f.t,f.cs,extra),/evidence/);
 extra.repeatEvidence='Photo 2';const next=f.request(f.t,f.cs,extra);assert.throws(()=>f.approve(next),/Acknowledge/);
 f.approve(next,f.manager,{repeatConfirmed:true});f.send(next);assert.equal(next.shipment.priorShipment,r.shipment.reference);
 assert.deepEqual(first,r.shipment);assert.throws(()=>f.request(f.t,f.cs,extra),/already exists/);
 const exported=demoDataExport(f.db,f.admin,at).datasets.serviceRequests.find(x=>x.id===next.id);
 assert.equal(exported.repeat.proof,'Photo 2');assert.equal(exported.shipment.priorShipment,r.shipment.reference);
});
test('MD-02-T03 two eligible units of four retain separate unit reservations',()=>{
 const f=setup();const o=f.db.v7.orders.find(x=>x.id==='shopify-demo-uk-1002');o.lines[0].quantity=4;
 const a=f.newTicket('#1002','United Kingdom','SKU-2'),b=f.newTicket('1002','United Kingdom','SKU-2');
 a.customerId=b.customerId='CUS-208';f.link(a,'1002');f.link(b,'1002');
 const original=f.request(a),next=f.request(b,f.cs,{repeatReason:'Different purchased unit',repeatEvidence:'Fault B on second unit'});
 assert.deepEqual(original.allocation[0].units,[1]);assert.deepEqual(next.allocation[0].units,[2]);assert.equal(next.allocation[0].purchased,4);
 f.approve(original);f.approve(next,f.manager,{repeatConfirmed:true});f.send(next);f.send(original);assert.notEqual(original.shipment.reference,next.shipment.reference);
});
test('MD-02-T04 competing sends commit once, preserve original and replay by dispatch key',async()=>{
 const f=setup(),r=f.request();f.approve(r);
 const outcomes=await Promise.allSettled(['A','B'].map(key=>Promise.resolve().then(()=>f.send(r,key))));
 assert.deepEqual(outcomes.map(x=>x.status),['fulfilled','rejected']);assert.match(outcomes[1].reason.message,/already used/);
 assert.equal(f.send(r,'A'),r.shipment);assert.equal(r.history.filter(h=>h.action==='Dispatched').length,1);
});
test('MD-02-T05 store isolation and canonical display numbers',()=>{
 const f=setup(),r=f.request();
 const uk=f.newTicket('1001'),us=f.newTicket('1001','United States');us.customerId='CUS-309';
 assert.deepEqual(priorReplacements(f.db,uk),[r]);assert.equal(priorReplacements(f.db,us).length,0);
 const different=f.request(us);f.approve(different,f.head);f.send(different);assert(!r.shipment);
});
test('MD-12-T01 Super Admin cannot check own request under another role, rejection and retry are traceable',()=>{
 const f=setup(),old=f.c.email,r=f.correction('email','amended@example.com',{},f.admin);f.admin.roles.push('steward');
 assert.throws(()=>f.review(r),/different authorised/);assert.equal(f.c.email,old);assert.equal(r.history.at(-1).action,'Refused');
 f.second.roles.push('steward');f.review(r,f.second,{result:'Reject'});assert.equal(r.status,'Rejected');assert.equal(f.c.email,old);
 const retry=f.correction('email','amended@example.com',{},f.admin);assert.notEqual(retry.id,r.id);assert.equal(retry.ownerId,f.second.id);
});
test('MD-12-T02 email and phone are applied once, rechecked for conflicts and historical aliases cannot receive replies',()=>{
 const f=setup(),old=f.c.email;f.link(f.t);const ar=f.request();f.approve(ar);const r=f.correction('email','amended@example.com');f.review(r);
 assert(f.t.shopifyLink.invalidatedAt);assert.throws(()=>f.send(ar),/order or affected item changed/);linkShopifyOrder(f.db,f.t.id,f.cs,{storeId:'uk',orderId:'shopify-demo-uk-1001',lineId:'line-uk-1001-1',sourceVersion:1,customerId:f.c.id,baseVersion:f.t.version,reason:'Same purchase independently rechecked',confirmed:true,identityConfirmed:true,productConfirmed:true},at);f.send(ar);assert(ar.shipment);
 assert.deepEqual(f.c.aliases,[old]);assert.equal(f.c.email,'amended@example.com');assert.throws(()=>f.review(r),/final/);
 const p=f.correction('phone','+44 7700 909912',{baseVersion:2});f.review(p);assert.equal(f.c.phone,'+447700909912');assert.equal(p.before,'+44 7700 900001');
 const collision=f.correction('email','collision@example.com',{baseVersion:3});f.db.customers[1].email='collision@example.com';assert.throws(()=>f.review(collision),/already exists/);
 const db=f.db,flow=new TaskBook(db,{clock:()=>at,actor:()=>f.cs});ar.ownerId=f.warehouse.id;ar.due=at;flow.seed();initEmail(db,at);
 const t=db.tickets.find(x=>x.id==='EMAIL-2');t.workerId=f.cs.id;t.worker=f.cs.name;
 const node=db.categoryNodes.find(n=>n.name==='Dimensions');
 classifyEmailTicket(db,t.id,f.cs,{baseVersion:t.version,queryTypeId:node.queryTypeId,mainCategoryId:node.parentId||node.id,childCategoryId:node.parentId?node.id:'',productId:'SKU-1'},at);
 markEmailReviewed(db,t.id,f.cs,{baseVersion:t.version},at);
 const c=db.customers.find(x=>x.id===t.customerId);
 const item=queueReply(db,t.id,f.cs,{baseVersion:t.version,text:'Answer',finalConfirmed:true},at);
 c.aliases=[item.to];c.email='new@example.com';
 assert.throws(()=>simulateReplyResult(db,item.id,f.cs,'accepted',at),/history only/);
 simulateReplyResult(db,item.id,f.cs,'failed',at);
 assert.throws(()=>queueReply(db,t.id,f.cs,{baseVersion:t.version,text:'New reply',finalConfirmed:true},at),/history only/);
});
test('MD-12-T03 version, activity, approved remedy, refund and independent order verification',()=>{
 for(const mode of ['version','revoked','approved','refund','ok']){
  const f=setup();f.link(f.t);
  const r=f.correction('order','#0900',{ticketId:f.t.id,baseVersion:f.t.version});
  if(mode==='version')f.t.version++;
  if(mode==='revoked')f.admin.status='Inactive';
  if(mode==='approved')f.db.requests.push({ticketId:f.t.id,status:'Approved'});
  if(mode==='refund')f.db.refunds.push({ticketId:f.t.id,status:'Pending'});
  if(mode==='ok'){f.review(r);assert(f.t.shopifyLink.invalidatedAt);assert.equal(f.t.order,'#0900');}
  else{assert.throws(()=>f.review(r));assert.equal(f.t.order,'#1001');assert(!f.t.shopifyLink.invalidatedAt);}
 }
});
test('MD-12-T04 household records require reversible independent linkage. Finance verifies refund reference separately',()=>{
 const f=setup();f.second.roles.push('steward');
 const details={otherId:'CUS-521',customerId:'CUS-520',plan:'Read both histories. Preserve source links.'};
 assert.throws(()=>f.correction('merge','',details,f.admin),/Shared contact/);
 const r=f.correction('merge','',{...details,source:'Verified purchase and identity'},f.admin);
 const count=mergeHistory(f.db,r.customerId).length;f.review(r,f.second);assert(mergeHistory(f.db,r.customerId).length>count);
 const revert=f.correction('undoMerge','',{...details,baseVersion:2},f.admin);f.review(revert,f.second);assert.equal(mergeHistory(f.db,r.customerId).length,count);
 const before=structuredClone(f.db.refunds),p=f.correction('financial','REF-DEMO-2');f.review(p);assert.equal(p.status,'Finance verification');assert(!f.c.financialReference);
 assert.throws(()=>f.review(p,f.admin));f.review(p,f.finance);assert.equal(f.c.financialReference,'REF-DEMO-2');assert.equal(p.financeReviewerId,f.finance.id);assert.deepEqual(f.db.refunds,before);
});
test('MD-12-T05 ordinary notes are recorded without a protected field write',()=>{
 const f=setup(),old=f.c.email;v7Log(f.db,f.t,f.cs,'Internal note','email: unverified@example.com',at);
 assert.equal(f.t.events.at(-1).type,'Internal note');assert.equal(f.c.email,old);assert.equal(f.db.corrections.length,0);
 assert.throws(()=>f.correction('Internal note','unverified@example.com'),/supported protected/);assert.equal(f.c.email,old);
});
