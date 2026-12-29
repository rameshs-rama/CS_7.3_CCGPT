import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,checkedLines,validateRevision,TaskBook} from '../dist/operations.js';
import {replacementPlan} from '../dist/replacement-controls.js';
import {REPLACEMENT_PATHS,scopeKey,serviceDecisionSnapshot,managerMayDecide,waiverApproved,validateReplacementScope,approveScope,dispatchIssue,recordShipment,remedyIssue,resolutionIssue} from '../dist/replacements.js';
const at='2026-10-10T12:00:00Z';
function fixture(path=2){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);
 const t={...db.tickets.find(t=>t.id==='DEMO-208'),id:'TEST-REPLACE',order:'ORDER-TEST-REPLACE',country:'United Kingdom'};db.tickets.push(t);
 const lines=checkedLines(db,[{lineId:'IN-1',productId:'SKU-1',expected:2}],t.brand),out=checkedLines(db,[{lineId:'OUT-1',productId:'SKU-4',expected:1}],t.brand);
 const r={id:'REQ-TEST',requesterId:'U2',ticketId:t.id,kind:'Replacement',condition:REPLACEMENT_PATHS[path],itemLines:path===2?[]:lines,replacementLines:out,exceptionReason:path===2?'Damaged tap; return cost exceeds recovery value':'',revision:1,status:'Pending decision',final:false};db.requests.push(r);
 const book=new TaskBook(db,{clock:()=>at,actor:()=>db.users[1]});
 return {db,r,t,book,manager:db.users.find(u=>u.id==='U4'),logistics:db.users.find(u=>u.id==='U6'),cs:db.users.find(u=>u.id==='U2')};
}
function approve(f,extra={}){approveScope(f.db,f.r,f.manager,{expectedSnapshot:serviceDecisionSnapshot(f.r),waiverConfirmed:true,reason:'Reviewed the evidence',at,...extra});Object.assign(f.r,{status:'Approved',final:true});}
function rma(f){const ret={id:'RET-TEST',requestId:f.r.id,ticketId:f.t.id,items:f.r.itemLines.map(i=>({...i,received:0})),condition:'',hold:'',dispatch:''};f.db.returns.push(ret);return ret;}
function ship(f,extra={}){return recordShipment(f.db,f.r,f.logistics,{reference:'TRACK-TEST',proof:'Carrier dispatch receipt',destination:true,at,...extra});}
function confirm(f){assert.equal(remedyIssue(f.db,f.r),'');f.r.confirmation={requestId:f.r.id,revision:f.r.revision};}

test('all three paths: approval, dispatch, exact delivery confirmation, resolution gate',()=>{
 for(let path=0;path<3;path++){
  const f=fixture(path);validateReplacementScope(f.db,f.r);assert.match(dispatchIssue(f.db,f.r),/approved/);approve(f);
  let ret;if(path!==2){assert.match(dispatchIssue(f.db,f.r),/RMA/);ret=rma(f);}
  if(path===0){assert.match(dispatchIssue(f.db,f.r),/every/);ret.items[0].received=1;assert.match(dispatchIssue(f.db,f.r),/every/);ret.items[0].received=2;ret.condition='Damaged — review required';assert.match(dispatchIssue(f.db,f.r),/acceptable/);ret.condition='Inspected — acceptable';}
  assert.equal(dispatchIssue(f.db,f.r),'');assert.match(remedyIssue(f.db,f.r),/dispatch/);const shipment=ship(f);assert.equal(shipment.lines[0].productId,'SKU-4');assert.match(resolutionIssue(f.db,f.t.id),path===1?/outstanding/:/Verify/);
  confirm(f);if(path===1){assert.match(resolutionIssue(f.db,f.t.id),/outstanding/);ret.items[0].received=2;ret.condition='Inspected — acceptable';}
  assert.equal(resolutionIssue(f.db,f.t.id),'');if(path===2){assert(waiverApproved(f.r));assert(!f.db.returns.some(x=>x.ticketId===f.t.id));}
 }
});
test('only in-scope manager authorities approve; custom logistics or CS grants do not confer approval',()=>{
 const f=fixture();for(const u of [f.cs,f.logistics])assert.throws(()=>approveScope(f.db,f.r,u,{expectedSnapshot:serviceDecisionSnapshot(f.r),waiverConfirmed:true,reason:'x',at}),/eligible/);
 for(const change of [{scope:'United States'},{status:'Inactive'}]){const old={...f.manager};Object.assign(f.manager,change);assert.throws(()=>approveScope(f.db,f.r,old,{expectedSnapshot:serviceDecisionSnapshot(f.r),waiverConfirmed:true,reason:'x',at}));Object.assign(f.manager,old);}
 for(const u of [f.manager,f.db.users.find(x=>x.id==='U5'),f.db.users.find(x=>x.id==='U1')])assert(managerMayDecide(u,f.t));
});
test('no-return exception needs outbound scope, reason and explicit assent; failures do not grant waiver',()=>{
 const f=fixture();assert.throws(()=>approve(f,{waiverConfirmed:false}),/Explicitly/);assert(!f.r.waiver);f.r.exceptionReason=' ';assert.throws(()=>approve(f),/Explain/);f.r.exceptionReason='Damaged';f.r.replacementLines=[];assert.throws(()=>approve(f),/products/);
});
test('pending, rejected and information-needed requests cannot dispatch',()=>{
 for(const status of ['Pending decision','Need information','Rejected']){const f=fixture();f.r.status=status;f.r.final=status==='Rejected';assert.throws(()=>ship(f),/approved/);assert(!f.r.shipment);assert(!waiverApproved(f.r));}
});
test('approval and waiver cannot be reused after revision or outbound quantity/path changes',()=>{
 for(const change of [r=>r.revision++,r=>r.replacementLines[0].expected++,r=>r.condition=REPLACEMENT_PATHS[1],r=>r.supersededBy='REQ-NEXT']){const f=fixture();approve(f);change(f.r);assert(!waiverApproved(f.r));assert.throws(()=>ship(f));}
});
test('new approved revision does not inherit prior delivery confirmation or shipment',()=>{
 const f=fixture();approve(f);ship(f);confirm(f);assert.throws(()=>validateRevision(f.db,f.r,[]),/shipment/);const next={...f.r,id:'REQ-NEXT',revision:2,shipment:undefined,waiver:undefined,approvedScope:undefined,status:'Pending decision',final:false};f.r.supersededBy=next.id;f.db.requests.push(next);f.r=next;assert.throws(()=>approve(f),/Existing replacement/);Object.assign(next,replacementPlan(f.db,f.t,next,{repeatReason:'Defective replacement',repeatEvidence:'Replacement failed',priorRequestId:'REQ-TEST'}));approve(f,{repeatConfirmed:true});assert.match(remedyIssue(f.db,f.r),/dispatch/);assert.match(resolutionIssue(f.db,f.t.id),/Verify/);
});
test('request and case-insensitive shipment uniqueness, logistics permission and evidence are enforced',()=>{
 const f=fixture();approve(f);assert.throws(()=>recordShipment(f.db,f.r,f.cs,{reference:'X',proof:'Y',destination:true,at}),/permit/);assert.throws(()=>ship(f,{destination:false}),/destination/);ship(f);assert.throws(()=>ship(f),/already/);
 const g=fixture();approve(g);g.db.returns.push({id:'OTHER',dispatch:'track-test',items:[]});assert.throws(()=>ship(g,{reference:' TRACK-TEST '}),/already/);
});
test('no-return approval does not clear another return, refund, decision or follow-up',()=>{
 const f=fixture();approve(f);ship(f);confirm(f);const other={id:'OTHER',requestId:'OTHER',ticketId:f.t.id,items:[{expected:1,received:0}]};f.db.returns.push(other);assert.match(resolutionIssue(f.db,f.t.id),/outstanding/);f.db.returns.pop();
 f.db.refunds.push({ticketId:f.t.id,goods:10,shipping:0,paid:0});assert.match(resolutionIssue(f.db,f.t.id),/refund/);f.db.refunds.pop();
 f.db.requests.push({id:'PENDING',ticketId:f.t.id,final:false});assert.match(resolutionIssue(f.db,f.t.id),/decision/);f.db.requests.pop();
 const task=f.book.create({ticketId:f.t.id,title:'Customer follow-up',ownerId:f.cs.id,dueAt:'2026-10-11T12:00:00Z'});assert.match(resolutionIssue(f.db,f.t.id,f.book.open(f.t.id)),/follow-ups/);f.book.finish(task,'Customer contacted');assert.equal(resolutionIssue(f.db,f.t.id,f.book.open(f.t.id)),'');
});
test('existing RMA conversion is blocked without altering received items; new no-return scope is allowed',()=>{
 const f=fixture(1),ret=rma(f);ret.items[0].received=1;const next={...f.r,id:'NEXT',previousId:f.r.id,condition:REPLACEMENT_PATHS[2],exceptionReason:'No further collection',itemLines:[]};assert.throws(()=>validateReplacementScope(f.db,next,f.r),/RMA already exists/);assert.equal(ret.items[0].received,1);assert.equal(ret.items[0].expected,2);assert.equal(ret.requestId,f.r.id);assert.doesNotThrow(()=>validateReplacementScope(f.db,{...next,previousId:undefined}));
});
test('return hold and changed approved scope block dispatch; superseded pending request no longer blocks closure',()=>{
 const f=fixture(1);approve(f);const ret=rma(f);ret.hold='Scope review';assert.match(dispatchIssue(f.db,f.r),/hold/);ret.hold='';f.r.itemLines[0].expected++;assert.match(dispatchIssue(f.db,f.r),/scope changed/);
 const g=fixture();approve(g);ship(g);confirm(g);g.db.requests.push({id:'OLD',ticketId:g.t.id,status:'Pending decision',final:false,supersededBy:g.r.id});assert.equal(resolutionIssue(g.db,g.t.id),'');
});
