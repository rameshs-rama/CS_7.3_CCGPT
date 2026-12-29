import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {linkShopifyOrder,initShopify,refreshShopify} from '../dist/shopify-v7.js';
import {recordCancellation} from '../dist/cancellations.js';
import * as fin from '../dist/finance.js';
const at='2026-12-28T10:00:00Z',later='2026-12-28T11:00:00Z';
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initShopify(db,at);fin.initialiseFinance(db);
 const [admin,cs,,manager,,logistics,finance]=db.users;
 const sale=db.v7.orders.find(o=>o.id==='shopify-demo-uk-1001');
 function ticket(order='#1001',country='United Kingdom'){
  const t={...db.tickets.find(t=>t.id==='DEMO-104'),id:'CASE-'+db.tickets.length,order,country,status:'In progress',events:[],productId:'SKU-1',version:1,shopifyLink:null,shopifyHistory:[]};
  db.tickets.push(t);return t;
 }
 const link=t=>linkShopifyOrder(db,t.id,cs,{baseVersion:t.version,storeId:'uk',orderId:sale.id,sourceVersion:sale.version,lineId:sale.lines[0].id,customerId:t.customerId,confirmed:true,identityConfirmed:true,productConfirmed:true},at);
 const request=(t,args={})=>fin.requestRefund(db,cs,{ticketId:t.id,goods:25,shipping:0,currency:'GBP',reason:'Replacement payment',evidence:'Receipt',approverId:manager.id,at,...args});
 const verify=(r,goods=399)=>fin.verifyRefundSource(db,r,finance,{goods,shipping:0,proof:'Invoice',at});
 const approve=(r,extra={})=>fin.decideRefund(db,r,manager,{note:'Verified',decision:'Approve',decisionToken:fin.refundDecisionToken(r),checkedBalance:true,at,...extra});
 const pay=(r,extra={})=>fin.recordRefundAttempt(db,r,finance,{reference:'T-'+r.id,amount:r.goods,result:'Succeeded',proof:'Provider receipt',at:later,...extra});
 function service(t,kind,condition='Return first, then replace'){
  const q={id:'SERVICE-'+db.requests.length,kind,condition,ticketId:t.id,revision:1,status:'Approved',final:true,itemLines:[{productId:'SKU-1',lineId:'ALPHA',expected:1}]};
  db.requests.push(q);return q;
 }
 return {db,admin,sale,logistics,ticket,link,request,verify,approve,pay,service};
}
for(const alias of ['1001','#1001','  #1001  ']){
 test('V74 UAT-01 manual payment blocked across tickets for '+JSON.stringify(alias),()=>{
  const f=fixture(),first=f.ticket();f.link(first);const second=f.ticket(alias);
  const baseline=structuredClone({refunds:f.db.refunds,ledgers:f.db.refundLedgers,next:f.db.next});
  assert.throws(()=>f.request(second,{goods:399}),/Verify the Shopify/);
  assert.deepEqual({refunds:f.db.refunds,ledgers:f.db.refundLedgers,next:f.db.next},baseline);
  f.link(second);const r=f.request(second,{goods:399});
  assert.equal(fin.refundLimit(f.db,r).remaining,162);
  assert.throws(()=>f.verify(r));assert.throws(()=>f.approve(r),/verified/);
  assert.equal(r.status,'Pending decision');assert.equal(r.paid,0);
 });
}
test('V74 UAT-01 US order with the same number is independent of UK evidence',()=>{
 const f=fixture();f.link(f.ticket());const t=f.ticket('1001','United States');
 const r=f.request(t,{currency:'USD',approverId:f.admin.id});assert.equal(fin.refundSource(f.db,r),null);
});
test('V74 UAT-01 unavailable Shopify source cannot be overridden by a duplicate manual order',()=>{
 const f=fixture();f.link(f.ticket());refreshShopify(f.db,f.admin,'uk','unavailable',later);
 assert.throws(()=>f.request(f.ticket(),{goods:399}),/Verify the Shopify/);
});
for(const phase of ['evidence','approval','payment']){
 test('V74 UAT-01 order verified after manual intake blocks '+phase+' and preserves history',()=>{
  const f=fixture(),t=f.ticket(),r=f.request(t,{goods:399});
  if(phase!=='evidence')f.verify(r);
  if(phase==='payment')f.approve(r);
  const saved=structuredClone(r);f.link(f.ticket('1001'));
  assert.equal(fin.refundLimit(f.db,r).source.source,'Shopify demo');
  assert.equal(fin.refundLimit(f.db,r).remaining,162);
  assert.throws(()=>phase==='evidence'?f.verify(r):phase==='approval'?f.approve(r):f.pay(r),/Verify the Shopify/);
  assert.deepEqual(r,saved);
 });
}
for(const condition of ['Return first, then replace','Replace now, return later']){
 test('V74 UAT-04 physical return and inspection both required for '+condition,()=>{
  const f=fixture(),t=f.ticket();f.link(t);const q=f.service(t,'Replacement',condition),r=f.request(t,{requestId:q.id});
  f.approve(r);assert.throws(()=>f.pay(r),/inspection/);
  const ret={id:'RET-1',requestId:q.id,ticketId:t.id,items:[{...q.itemLines[0],expected:2,received:0}]};
  f.db.returns.push(ret);assert.throws(()=>f.pay(r),/Physical quantities/);
  ret.items[0].received=1;ret.condition='Inspected — acceptable';assert.throws(()=>f.pay(r),/Physical quantities/);
  ret.items[0].received=2;ret.condition='Damaged — review required';assert.throws(()=>f.pay(r),/inspection/);
  assert.equal(r.paid,0);ret.condition='Inspected — acceptable';f.pay(r);assert.equal(r.paid,25);
 });
}
test('V74 UAT-05 only confirmed stop and cancellation clear standard payment',()=>{
 const f=fixture(),t=f.ticket();f.link(t);const q=f.service(t,'Cancellation'),r=f.request(t,{requestId:q.id});f.approve(r);
 const stop=cancel=>recordCancellation(f.db,q,f.logistics,{stop:'Stopped before dispatch',cancel,proof:'Warehouse reference',at});
 assert.throws(()=>f.pay(r),/warehouse stop/);stop('Unconfirmed');assert.throws(()=>f.pay(r),/warehouse stop/);
 stop('Confirmed cancelled');f.pay(r);assert.equal(r.paid,25);
});
test('V74 UAT-05 a pending warehouse stop cannot be bypassed via a different ticket allocation',()=>{
 const f=fixture(),t=f.ticket();f.link(t);const r=f.request(t);f.approve(r);
 const second=f.ticket('1001');f.link(second);f.service(second,'Cancellation');
 assert.throws(()=>f.pay(r),/cancellation/);assert.equal(r.attempts.length,0);
});
for(const kind of ['Replacement','Cancellation']){
 test('V74 UAT-04/05 '+kind+' early release requires proof and explicit independent approval',()=>{
  const f=fixture(),t=f.ticket();f.link(t);const q=f.service(t,kind);
  const args={requestId:q.id,route:'Discretionary early refund'};
  assert.throws(()=>f.request(t,args),/reason for early/);
  const r=f.request(t,{...args,routeProof:'Damaged unit, photos inspected'});
  assert.throws(()=>f.approve(r),/Explicit approval/);f.approve(r,{earlyApproved:true});
  f.pay(r);assert.equal(r.paid,25);assert.equal(r.authorization.earlyApproved,true);
 });
}
test('V74 UAT-05 confirmed dispatch after early approval puts payment back on hold',()=>{
 const f=fixture(),t=f.ticket();f.link(t);const q=f.service(t,'Cancellation');
 const r=f.request(t,{requestId:q.id,route:'Discretionary early refund',routeProof:'Confirmed exception'});
 f.approve(r,{earlyApproved:true});recordCancellation(f.db,q,f.logistics,{stop:'Already dispatched',cancel:'Unconfirmed',proof:'Carrier scan',at});
 assert.throws(()=>f.pay(r),/alternative return/);assert.equal(r.attempts.length,0);
});
test('V74 UAT-06 first confirmation validates the order and approval, including IST input',()=>{
 const f=fixture(),t=f.ticket();f.link(t);const r=f.request(t);f.approve(r);
 for(const occurredAt of ['1999-02-03T14:00','2026-12-28T15:29:59','2026-12-28T16:30:01']){
  assert.throws(()=>f.pay(r,{occurredAt}),/actual confirmation|predate/);
 }
 assert.equal(r.attempts.length,0);f.pay(r,{occurredAt:'2026-12-28T15:30'});
 assert.equal(r.paid,25);assert.equal(Date.parse(r.attempt.occurredAt),Date.parse(at));
});
test('V74 UAT-06 even an event after approval cannot predate a later corrected sale',()=>{
 const f=fixture(),t=f.ticket();f.link(t);const r=f.request(t);f.approve(r);
 f.sale.createdAt='2026-12-28T10:30:00Z';
 assert.throws(()=>f.pay(r,{occurredAt:at}),/predate/);assert.equal(r.attempts.length,0);
});
test('V74 UAT-06 manual payment first event also requires valid chronology',()=>{
 const f=fixture(),r=f.request(f.ticket('LOCAL-REF'));f.verify(r,100);f.approve(r);
 assert.throws(()=>f.pay(r,{occurredAt:'1999-02-03T14:00'}),/predate/);assert.equal(r.paid,0);
 f.pay(r);assert.equal(r.paid,25);
});
