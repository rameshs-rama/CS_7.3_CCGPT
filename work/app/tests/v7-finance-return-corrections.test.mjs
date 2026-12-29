import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import * as fin from '../dist/finance.js';
import {linkShopifyOrder,verifiedShopifyContext,invalidateShopifyLink,initShopify} from '../dist/shopify-v7.js';
import {recordReturnReceipt,requestReturnWaiver,decideReturnWaiver,answerReturnWaiver,waiverDecisionToken,returnBalance} from '../dist/rma-waivers.js';
import {recordCancellation,cancellationDecisionToken} from '../dist/cancellations.js';
import {createDispute,updateDispute} from '../dist/disputes.js';

function checkedSource(db,r){if(!fin.refundLimit(db,r)&&!r.final&&r.status==='Pending decision')fin.verifyRefundSource(db,r,db.users[6],{goods:Math.max(r.goods,1000),shipping:r.goods>99999000?0:100,proof:'Invoice less previously paid external refunds',at});}
const at='2026-12-12T08:00:00.000Z',later='2026-12-12T10:00:00.000Z',due='2026-12-13T08:00:00.000Z';
function fixture(){const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initShopify(db,at);fin.initialiseFinance(db);const t={...db.tickets.find(x=>x.id==='DEMO-104'),id:'CORRECTION-FIN-A',order:'#1001',status:'In progress',version:1,events:[],shopifyLink:null,shopifyHistory:[]};db.tickets.push(t);return {db,t,cs:db.users.find(x=>x.id==='U2'),cm:db.users.find(x=>x.id==='U4'),logistics:db.users.find(x=>x.id==='U6'),finance:db.users.find(x=>x.id==='U7')};}
function link(f,t=f.t){const o=f.db.v7.orders.find(x=>x.id==='shopify-demo-uk-1001');linkShopifyOrder(f.db,t.id,f.cs,{baseVersion:t.version,storeId:'uk',orderId:o.id,sourceVersion:o.version,lineId:o.lines[0].id,customerId:t.customerId,confirmed:true,identityConfirmed:true,productConfirmed:true},at);assert(verifiedShopifyContext(f.db,t).valid);return o;}
function request(f,v={}){return fin.requestRefund(f.db,f.cs,{ticketId:f.t.id,currency:'GBP',goods:100,shipping:0,reason:'Verified order allocation',evidence:'Order total and all refunds checked',approverId:f.cm.id,at,...v});}
function decide(f,r,v={}){checkedSource(f.db,r);return fin.decideRefund(f.db,r,f.cm,{decision:'Approve',checkedBalance:true,note:'Amount, source and currency reviewed',decisionToken:fin.refundDecisionToken(r),at,...v});}
function pay(f,r,v={}){return fin.recordRefundAttempt(f.db,r,f.finance,{amount:100,result:'Succeeded',reference:'PAY-'+r.id,proof:'Verified external provider outcome',at,...v});}
function other(f){const t={...f.t,id:'CORRECTION-FIN-B',order:'1001',events:[]};f.db.tickets.push(t);const q={id:'CORRECTION-SERVICE-B',ticketId:t.id,kind:'Return',revision:1,status:'Approved',final:true};f.db.returns.push({id:'RET-'+q.id,requestId:q.id,ticketId:q.ticketId,items:[{name:'Unit',expected:1,received:1}],condition:'Inspected — acceptable'});f.db.requests.push(q);return {t,q};}

test('FIN-01 source order aliases share the paid ledger and cannot create an independent cap',()=>{
 const f=fixture();link(f);const a=request(f);decide(f,a);pay(f,a);const {t,q}=other(f);
 assert.equal(fin.findOrderRefund(f.db,t).ledgerId,a.ledgerId);
 assert.throws(()=>request(f,{ticketId:t.id,requestId:q.id,goods:25}),/already exists/);
 const b=request(f,{ticketId:t.id,requestId:q.id,goods:25,ledgerId:a.ledgerId,ledgerVersion:fin.refundOrderBalance(f.db,a).version});
 assert.equal(b.ledgerId,a.ledgerId);assert.equal(b.proposedOrderCap,125);decide(f,b);pay(f,b,{amount:25});
 assert.deepEqual(fin.refundOrderBalance(f.db,a),{total:125,paid:125,reserved:0,available:0,allocations:2,version:3});
 assert.equal(a.sourceOrder.orderId,'shopify-demo-uk-1001');assert.equal(a.attempts[0].amount,100);
});
test('FIN-01 shared unknown reservation remains reserved for an alias ticket',()=>{
 const f=fixture();link(f);const a=request(f);decide(f,a);pay(f,a,{result:'Outcome unknown'});const {t,q}=other(f),before=structuredClone(f.db.refunds);
 assert.throws(()=>request(f,{ticketId:t.id,requestId:q.id,goods:25,ledgerId:a.ledgerId,ledgerVersion:fin.refundOrderBalance(f.db,a).version}),/Reconcile/);
 assert.deepEqual(f.db.refunds,before);assert.equal(fin.refundOrderBalance(f.db,a).reserved,100);
});
test('FIN-01 verified binding of a legacy allocation retains paid attempts and its original approval',()=>{
 const f=fixture(),a=request(f);decide(f,a);pay(f,a);const auth=structuredClone(a.authorization),attempts=structuredClone(a.attempts);link(f);const {t,q}=other(f);
 const b=request(f,{ticketId:t.id,requestId:q.id,goods:25,ledgerId:a.ledgerId,ledgerVersion:fin.refundOrderBalance(f.db,a).version});
 assert.equal(b.ledgerId,a.ledgerId);assert.deepEqual(a.authorization,auth);assert.deepEqual(a.attempts,attempts);assert.equal(fin.refundScopeIssue(f.db,a),'');
 assert.equal(f.db.refundLedgers.find(x=>x.id===a.ledgerId).sourceOrder.orderId,'shopify-demo-uk-1001');
});
test('FIN-01 invalidated link cannot split a retained source ledger or erase paid history',()=>{
 const f=fixture();link(f);const a=request(f);decide(f,a);pay(f,a);const before=structuredClone(fin.refundExportRows(f.db,[a]));
 invalidateShopifyLink(f.db,f.t,f.cs,'Protected correction requires new verification',at);f.t.order='#0900';
 assert.throws(()=>request(f),/Reverify/);assert.match(fin.refundScopeIssue(f.db,a),/verified order link/);
 assert.deepEqual(fin.refundExportRows(f.db,[a]),before);assert.equal(fin.refundOrderBalance(f.db,a).paid,100);
});
test('FIN-02 verified GBP source rejects USD before creating a request',()=>{
 const f=fixture();link(f);const before=structuredClone({refunds:f.db.refunds,ledgers:f.db.refundLedgers,next:f.db.next});
 assert.throws(()=>request(f,{currency:'USD'}),/currency: GBP/);
 assert.deepEqual({refunds:f.db.refunds,ledgers:f.db.refundLedgers,next:f.db.next},before);
});
test('FIN-02 source currency is rechecked at approval and payment',()=>{
 const f=fixture(),o=link(f),a=request(f);o.currency='USD';assert.throws(()=>decide(f,a),/currency/);assert.equal(a.status,'Pending decision');o.currency='GBP';decide(f,a);
 o.currency='USD';assert.throws(()=>pay(f,a),/currency/);assert.equal(a.attempts.length,0);
});
test('Verified Shopify order is usable for a blank manual order field without fabricating its amount',()=>{
 const f=fixture();f.t.order='';link(f);const a=request(f);assert.equal(a.order,'#1001');assert.equal(a.sourceOrder.orderId,'shopify-demo-uk-1001');assert.equal(a.proposedOrderCap,100);assert.equal(f.t.order,'');
});
test('FIN-04 allocation sum rejects overflowing valid components without partial mutation',()=>{
 const f=fixture(),before=structuredClone({refunds:f.db.refunds,ledgers:f.db.refundLedgers,next:f.db.next});
 assert.throws(()=>request(f,{goods:100000000,shipping:.01}),/combined refund/);
 assert.deepEqual({refunds:f.db.refunds,ledgers:f.db.refundLedgers,next:f.db.next},before);
});
test('FIN-04 aggregate order sum rejects overflow before adding another allocation',()=>{
 const f=fixture(),a=request(f,{goods:100000000});decide(f,a);const {t,q}=other(f),before=structuredClone({refunds:f.db.refunds,ledgers:f.db.refundLedgers,next:f.db.next});
 assert.throws(()=>request(f,{ticketId:t.id,requestId:q.id,goods:.01,ledgerId:a.ledgerId,ledgerVersion:fin.refundOrderBalance(f.db,a).version}),/combined refund/);
 assert.deepEqual({refunds:f.db.refunds,ledgers:f.db.refundLedgers,next:f.db.next},before);
});
test('FIN-04 revision rejects aggregate overflow while preserving the existing approval',()=>{
 const f=fixture(),a=request(f);decide(f,a);const before=structuredClone(a);
 assert.throws(()=>fin.reviseRefund(f.db,a,f.cs,{goods:100000000,shipping:.01,baseVersion:a.version,reason:'Revision',evidence:'Checked order',approverId:f.cm.id,at}),/combined refund/);assert.deepEqual(a,before);
});
test('FIN-06 approval validates eligible Finance handoff before mutating an injected missing-owner state',()=>{
 const f=fixture(),a=request(f);checkedSource(f.db,a);f.db.users.filter(u=>u.roles.some(r=>['super','finance'].includes(r))).forEach(u=>u.status='Inactive');const before=structuredClone(a),l=structuredClone(f.db.refundLedgers);
 assert.throws(()=>decide(f,a),/eligible Finance owner/);assert.deepEqual(a,before);assert.deepEqual(f.db.refundLedgers,l);
});
test('FIN-05 timely external evidence recorded late corrects SLA while retaining the entry timestamp',()=>{
 const f=fixture(),d=createDispute(f.db,f.finance,{ticketId:f.t.id,externalReference:'DIS-CORRECT',provider:'Demo bank',providerDeadline:'2026-12-12T09:00:00Z',ownerId:f.finance.id,nextCheck:'2026-12-12T08:30:00Z',notes:'Evidence requested',proof:'Provider case',at});
 const task=f.db.tasks.find(t=>t.sourceId===d.id);new TaskBook(f.db,{clock:()=>later,actor:()=>f.finance}).check();assert(task.firstMissedAt);
 updateDispute(f.db,d.id,f.finance,{expectedVersion:d.version,result:'Evidence actually submitted',proof:'External receipt',notes:'Actually submitted before deadline',occurredAt:'2026-12-12T08:50:00Z',nextCheck:'2026-12-12T11:00:00Z',at:later});
 assert.equal(Date.parse(task.completedAt),Date.parse('2026-12-12T08:50:00.000Z'));assert.equal(task.completionRecordedAt,later);assert.equal(task.firstMissedAt,null);assert.equal(task.ownerAtFirstMiss,null);assert(task.history.some(x=>x.action==='Provisional missed deadline corrected'));
 assert.equal(d.history.at(-1).recordedAt,later);assert.equal(d.history.at(-1).occurredAt,task.completedAt);
});
test('FIN-05 invalid pre-registration event fails before changing dispute history',()=>{
 const f=fixture(),d=createDispute(f.db,f.finance,{ticketId:f.t.id,externalReference:'DIS-INVALID',provider:'Demo bank',providerDeadline:'2026-12-12T09:00:00Z',ownerId:f.finance.id,nextCheck:'2026-12-12T08:30:00Z',notes:'Evidence requested',proof:'Provider case',at}),before=structuredClone(d);
 assert.throws(()=>updateDispute(f.db,d.id,f.finance,{expectedVersion:d.version,result:'Evidence actually submitted',proof:'External receipt',notes:'Event before registration',occurredAt:'2026-12-12T07:00:00Z',nextCheck:'2026-12-12T11:00:00Z',at:later}),/earlier than/);assert.deepEqual(d,before);
});
test('RR-F01 receipt requires both ticket and warehouse authority; denied action leaves receipt history unchanged',()=>{
 const f=fixture(),r=f.db.returns.find(x=>x.id==='RET-104');r.warehouse='France';const t=f.db.tickets.find(x=>x.id===r.ticketId);t.status='Waiting for return';f.logistics.scope='United Kingdom';const before=structuredClone(r),v={quantities:r.items.map(i=>i.expected),condition:'Inspected — acceptable',proof:'Warehouse receipt',receivedAt:at,at};
 assert.throws(()=>recordReturnReceipt(f.db,r,f.logistics,v),/RMA warehouse/);assert.deepEqual(r,before);f.logistics.scope='France';assert.throws(()=>recordReturnReceipt(f.db,r,f.logistics,v),/country scope/);assert.deepEqual(r,before);
 f.logistics.scope='All warehouses';recordReturnReceipt(f.db,r,f.logistics,v);assert(r.items.every(i=>i.received===i.expected));assert.equal(r.receiptHistory.at(-1).actorId,f.logistics.id);
});
test('RR-F02 displayed waiver token is invalid after changed customer information, preserving physical receipts',()=>{
 const f=fixture(),r=f.db.returns.find(x=>x.id==='RET-104'),items=structuredClone(r.items),w=requestReturnWaiver(f.db,r,f.cs,{id:'WV-CORRECT',lines:returnBalance(r).map(i=>({lineId:i.lineId,quantity:i.remaining})),reason:'Collection exception',evidence:'Customer evidence',ownerId:f.cm.id,dueAt:due,at}),token=waiverDecisionToken(w);
 decideReturnWaiver(f.db,r,w,f.cm,{result:'Need information',note:'Please confirm',decisionToken:token,at});answerReturnWaiver(f.db,r,w,f.cs,{note:'Customer changed explanation',ownerId:f.cm.id,dueAt:due,at});const before=structuredClone(w);
 assert.throws(()=>decideReturnWaiver(f.db,r,w,f.cm,{result:'Approve',note:'Old review',confirmed:true,decisionToken:token,at}),/information changed/);assert.deepEqual(w,before);
 decideReturnWaiver(f.db,r,w,f.cm,{result:'Approve',note:'Current evidence reviewed',confirmed:true,decisionToken:waiverDecisionToken(w),at});assert.equal(w.status,'Approved');assert.deepEqual(r.items,items);
});
test('FIN-03 displayed cancellation token prevents stale stop evidence replacing dispatch evidence',()=>{
 const f=fixture(),r=f.db.requests.find(x=>x.id==='AR-520');Object.assign(r,{status:'Approved',final:true});const token=cancellationDecisionToken(r),base={refundTreatment:'No refund due',proof:'External checks',at};
 recordCancellation(f.db,r,f.logistics,{...base,stop:'Already dispatched',cancel:'Unconfirmed',decisionToken:token});const before=structuredClone(r);
 assert.throws(()=>recordCancellation(f.db,r,f.logistics,{...base,stop:'Stopped before dispatch',cancel:'Confirmed cancelled',decisionToken:token}),/checks changed/);assert.deepEqual(r,before);
 recordCancellation(f.db,r,f.logistics,{...base,stop:'Already dispatched',cancel:'Unconfirmed',decisionToken:cancellationDecisionToken(r)});assert.equal(r.executionHistory.length,2);
});
