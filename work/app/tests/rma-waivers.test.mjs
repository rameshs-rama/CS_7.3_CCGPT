import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,validateRevision,TaskBook} from '../dist/operations.js';
import {scopeKey,dispatchIssue,recordShipment,remedyIssue,resolutionIssue} from '../dist/replacements.js';
import {returnBalance,returnOutstanding,inspectionSatisfied,initialiseReturnHistory,requestReturnWaiver,decideReturnWaiver,answerReturnWaiver,withdrawReturnWaiver,recordReturnReceipt,returnWaiverIssue} from '../dist/rma-waivers.js';
const at='2026-10-10T12:00:00Z',dueAt='2026-10-11T12:00:00Z';
function fixture(partial=true,kind='Return',path='Return first, then replace'){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);const r=db.returns.find(x=>x.id===(partial?'RET-611':'RET-104')),req=db.requests.find(x=>x.id===r.requestId),t=db.tickets.find(x=>x.id===r.ticketId);
 req.kind=kind;if(kind==='Replacement'){req.condition=path;req.replacementLines=req.itemLines.map(i=>({...i,lineId:i.lineId+'-OUT'}));}req.approvedScope=scopeKey(req);t.status='Waiting for return';initialiseReturnHistory(r);
 return {db,r,req,t,manager:db.users.find(u=>u.id==='U4'),cs:db.users.find(u=>u.id==='U2'),logistics:db.users.find(u=>u.id==='U6')};
}
function request(f,extra={}){return requestReturnWaiver(f.db,f.r,f.cs,{id:'WV-'+(f.r.waivers.length+1),lines:returnBalance(f.r).map(i=>({lineId:i.lineId,quantity:i.remaining})),reason:'Collection is not economical',evidence:'Customer photos and support review',ownerId:f.manager.id,dueAt,at,...extra});}
function decide(f,w,extra={}){return decideReturnWaiver(f.db,f.r,w,f.manager,{result:'Approve',note:'Evidence checked',confirmed:true,at,...extra});}
function receipt(f,extra={}){return recordReturnReceipt(f.db,f.r,f.logistics,{quantities:f.r.items.map(i=>i.received),condition:'Inspected — acceptable',proof:'Warehouse inspection photo',receivedAt:at,at,...extra});}
function notice(w){w.customerNotice={actorId:'U2',occurredAt:at,evidence:'Customer told which quantities are waived'};}
function confirm(f){assert.equal(remedyIssue(f.db,f.req),'');f.req.confirmation={requestId:f.req.id,revision:f.req.revision};if(f.req.kind==='Return')f.req.refundTreatment='No refund due';}
function ship(f){return recordShipment(f.db,f.req,f.logistics,{reference:'TEST-SHIP',proof:'Carrier manifest',destination:true,at});}

test('zero-receipt RMA waiver retains expected and actual quantities and requires customer update/remedy before closure',()=>{
 const f=fixture(false),items=structuredClone(f.r.items),history=structuredClone(f.r.receiptHistory),w=request(f);assert(returnOutstanding(f.r));decide(f,w);assert.deepEqual(f.r.items,items);assert.deepEqual(f.r.receiptHistory,history);assert(!returnOutstanding(f.r));assert(inspectionSatisfied(f.r));assert.match(resolutionIssue(f.db,f.t.id),/customer update/);notice(w);assert.match(resolutionIssue(f.db,f.t.id),/Verify/);confirm(f);assert.equal(resolutionIssue(f.db,f.t.id),'');
});
test('partially received return: waiver settles only missing SKU; physical inspection independently blocks closure',()=>{
 const f=fixture(),snapshot=structuredClone(f.r.receiptHistory),w=request(f);assert.equal(w.lines.length,1);decide(f,w);notice(w);assert.deepEqual(returnBalance(f.r).map(i=>[i.received,i.waived,i.remaining]),[[1,0,0],[0,1,0]]);assert(!inspectionSatisfied(f.r));assert.match(resolutionIssue(f.db,f.t.id,[]),/inspection/);receipt(f,{condition:'Damaged — review required'});assert.match(resolutionIssue(f.db,f.t.id,[]),/inspection/);receipt(f);assert.deepEqual(f.r.receiptHistory[0],snapshot[0]);assert.equal(f.r.receiptHistory.length,3);confirm(f);assert.equal(resolutionIssue(f.db,f.t.id),'');
});
test('return-first replacement releases only after balance and inspection; dispatch and delivery stay required',()=>{
 const f=fixture(true,'Replacement'),w=request(f);decide(f,w);notice(w);assert.match(dispatchIssue(f.db,f.req),/inspection/);receipt(f);assert.equal(dispatchIssue(f.db,f.req),'');assert.match(remedyIssue(f.db,f.req),/dispatch/);ship(f);assert.match(resolutionIssue(f.db,f.t.id),/Verify/);confirm(f);assert.equal(resolutionIssue(f.db,f.t.id),'');assert.throws(()=>ship(f),/already/);
});
test('advance replacement already dispatched and delivery-confirmed keeps shipment and scope through waiver to closure',()=>{
 const f=fixture(false,'Replacement','Replace now, return later');ship(f);confirm(f);const sh=structuredClone(f.req.shipment),scope=f.req.approvedScope,w=request(f);decide(f,w);notice(w);assert.deepEqual(f.req.shipment,sh);assert.equal(f.req.approvedScope,scope);assert.equal(resolutionIssue(f.db,f.t.id),'');assert.throws(()=>ship(f),/already/);
});
test('partial quantity waiver leaves a collection balance and does not authorise over-waiving',()=>{
 const f=fixture(false);f.r.items[0].expected=3;f.req.itemLines[0].expected=3;const w=request(f,{lines:[{lineId:f.r.items[0].lineId,quantity:1}]});decide(f,w);notice(w);assert.equal(returnBalance(f.r)[0].remaining,2);assert(returnOutstanding(f.r));assert.match(resolutionIssue(f.db,f.t.id),/outstanding/);assert.throws(()=>request(f,{lines:[{lineId:f.r.items[0].lineId,quantity:3}]}),/whole quantities/);const second=request(f);decide(f,second);notice(second);assert(!returnOutstanding(f.r));assert.equal(w.lines[0].quantity,1);
});
test('manager authority, finality and explicit assent are enforced without partial mutation',()=>{
 const f=fixture(),w=request(f),before=structuredClone(w);for(const u of [f.cs,f.logistics])assert.throws(()=>decideReturnWaiver(f.db,f.r,w,u,{result:'Approve',note:'x',confirmed:true,at}),/eligible/);for(const change of [{scope:'United States'},{status:'Inactive'}]){const old={...f.manager};Object.assign(f.manager,change);assert.throws(()=>decideReturnWaiver(f.db,f.r,w,old,{result:'Approve',note:'x',confirmed:true,at}));Object.assign(f.manager,old);}assert.throws(()=>decide(f,w,{confirmed:false}),/Explicitly/);assert.deepEqual(w,before);decide(f,w);assert.throws(()=>decide(f,w),/pending/);assert.throws(()=>decide(f,w,{result:'Reject'}),/pending/);
});
test('need information, resubmission and rejection preserve receipt obligation and append each decision',()=>{
 const f=fixture(),w=request(f);decide(f,w,{result:'Need information',confirmed:false});assert(returnOutstanding(f.r));assert.match(returnWaiverIssue(f.db,f.t.id),/information/);assert.throws(()=>decide(f,w),/pending/);answerReturnWaiver(f.db,f.r,w,f.logistics,{note:'Added photos',ownerId:f.manager.id,dueAt,at});decide(f,w,{result:'Reject',confirmed:false});assert.equal(w.status,'Rejected');assert.equal(w.history.length,4);assert(returnOutstanding(f.r));assert.equal(returnBalance(f.r)[1].waived,0);assert.doesNotThrow(()=>request(f));
});
test('receipt supersedes pending or information-needed waiver; stale manager confirmation never applies',()=>{
 for(const info of [false,true]){const f=fixture(false),w=request(f);if(info)decide(f,w,{result:'Need information',confirmed:false});const invalidated=receipt(f,{quantities:[1,0]});assert.equal(invalidated[0],w);assert.equal(w.status,'Superseded by receipt');assert.throws(()=>decide(f,w),/pending/);assert.equal(returnBalance(f.r)[1].waived,0);const fresh=request(f);assert.equal(fresh.lines.length,1);assert.equal(fresh.lines[0].sku,f.r.items[1].sku);}
 const f=fixture(),w=request(f);f.r.items[1].received=1;const old=structuredClone(w);assert.throws(()=>decide(f,w),/changed/);assert.deepEqual(w,old);
});
test('late receipt preserves original waiver quantity and prior evidence while reducing current waived quantity',()=>{
 const f=fixture(),w=request(f);decide(f,w);notice(w);receipt(f);const approval=structuredClone(w),first=structuredClone(f.r.receiptHistory);receipt(f,{quantities:[1,1],proof:'Late parcel photo',condition:'Damaged — review required'});assert.deepEqual(w,approval);assert.deepEqual(f.r.receiptHistory.slice(0,2),first);assert.equal(returnBalance(f.r)[1].approvedWaived,1);assert.equal(returnBalance(f.r)[1].waived,0);assert.equal(returnBalance(f.r)[1].received,1);assert.match(resolutionIssue(f.db,f.t.id),/inspection/);receipt(f);confirm(f);assert.equal(resolutionIssue(f.db,f.t.id),'');
});
test('resolved/closed return requires an explicit reopen before later receipt; failed inputs do not erase history',()=>{
 for(const status of ['Resolved','Closed']){const f=fixture();f.t.status=status;const before=structuredClone(f.r);assert.throws(()=>receipt(f,{quantities:[1,1]}),/Reopen/);assert.deepEqual(f.r,before);f.t.status='In progress';assert.doesNotThrow(()=>receipt(f,{quantities:[1,1]}));}
 const f=fixture(),before=structuredClone(f.r);assert.throws(()=>receipt(f,{quantities:[0,0]}),/quantities/);assert.throws(()=>receipt(f,{proof:' '}),/evidence/);assert.deepEqual(f.r,before);
});
test('pending/approved waivers protect revision history; a withdrawn pending request can be revised',()=>{
 const f=fixture(),w=request(f);assert.throws(()=>validateRevision(f.db,f.req,f.req.itemLines),/waiver/);withdrawReturnWaiver(f.db,f.r,w,f.cs,{note:'Wrong collection scope',at});assert.equal(w.status,'Withdrawn');assert.doesNotThrow(()=>validateRevision(f.db,f.req,f.req.itemLines));const next=request(f);decide(f,next);assert.throws(()=>validateRevision(f.db,f.req,f.req.itemLines),/waiver/);
});
test('waiver does not clear another RMA, refund, pending service request or open task',()=>{
 const f=fixture(false),w=request(f);decide(f,w);notice(w);confirm(f);f.db.returns.push({id:'OTHER',ticketId:f.t.id,items:[{expected:1,received:0}]});assert.match(resolutionIssue(f.db,f.t.id),/outstanding/);f.db.returns.pop();f.db.refunds.push({ticketId:f.t.id,goods:10,shipping:0,paid:0});assert.match(resolutionIssue(f.db,f.t.id),/refund/);f.db.refunds.pop();f.db.requests.push({id:'OTHER',ticketId:f.t.id,final:false});assert.match(resolutionIssue(f.db,f.t.id),/decision/);f.db.requests.pop();const book=new TaskBook(f.db,{clock:()=>at,actor:()=>f.cs}),task=book.create({ticketId:f.t.id,title:'Delivery check',ownerId:f.cs.id,dueAt});assert.match(resolutionIssue(f.db,f.t.id,book.open(f.t.id)),/follow-ups/);book.finish(task,'Outcome checked');assert.equal(resolutionIssue(f.db,f.t.id,book.open(f.t.id)),'');
});
test('duplicate pending requests, zero/fractional quantities, absent evidence and overdue decisions are rejected',()=>{
 const f=fixture(false);for(const extra of [{lines:[{lineId:f.r.items[0].lineId,quantity:0}]},{lines:[{lineId:f.r.items[0].lineId,quantity:.5}]},{reason:''},{evidence:''},{dueAt:at},{ownerId:f.cs.id}])assert.throws(()=>request(f,extra));assert.equal(f.r.waivers.length,0);request(f);assert.throws(()=>request(f),/already exists/);
});
