import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations} from '../dist/operations.js';
import {validateTicketStatus,taskOwnerEligible} from '../dist/workflow-access.js';
import {assertServiceWorker,transferWorker} from '../dist/work-handover.js';
import {queueReceiptCheck,receiptWindow,decideReceiptCheck,recordReturnReceipt,initialiseReturnHistory,returnOutstanding,returnBalance,warehouseTimeZone} from '../dist/rma-waivers.js';
import {resolutionIssue} from '../dist/replacements.js';
const at='2026-12-24T12:00:00Z',due='2026-12-25T12:00:00Z';
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);
 const r=db.returns.find(x=>x.id==='RET-104'),t=db.tickets.find(t=>t.id===r.ticketId);
 const [admin,cs,other,manager,head,warehouse,finance]=db.users;
 Object.assign(t,{worker:cs.name,workerId:cs.id,orderCreatedAt:'2026-12-13T10:00:00Z'});
 r.registeredAt='2026-12-23T09:00:00Z';r.receiptHistory=[];initialiseReturnHistory(r);
 const input={quantities:[1,0],receivedAt:'2026-12-22T16:25',at,condition:'Inspected — acceptable',proof:'Signed parcel with individual barcodes',reference:'POST-1',ownerId:manager.id,due};
 const transfer=(u,action,extra={})=>transferWorker(db,t,u,{version:t.version,action,at,...extra});
 return {db,t,r,admin,cs,other,manager,head,warehouse,finance,input,transfer};
}
test('BR01 | Agent request, explicit release and original deadline and assignment',()=>{
 const {db,t,transfer,cs,other}=fixture(),before=[t.ownerId,t.owner,t.due,t.resolutionDue];
 assert.throws(()=>assertServiceWorker(db,t,other),/takeover/);
 transfer(other,'Request');assert.equal(t.workerId,cs.id);assert.throws(()=>transfer(other,'Accept'),/current/);
 assert.throws(()=>assertServiceWorker(db,t,cs),/pending/);
 transfer(cs,'Accept');assert.equal(t.workerId,other.id);assert.equal(t.handoverHistory.length,2);
 assert.equal(assertServiceWorker(db,t,other),other);assert.deepEqual([t.ownerId,t.owner,t.due,t.resolutionDue],before);
 assert.throws(()=>assertServiceWorker(db,t,other,t.version-1),/changed/);
});
test('BR01 | Decline, withdraw and permission changes retain active worker',()=>{
 const {t,transfer,cs,other}=fixture();transfer(other,'Request');transfer(other,'Withdraw');
 transfer(other,'Request');other.status='Inactive';assert.throws(()=>transfer(cs,'Accept'),/eligible/);
 transfer(cs,'Decline');assert.equal(t.workerId,cs.id);assert(!t.handover);assert.equal(t.handoverHistory.length,4);
});
test('BR01 | No CS override, inactive supervisor or transfer outside market',()=>{
 const {t,transfer,cs,other,head,manager,warehouse}=fixture(),info={successorId:other.id,reason:'Dispatch deadline'};
 assert.throws(()=>transfer(other,'Supervisor transfer',info),/manager/);
 assert.throws(()=>transfer(head,'Supervisor transfer',{...info,reason:' '}),/reason/);
 assert.throws(()=>transfer(head,'Supervisor transfer',{...info,successorId:warehouse.id}),/eligible/);
 t.country='France';assert.throws(()=>transfer(manager,'Supervisor transfer',info),/scope/);
 manager.status='Inactive';assert.throws(()=>transfer(manager,'Supervisor transfer',info),/active/);
 assert.equal(t.workerId,cs.id);
 transfer(head,'Supervisor transfer',info);assert.equal(t.workerId,other.id);assert.equal(t.handoverHistory[0].reason,info.reason);
});
test('BR13 | Resolution and closure require handover and current contact review',()=>{
 const {db,t,cs,other,transfer}=fixture();
 for(const next of ['Resolved','Closed']){
  const status=u=>validateTicketStatus(db,u,t,next,'Customer confirms receipt');
  assert.throws(()=>status(other),/takeover/);
  transfer(other,'Request');assert.throws(()=>status(cs),/pending/);transfer(cs,'Decline');
  t.unreviewedContact={text:'Can you check my replacement address?'};
  assert.throws(()=>status(cs),/review/i);assert.match(resolutionIssue(db,t.id,[]),/customer update/);
  delete t.unreviewedContact;assert.doesNotThrow(()=>status(cs));
 }
});
test('BR02 | Pre-order, future and cumulative dates rejected without ledger changes',()=>{
 const {db,t,r,warehouse,input}=fixture(),before=structuredClone(r);
 for(const receivedAt of ['2026-12-13T09:59:59.999Z','2026-12-24T12:00:00.001Z','2000-01-01T01:05','invalid']){
  assert.throws(()=>recordReturnReceipt(db,r,warehouse,{...input,receivedAt}),/date|time/i);
  assert.throws(()=>queueReceiptCheck(db,r,warehouse,{...input,receivedAt}),/date|time/i);
 }
 assert.deepEqual(r,before);assert(receiptWindow(db,r,t.orderCreatedAt,at).early);
 recordReturnReceipt(db,r,warehouse,{...input,receivedAt:at});
 assert.equal(r.receiptHistory[0].warehouseTimeZone,'Europe/London');
 assert.throws(()=>recordReturnReceipt(db,r,warehouse,{...input,receivedAt:'2026-12-24T11:59:59.999Z'}),/previous/);
 assert.equal(warehouseTimeZone('France'),'Europe/Paris');
});
test('BR02 | Shop order date is tied to linked store and order ID',()=>{
 const {db,t,r}=fixture();t.shopifyLink={storeId:'uk',orderId:'source'};
 db.v7={orders:[{id:'source',storeId:'us',createdAt:'2026-12-01T00:00:00Z'},{id:'source',storeId:'uk',createdAt:'2026-12-22T10:00:00Z'}]};
 assert.throws(()=>receiptWindow(db,r,'2026-12-21T11:00:00Z',at),/order/);
 assert(receiptWindow(db,r,'2026-12-22T10:00:00Z',at).early);
});
test('BR02 | Two-step historical matching preserves quantities, actors and partial balance',()=>{
 const {db,t,r,warehouse,input,manager,cs}=fixture(),entry=queueReceiptCheck(db,r,warehouse,input);
 const task={ticketId:t.id,sourceType:'return',sourceId:r.id,step:'date-check'};
 assert(taskOwnerEligible(db,manager,task));assert(!taskOwnerEligible(db,warehouse,task));
 assert(returnOutstanding(r));assert.equal(r.items[0].received,0);assert.equal(r.receiptHistory.length,0);
 assert.throws(()=>recordReturnReceipt(db,r,warehouse,{...input,receivedAt:at}),/pending/);
 const approve=u=>decideReceiptCheck(db,r,u,{entry,result:'Match',note:'Purchase and tracking matched',at:due});
 assert.throws(()=>approve(cs),/supervisor/);assert.throws(()=>approve(warehouse),/supervisor/);
 approve(manager);assert.throws(()=>approve(manager),/current/);
 assert.deepEqual(returnBalance(r).map(z=>z.remaining),[0,1]);assert.equal(r.receiptHistory.length,1);
 assert.equal(r.receiptHistory[0].actorId,warehouse.id);assert.equal(r.receiptHistory[0].at,at);assert.equal(r.receiptHistory[0].receivedAt,'2026-12-22T16:25+05:30');
 assert.equal(entry.decidedAt,due);assert.equal(entry.decidedById,manager.id);
});
test('BR02 | Unknown purchase date needs supporting evidence and reviewer may reject safely',()=>{
 const {db,t,r,warehouse,input,manager}=fixture();delete t.orderCreatedAt;
 const entry=queueReceiptCheck(db,r,warehouse,input);
 const check=(result,orderDate)=>decideReceiptCheck(db,r,manager,{entry,result,orderDate,note:'Checked original purchase',at:due});
 assert.throws(()=>check('Match'),/order date/);assert.throws(()=>check('Match',at),/order date/);
 check('Reject');assert.equal(entry.status,'Rejected');assert.equal(r.receiptHistory.length,0);
 recordReturnReceipt(db,r,warehouse,{...input,receivedAt:at});assert.equal(r.receiptHistory.length,1);assert.equal(r.dateChecks.length,1);
});
