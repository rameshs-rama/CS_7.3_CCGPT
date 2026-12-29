import test from 'node:test';
import assert from 'node:assert/strict';
import {initReviews,reviewEligibility,queueReview,simulateReviewResult,pauseReopenedReviews,cancelLocalReview} from '../dist/reviews-v7.js';
import {BRAND,STORES} from '../dist/v7-config.js';
const at='2026-12-10T12:00:00Z';
function fixture(){
 const u={id:'U1',name:'Demo CS',status:'Active',scope:'United Kingdom',roles:['cs']};
 const t={id:'T1',customerId:'C1',country:'United Kingdom',storeId:'uk',status:'Resolved',version:1,events:[]};
 const c={id:'C1',name:'Demo customer',email:'customer@example.invalid'};
 const db={users:[u],roles:[{id:'cs',grants:['read','reviewSend']}],tickets:[t],customers:[c],requests:[],returns:[],refunds:[],disputes:[],tasks:[],v7:{audit:[]}};
 initReviews(db,at);return {db,u,t,c};
}
function product(f){const domain=STORES.find(s=>s.id==='uk').domain;const o={id:'O1',storeId:'uk',sourceDomain:domain,name:'#1001',version:1,customer:{id:'SC1',portalCustomerId:'C1',email:f.c.email},fulfilledAt:'2026-12-08T12:00:00Z',lines:[{id:'L1',productId:'P1',portalProductId:'SKU1',handle:'demo-filter',eligible:true,brand:BRAND}]};f.db.v7.shops=[{id:'uk',domain,status:'Ready'}];f.db.v7.orders=[o];f.t.shopifyLink={storeId:'uk',sourceDomain:domain,orderId:o.id,lineId:'L1',productId:'P1',portalProductId:'SKU1',handle:'demo-filter',portalCustomerId:'C1',sourceCustomerId:'SC1',sourceVersion:1,verifiedAt:at};return o;}
const queue=(f,type='store')=>queueReview(f.db,f.t.id,f.u,{type,storeId:'uk',baseVersion:f.t.version},at);

test('store invitation queues without product purchase and remains optional, non-navigable and auditable',()=>{
 const f=fixture(),r=queue(f);assert.equal(r.status,'Queued locally');assert.equal(r.targetUrl,null);assert.equal(r.linkSetupRequired,true);assert.equal(r.channel,'Portal email invitation (demo)');assert.equal(f.t.status,'Resolved');assert.equal(f.db.tasks.length,0);assert.equal(f.db.v7.audit.length,1);assert.equal(f.t.version,2);
 simulateReviewResult(f.db,r.id,f.u,'submitted',at);assert.equal(r.status,'Invitation recorded (demo)');assert.equal(r.providerSubmissionSupported,false);assert.match(r.deliveryStatus,/not confirmed/);assert(!r.deliveredAt);
});
test('Closed tickets are eligible; open or unclassified tickets are not',()=>{
 const f=fixture();f.t.status='Closed';assert(reviewEligibility(f.db,f.t.id,f.u).eligible);for(const status of ['Open','In progress','Waiting for customer']){f.t.status=status;assert(!reviewEligibility(f.db,f.t.id,f.u).eligible);}f.t.status='Resolved';f.t.categoryId='CAT-15';assert.match(reviewEligibility(f.db,f.t.id,f.u).reason,/Classify/);
});
test('live role, read grant, active state and market permission revalidated before save',()=>{
 for(const change of [f=>f.u.status='Inactive',f=>f.u.scope='France',f=>f.db.roles[0].grants=['read'],f=>f.db.roles[0].grants=['reviewSend']]){const f=fixture();const staleUser=structuredClone(f.u);change(f);assert.throws(()=>queueReview(f.db,'T1',staleUser,{storeId:'uk',baseVersion:1},at),/permission/);assert.equal(f.db.v7.reviews.length,0);}
});
test('stale ticket version or wrong store rejected without audit or state mutation',()=>{
 for(const v of [{baseVersion:0,storeId:'uk'},{baseVersion:1,storeId:'us'}]){const f=fixture();assert.throws(()=>queueReview(f.db,'T1',f.u,v,at),/changed|store/);assert.equal(f.db.v7.reviews.length,0);assert.equal(f.db.v7.audit.length,0);}
 const f=fixture();f.t.storeId='missing';assert.match(reviewEligibility(f.db,'T1',f.u).reason,/store and market/);
});
test('opt-out, invalid email and provider suppression cannot be overridden by values',()=>{
 for(const flag of ['reviewOptOut','emailOptOut','unsubscribed','reviewBlocked']){const f=fixture();f.c[flag]=true;assert.throws(()=>queueReview(f.db,'T1',f.u,{baseVersion:1,storeId:'uk',override:true},at),/opted out|blocked/);}
 const f=fixture();f.c.email='invalid';assert.match(reviewEligibility(f.db,'T1',f.u).reason,/email/);f.c.email='customer@example.invalid';f.db.v7.reviewSuppressions.push({storeId:'uk',email:' CUSTOMER@example.invalid ',reason:'Customer unsubscribed'});assert.match(reviewEligibility(f.db,'T1',f.u).reason,/unsubscribed/);
});
test('outstanding requests, return, refund, follow-up and dispute each block despite terminal ticket status',()=>{
 const changes=[f=>f.db.requests.push({id:'R1',ticketId:'T1',final:false}),f=>f.db.returns.push({id:'RET1',ticketId:'T1',items:[{expected:1,received:0}]}),f=>f.db.refunds.push({id:'RF1',ticketId:'T1',goods:10,shipping:0,paid:0}),f=>f.db.tasks.push({ticketId:'T1',status:'open'}),f=>f.db.disputes.push({ticketId:'T1',status:'Submitted; awaiting decision'})];
 for(const change of changes){const f=fixture();change(f);assert(!reviewEligibility(f.db,'T1',f.u).eligible);assert.throws(()=>queue(f));}
});
test('same store/customer/target duplicate blocked across tickets and while unknown',()=>{
 const f=fixture(),r=queue(f);const t2={...f.t,id:'T2',events:[]};f.db.tickets.push(t2);assert.throws(()=>queueReview(f.db,'T2',f.u,{baseVersion:t2.version,storeId:'uk'},at),/already exists/);
 simulateReviewResult(f.db,r.id,f.u,'unknown',at);assert.equal(r.status,'Submission outcome unknown');assert(r.vendorCheckRequired);assert.throws(()=>queue(f),/already exists/);assert.throws(()=>cancelLocalReview(f.db,r.id,f.u,at),/Only an unsent/);
 simulateReviewResult(f.db,r.id,f.u,'submitted',at);assert.equal(r.status,'Invitation recorded (demo)');assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'failed',at),/current state/);
});
test('product request requires current verified genuine order/customer/product match',()=>{
 const f=fixture();assert(!reviewEligibility(f.db,'T1',f.u,'product').eligible);const o=product(f);assert(reviewEligibility(f.db,'T1',f.u,'product').eligible);
 for(const change of [g=>g.t.shopifyLink.verifiedAt='',g=>g.t.shopifyLink.sourceVersion=0,g=>g.db.v7.orders[0].customer.portalCustomerId='OTHER',g=>g.db.v7.orders[0].customer.email='other@example.invalid',g=>g.t.shopifyLink.productId='OTHER',g=>g.db.v7.orders[0].fulfilledAt='',g=>g.db.v7.orders[0].lines[0].eligible=false]){const g=fixture();product(g);change(g);assert(!reviewEligibility(g.db,'T1',g.u,'product').eligible);}
 const r=queue(f,'product');assert.equal(r.orderId,o.id);simulateReviewResult(f.db,r.id,f.u,'submitted',at);assert.equal(r.status,'Submitted to Judge.me (demo)');assert.match(r.deliveryStatus,/not confirmed/);
});
test('same product on different genuine order remains separately eligible, exact order duplicate blocked',()=>{
 const f=fixture(),o=product(f);queue(f,'product');assert.throws(()=>queue(f,'product'),/already exists/);
 const o2=structuredClone(o);o2.id='O2';f.db.v7.orders.push(o2);const t2={...f.t,id:'T2',shopifyLink:{...f.t.shopifyLink,orderId:'O2'},events:[]};f.db.tickets.push(t2);assert(reviewEligibility(f.db,'T2',f.u,'product').eligible);
});
test('changed contact or source order version after queue blocks simulated dispatch',()=>{
 const f=fixture();product(f);const r=queue(f,'product');f.db.v7.orders[0].version++;assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'submitted',at),/Verify/);assert.equal(r.status,'Queued locally');
 const g=fixture(),s=queue(g);g.c.email='changed@example.invalid';assert.throws(()=>simulateReviewResult(g.db,s.id,g.u,'submitted',at),/changed/);g.c.reviewOptOut=true;assert.throws(()=>simulateReviewResult(g.db,s.id,g.u,'submitted',at),/opted out/);
});
test('source outage, redaction, wrong domain or excluded brand blocks product queue and dispatch',()=>{
 const changes=[f=>f.db.v7.shops[0].status='Unavailable',f=>f.db.v7.orders[0].customerDataStatus='Redacted',f=>f.db.v7.orders[0].sourceDomain='wrong.example.invalid',f=>f.db.v7.orders[0].lines[0].brand='RAMA',f=>f.db.v7.orders[0].lines[0].eligible=undefined,f=>f.t.shopifyLink.portalProductId='OTHER'];
 for(const change of changes){const f=fixture();product(f);const r=queue(f,'product');change(f);assert(!reviewEligibility(f.db,'T1',f.u,'product').eligible);assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'submitted',at));assert.equal(r.status,'Queued locally');}
});
test('reopen pauses local only; submitted and unknown history retained with vendor-check flag',()=>{
 for(const result of [null,'submitted','unknown']){const f=fixture(),r=queue(f);if(result)simulateReviewResult(f.db,r.id,f.u,result,at);const before=r.status;f.t.status='Open';pauseReopenedReviews(f.db,at);assert.equal(r.status,result?before:'Paused after reopen');if(result){assert(r.vendorCheckRequired);assert.throws(()=>cancelLocalReview(f.db,r.id,f.u,at),/Only an unsent/);}else{assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'submitted',at),/current state/);cancelLocalReview(f.db,r.id,f.u,at);assert.equal(r.status,'Cancelled locally');}const n=r.history.length;pauseReopenedReviews(f.db,at);assert.equal(r.history.length,n);}
});
test('re-resolving does not silently reactivate paused invitation; explicit cancel and new queue',()=>{
 const f=fixture(),r=queue(f);f.t.status='Open';pauseReopenedReviews(f.db,at);f.t.status='Resolved';pauseReopenedReviews(f.db,at);assert.equal(r.status,'Paused after reopen');assert.throws(()=>queue(f),/already exists/);cancelLocalReview(f.db,r.id,f.u,at);assert.equal(queue(f).status,'Queued locally');
});
test('confirmed simulated failure releases duplicate reservation; no delivery or arbitrary state allowed',()=>{
 const f=fixture(),r=queue(f);assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'Delivered',at),/Delivery/);simulateReviewResult(f.db,r.id,f.u,'failed',at);assert.equal(r.status,'Failed');assert.equal(queue(f).status,'Queued locally');assert.equal(r.history.length,2);
});
test('future fulfilment is rejected and initialization is idempotent',()=>{
 const f=fixture(),o=product(f);o.fulfilledAt='2027-01-01T00:00:00Z';assert.throws(()=>queue(f,'product'),/future/);const g=fixture(),r=queue(g);initReviews(g.db,at);assert.equal(g.db.v7.reviews.length,1);assert.equal(g.db.v7.reviews[0],r);
});
test('rating, satisfaction and complaint outcome have no effect on invitation eligibility',()=>{
 for(const rating of [1,2,5]){const f=fixture();Object.assign(f.t,{rating,csat:rating,type:'Complaint',resolution:'Refund refused'});assert(reviewEligibility(f.db,'T1',f.u).eligible);}
});
test('terminal ticket with incoming email attention cannot queue or submit an invitation',()=>{
 const changes=[f=>f.t.email={needsReview:true},f=>f.t.email={unread:1},f=>f.t.email={replyAttention:true},f=>f.db.v7.messages=[{ticketId:'T1',direction:'inbound',state:'Linked',unread:true}]];
 for(const change of changes){const f=fixture();f.t.status='Closed';const r=queue(f);change(f);assert.match(reviewEligibility(f.db,'T1',f.u).reason,/Review the new customer reply/);assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'submitted',at),/new customer reply/);pauseReopenedReviews(f.db,at);assert.equal(r.status,'Paused for customer reply');assert.equal(f.t.status,'Closed');assert.match(r.history.at(-1).text,/customer reply needs review/);f.t.email={};f.db.v7.messages=[];pauseReopenedReviews(f.db,at);assert.equal(r.status,'Paused for customer reply');cancelLocalReview(f.db,r.id,f.u,at);assert.equal(queue(f).status,'Queued locally');}
});
test('new inbound attention after submitted invitation requires provider check without claiming reopening',()=>{
 const f=fixture(),r=queue(f);simulateReviewResult(f.db,r.id,f.u,'submitted',at);f.t.email={replyAttention:true};pauseReopenedReviews(f.db,at);assert.equal(r.status,'Invitation recorded (demo)');assert(r.vendorCheckRequired);assert.match(r.history.at(-1).text,/customer reply needs review/);assert.doesNotMatch(r.history.at(-1).text,/ticket reopened/);assert.throws(()=>cancelLocalReview(f.db,r.id,f.u,at),/Only an unsent/);
});
test('reviewed inbound, outbound and exception messages do not falsely block invitations',()=>{
 const f=fixture();f.db.v7.messages=[{ticketId:'T1',direction:'inbound',state:'Linked',unread:false,needsReview:true},{ticketId:'T1',direction:'outbound',unread:true},{ticketId:'T1',direction:'inbound',state:'Exception',unread:true},{ticketId:'OTHER',direction:'inbound',unread:true}];assert(reviewEligibility(f.db,'T1',f.u).eligible);
});
