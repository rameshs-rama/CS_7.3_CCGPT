import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {initialiseFinance} from '../dist/finance.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initShopify,linkShopifyOrder,refreshShopify} from '../dist/shopify-v7.js';
import {initReviews,reviewEligibility,queueReview,simulateReviewResult,pauseReopenedReviews,recordReviewPreference,recordStopCheck,skipHeldReview,STOP_RESULTS} from '../dist/reviews-v7.js';
import {resolutionIssue} from '../dist/replacements.js';
import {taskOwnerEligible} from '../dist/workflow-access.js';
const time=h=>new Date(Date.parse('2026-12-24T08:00:00Z')+h*3600000).toISOString();
function sample(age='old'){
 const db=seed(),at=time(0);initialiseCatalog(db);initialiseOperations(db,at);initialiseFinance(db);prepareV7(db,at);initShopify(db,at);initReviews(db,at);
 const user=id=>db.users.find(x=>x.id===id),cs=user('U2'),admin=user('U1'),t=db.tickets.find(x=>x.id==='V7-RESOLVED'),c=db.customers.find(x=>x.id===t.customerId);
 const o=db.v7.orders.find(x=>x.name===(age==='old'?'#0900':'#1001')&&x.storeId==='uk');
 linkShopifyOrder(db,t.id,cs,{storeId:'uk',orderId:o.id,lineId:o.lines[0].id,baseVersion:t.version,sourceVersion:o.version,customerId:c.id,confirmed:true,identityConfirmed:true,productConfirmed:true},at);
 const queue=(type='product',target=t,storeId='uk')=>queueReview(db,target.id,cs,{baseVersion:target.version,type,storeId},at);
 const refresh=(mode,h)=>refreshShopify(db,admin,'uk',mode,time(h));
 const pref=(flag=true,storeId='all',h=1)=>recordReviewPreference(db,t.id,cs,{baseVersion:c.reviewPreferenceVersion||0,customerVersion:c.version||0,reviewOptOut:flag,storeId,reason:'Recorded customer instruction'},time(h));
 const outcome=(r,status='submitted',h=0)=>simulateReviewResult(db,r.id,cs,status,time(h));
 const check=(r,extra={},u=cs,h=2)=>recordStopCheck(db,r.id,u,{taskId:r.stopCheck.taskId,ownerId:r.stopCheck.ownerId,confirmed:true,evidence:'Queue checked in demo, no pending reminders',outcome:STOP_RESULTS[0],...extra},time(h));
 const service=()=>resolutionIssue(db,t.id,db.tasks.filter(x=>x.ticketId===t.id&&x.status==='open'));
 return {db,user,cs,t,c,o,queue,refresh,pref,outcome,check,service};
}
test('BR09 access reduction blocks new requests while keeping service closure and purchase evidence',()=>{
 const f=sample(),link=structuredClone(f.t.shopifyLink);
 f.refresh('history-limited',1);assert.throws(()=>f.queue(),/history/);assert.deepEqual(f.t.shopifyLink,link);assert.equal(f.service(),'');
 f.refresh('ready',2);assert(!reviewEligibility(f.db,f.t.id,f.cs,'product').eligible);
 f.refresh('history-all',3);assert(reviewEligibility(f.db,f.t.id,f.cs,'product').eligible);
});
test('BR09 live demo recheck holds local order and restores eligibility without sending',()=>{
 const f=sample(),r=f.queue();f.refresh('history-limited',1);pauseReopenedReviews(f.db,time(1));assert.match(r.reviewHold,/history/);
 assert.throws(()=>f.outcome(r,'submitted',2),/history/);assert(!r.submittedAt);assert.equal(f.service(),'');
 f.refresh('history-all',3);pauseReopenedReviews(f.db,time(3));assert.equal(r.reviewHold,'');assert(!r.submittedAt);
 f.outcome(r,'submitted',4);assert.equal(r.submittedAt,time(4));assert.throws(()=>f.queue(),/already exists/);
});
test('BR09 ageing out at dispatch and 60-day boundary',()=>{
 const f=sample('recent');f.o.createdAt=time(-60*24);
 f.refresh('history-limited',0);const r=f.queue();assert.throws(()=>simulateReviewResult(f.db,r.id,f.cs,'submitted',time(1/3600000)),/history/);
 assert(!r.submittedAt);assert.equal(f.t.status,'Resolved');
});
test('BR09 held invitations skipped manually or at cutoff with reason, never sent silently',()=>{
 for(const manual of [true,false]){
  const f=sample(),r=f.queue();f.refresh('history-limited',1);
  if(manual)skipHeldReview(f.db,r.id,f.cs,time(2));else pauseReopenedReviews(f.db,time(24));
  assert.equal(r.status,'Skipped');assert.match(r.reviewHold,/history/);assert(!r.submittedAt);
  f.refresh('history-all',25);assert.throws(()=>f.outcome(r,'submitted',25),/current state/);
 }
});
test('BR09 refetch uncovers returned, refunded, cancelled or unfulfilled products before dispatch',()=>{
 for(const update of [f=>f.o.returned=true,f=>f.o.lines[0].returned=true,f=>f.o.lines[0].refunded=true,f=>f.o.cancelled=true,f=>f.o.fulfillmentStatus='Unfulfilled',f=>f.o.fulfilledAt=time(4)]){
  const f=sample(),r=f.queue();update(f);assert.throws(()=>f.outcome(r,'submitted',2));assert(!r.submittedAt);
 }
});
test('BR12 archived market stops store and product preparation and dispatch',()=>{
 for(const type of ['store','product']){
  const f=sample(),r=f.queue(type);f.db.masters.Countries.find(x=>x.name===f.t.country).active=false;
  assert.match(reviewEligibility(f.db,f.t.id,f.cs,type).reason,/archived/);assert.throws(()=>f.outcome(r),/archived/);assert(!r.submittedAt);
 }
});
test('BR10 opt-out blocks late reactivation and remains separate from service closure',()=>{
 for(const type of ['store','product']){
  const f=sample(),r=f.queue(type);f.outcome(r,'unknown');f.pref();
  assert.equal(r.stopCheck.status,'Open');assert.equal(f.service(),'');assert(!f.c.emailOptOut);
  const task=f.db.tasks.find(x=>x.id===r.stopCheck.taskId);assert.equal(task.ownerId,'U2');assert.equal(task.dueAt,time(5));
  for(const id of ['U6','U7'])assert.equal(taskOwnerEligible(f.db,f.user(id),task),false);
  assert.throws(()=>f.check(r,{confirmed:false}),/Confirm future/);assert.throws(()=>f.check(r,{evidence:' '}),/evidence/);
  f.outcome(r,'submitted',2);const n=r.history.length;f.outcome(r,'submitted',2);assert.equal(r.history.length,n);assert(r.vendorCheckRequired);
  assert(f.c.reviewOptOut);assert.equal(task.status,'open');assert.throws(()=>f.queue(type),/opted out/);
  f.check(r,{outcome:STOP_RESULTS[1]});assert.equal(task.status,'completed');assert.equal(r.stopCheck.status,'Confirmed');assert(f.c.reviewOptOut);
  assert.equal(r.vendorCheckRequired,false);assert.match(r.stopCheck.outcome,/Already sent/);assert(!r.deliveredAt);
  assert.throws(()=>f.check(r),/changed/);
 }
});
test('BR10 late acceptance reopens the suppression check once, retaining prior evidence',()=>{
 const f=sample(),r=f.queue();f.outcome(r,'unknown');f.pref();f.check(r);assert(r.vendorCheckRequired);assert.equal(r.stopCheck.status,'Confirmed');
 const old=structuredClone(r.stopCheck);
 f.outcome(r,'submitted',3);assert(r.vendorCheckRequired);assert.equal(r.stopCheck.status,'Open');assert(f.c.reviewOptOut);assert.deepEqual(r.previousStopChecks,[old]);assert.equal(f.db.tasks.length,2);
 assert.equal(f.db.tasks[0].status,'completed');assert.equal(f.db.tasks[1].status,'open');
 f.outcome(r,'submitted',3);assert.equal(f.db.tasks.length,2);f.check(r,{},f.cs,4);assert.equal(r.stopCheck.status,'Confirmed');assert(!r.vendorCheckRequired);assert(f.c.reviewOptOut);
});
test('V73 verified prior provider event does not invalidate later evidence, wrong invitation or future time rejected',()=>{
 const f=sample(),r=f.queue();f.outcome(r,'unknown');f.pref();f.check(r);
 const payload={invitationId:r.id,occurredAt:time(1),result:'submitted'};
 assert.throws(()=>f.outcome(r,{...payload,invitationId:'other'},3),/ID/);
 assert.throws(()=>f.outcome(r,{...payload,occurredAt:time(4)},3),/event time/);
 f.outcome(r,payload,3);assert.equal(r.stopCheck.status,'Confirmed');assert(!r.vendorCheckRequired);assert.equal(f.db.tasks.length,1);assert.equal(r.providerResultAt,time(1));
});
test('BR10 priority escalation retains scope, staff identity, overdue evidence and original date',()=>{
 const f=sample(),r=f.queue();f.outcome(r);f.pref();const check=r.stopCheck;
 assert.throws(()=>f.check(r,{},f.user('U3')),/assigned reviewer/);
 assert.throws(()=>f.check(r,{},f.user('U6')),/permission/);
 const due=check.dueAt;f.check(r,{outcome:STOP_RESULTS[2],confirmed:false},f.cs,6);
 assert.equal(check.status,'Escalated');assert.equal(check.dueAt,due);assert.equal(check.ownerId,'U5');
 assert.equal(f.db.tasks[0].firstMissedAt,due);assert.equal(f.db.tasks[0].ownerAtFirstMiss,'U2');
 assert.throws(()=>f.check(r,{ownerId:f.cs.id},f.cs,7),/changed/);f.check(r,{},f.user('U5'),7);
 assert.equal(check.actorId,'U5');assert.equal(check.status,'Confirmed');
});
test('BR10 customer scope controls local store and product invitations across active stores',()=>{
 const f=sample(),s=f.queue('store'),p=f.queue('product');
 const other={...f.t,id:'OTHER',storeId:'us',country:'United States',shopifyLink:null,events:[]};f.db.tickets.push(other);
 const x=f.queue('store',other,'us');f.pref(true,'uk');assert(!f.c.reviewOptOut);
 assert.deepEqual([s.status,p.status,x.status],['Paused for customer preference','Paused for customer preference','Queued locally']);
 f.pref(true,'all');assert.equal(x.status,'Paused for customer preference');assert.throws(()=>f.pref(false,'uk'),/Phoenix-wide/);
 assert.equal(f.c.reviewOptOut,true);
});
test('BR10 follow-up retains changed assignee across due-date guards and escalation',()=>{
 const f=sample(),r=f.queue();f.outcome(r);f.pref();
 const flow=new TaskBook(f.db,{clock:()=>time(1),actor:()=>f.cs}),task=flow.get(r.stopCheck.taskId);
 const change={ownerId:'U3',dueAt:time(6),reason:'Shift handover'};
 assert.throws(()=>flow.revise(task,change),/opt-out deadline/);assert.equal(task.ownerId,'U2');
 flow.revise(task,{...change,dueAt:time(3)});assert.equal(r.stopCheck.ownerId,'U3');assert.equal(r.stopCheck.dueAt,time(3));
 assert.throws(()=>f.check(r,{ownerId:'U2'}),/changed/);f.check(r,{},f.user('U3'));assert.equal(task.status,'completed');
 f.t.status='Open';pauseReopenedReviews(f.db,time(4));assert.equal(r.vendorCheckRequired,false);
});
test('BR10 re-permission does not bypass pending stop evidence or revive paused requests',()=>{
 const f=sample(),r=f.queue(),s=f.queue('store');f.outcome(r);f.pref();f.pref(false,'all',2);
 assert(!f.c.reviewOptOut);assert.throws(()=>f.queue(),/provider opt-out/);assert.equal(s.status,'Paused for customer preference');
 f.check(r);assert.throws(()=>f.queue('store'),/already exists/);
});
