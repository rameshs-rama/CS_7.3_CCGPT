import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,validateRevision} from '../dist/operations.js';
import {recordReturnReceipt} from '../dist/rma-waivers.js';
import {serviceIdentity,serviceText} from '../dist/service-identity.js';
import {recordCancellation} from '../dist/cancellations.js';
import {scopeKey,approveScope,serviceDecisionSnapshot,dispatchIssue,resolutionIssue,remedyIssue} from '../dist/replacements.js';

const at='2026-12-23T09:00:00.000Z';
function fixture(id='AR-208'){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);
 const req=db.requests.find(x=>x.id===id),t=db.tickets.find(x=>x.id===req.ticketId);
 const manager=db.users.find(u=>u.id==='U4'),logistics=db.users.find(u=>u.id==='U6');
 req.orderSnapshot=serviceIdentity(db,t);req.submittedScope=scopeKey(req);
 const snapshot=serviceDecisionSnapshot(req);
 const approve=()=>{approveScope(db,req,manager,{reason:'Order and items checked',expectedSnapshot:snapshot,at});Object.assign(req,{status:'Approved',final:true});};
 return {db,t,req,logistics,manager,approve};
}
test('SD-02 executed cancellation and refund cannot be superseded, downgraded, or closed via an imported rejection',()=>{
 const {db,t,req,logistics,approve}=fixture('AR-520');approve();
 const outcome={stop:'Stopped before dispatch',cancel:'Confirmed cancelled',proof:'Warehouse 212',refundTreatment:'Refund required',at};
 assert.equal(recordCancellation(db,req,logistics,outcome),false);
 assert.throws(()=>validateRevision(db,req,req.itemLines),/separate request/);
 assert.throws(()=>recordCancellation(db,req,logistics,{...outcome,refundTreatment:'No refund due'}),/refund promise/);
 assert.throws(()=>recordCancellation(db,req,logistics,{...outcome,cancel:'Unconfirmed'}),/completed cancellation/);
 assert.equal(req.executionHistory.length,1);
 req.supersededBy='IMPORTED-REJECTED';db.requests.push({id:req.supersededBy,ticketId:t.id,status:'Rejected',kind:'Cancellation',revision:2,previousId:req.id,final:true});
 assert.match(resolutionIssue(db,t.id),/linked refund authorisation/);
 db.requests.at(-1).status='Withdrawn';assert.match(resolutionIssue(db,t.id),/linked refund authorisation/);
});
test('SD-03 a repeated confirmation cannot remove an outstanding return refund',()=>{
 const {db,req}=fixture('AR-104');
 req.refundTreatment='Refund required';
 assert.match(remedyIssue(db,req,'No refund due'),/refund promise/);
});
test('SD-06 a real scan during pending RMA revision is retained and rechecked before approval',()=>{
 const {db,t,req,logistics}=fixture('AR-611');
 const ret=db.returns.find(x=>x.requestId===req.id);
 const proposed={...req,previousId:req.id,id:'REVISION-2',revision:2,final:false,status:'Pending decision',itemLines:req.itemLines.slice(0,1)};
 validateRevision(db,req,proposed.itemLines);
 req.supersededBy=proposed.id;ret.hold='Revision 2 awaits approval';db.requests.push(proposed);
 recordReturnReceipt(db,ret,logistics,{at,receivedAt:at,quantities:[1,1],condition:'Inspected — acceptable',proof:'Second scan'});
 assert.equal(ret.receiptHistory.at(-1).items[1].received,1);assert.match(resolutionIssue(db,t.id),/hold/);
 assert.throws(()=>validateRevision(db,req,proposed.itemLines),/received/);
 assert.equal(ret.requestId,req.id);
});
test('SD-07 customer, brand, order, product and SKU are checked again for approval and dispatch',()=>{
 for(const field of ['customerId','brand','order','productId','sku']){
  const {db,t,req,approve}=fixture(),before=t[field];t[field]='DIFFERENT';
  assert.throws(approve,/order or affected item/);assert.equal(req.approvedScope,undefined);
  t[field]=before;approve();t[field]='OTHER';
  assert.match(dispatchIssue(db,req),/order or affected item/);
 }
 const {req,db,manager}=fixture();req.replacementLines[0].expected++;
 assert.throws(()=>approveScope(db,req,manager,{expectedSnapshot:serviceDecisionSnapshot(req),reason:'Checked items',at}),/submitted items/);
});
test('SD-08 and SD-24 nonprinting input cannot stand in for an order reference or a reason',()=>{
 for(const value of [' ','\r\n\t','\u200B\u200C\uFEFF']){
  assert.equal(serviceText(value),'');
  const {t,approve}=fixture();t.order=value;assert.throws(approve,/valid order number/);
 }
});
test('SD-14 unread email holds closure without any recorded question',()=>{
 for(const questions of [undefined,[],[{status:'Answered'}]]){
  const {db}=fixture();db.tickets.push({id:'MAIL-LEGACY',questions,email:{unread:1}});
  assert.match(resolutionIssue(db,'MAIL-LEGACY'),/Email conversation/);
  db.tickets.at(-1).email.unread=0;assert.equal(resolutionIssue(db,'MAIL-LEGACY'),'');
 }
});
