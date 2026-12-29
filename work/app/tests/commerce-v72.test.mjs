import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {TaskBook,initialiseOperations} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import * as finance from '../dist/finance-ledger.js';
import * as disputes from '../dist/disputes.js';
import {initShopify,linkShopifyOrder,verifiedShopifyContext} from '../dist/shopify-v7.js';

function checkedSource(db,r){if(!finance.refundLimit(db,r)&&!r.final&&r.status==='Pending decision')finance.verifyRefundSource(db,r,db.users[6],{goods:Math.max(r.goods,1000),shipping:r.goods>99999000?0:100,proof:'Invoice less previously paid external refunds',at});}
const at='2026-12-23T10:00:00.000Z';
const hours=h=>new Date(Date.parse(at)+h*3600000).toISOString();
function setup(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initShopify(db,at);finance.initialiseFinance(db);disputes.initialiseDisputes(db);
 const [admin,agent,,manager,head,,cashier]=db.users;
 const ticket={...db.tickets.find(t=>t.id==='DEMO-104'),id:'TEST-72-A',order:'#1001',productId:'SKU-1',status:'In progress',version:1,events:[],shopifyLink:null,shopifyHistory:[]};
 db.tickets.push(ticket);
 const service=(id,t=ticket)=>{const q={id,kind:'Return',ticketId:t.id,revision:1,final:true,status:'Approved',refundTreatment:'Refund required'};db.returns.push({id:'RET-'+q.id,requestId:q.id,ticketId:q.ticketId,items:[{name:'Unit',expected:1,received:1}],condition:'Inspected — acceptable'});db.requests.push(q);return q;};
 const linked=(t=ticket,i=1)=>linkShopifyOrder(db,t.id,agent,{storeId:'uk',orderId:'shopify-demo-uk-1001',lineId:'line-uk-1001-'+i,customerId:t.customerId,baseVersion:t.version,sourceVersion:1,confirmed:true,identityConfirmed:true,productConfirmed:true},at);
 const request=(extra={})=>finance.requestRefund(db,agent,{ticketId:ticket.id,currency:'GBP',goods:1,shipping:0,reason:'Order correction A',evidence:'Invoice A',approverId:manager.id,at,...extra});
 const additional=(first,q,goods)=>request({ticketId:q.ticketId,requestId:q.id,goods,ledgerId:first.ledgerId,ledgerVersion:finance.refundOrderBalance(db,first).version});
 const decide=(r,decision='Approve',user=manager)=>(checkedSource(db,r),finance.decideRefund(db,r,user,{decision,checkedBalance:true,note:decision+' for revision '+r.revision,decisionToken:finance.refundDecisionToken(r),at}));
 const revise=(r,extra={})=>finance.reviseRefund(db,r,agent,{baseVersion:r.version,goods:3,shipping:0,reason:'Order correction B',evidence:'Invoice B',approverId:head.id,at:hours(1),...extra});
 const pay=(r,amount=r.goods,reference='PAY-'+r.id)=>finance.recordRefundAttempt(db,r,cashier,{amount,reference,proof:'Verified receipt',result:'Succeeded',at});
 return {db,ticket,admin,manager,head,cashier,service,linked,request,additional,decide,revise,pay};
}

test('V72 SD03 two promised returns require separate paid approvals after an unallocated payment',()=>{
 const {db,ticket,service,request,additional,decide,revise,pay}=setup();
 const unrelated=request();decide(unrelated);pay(unrelated);
 const first=service('RETURN-A'),second=service('RETURN-B');
 for(const q of [first,second])assert.match(finance.refundRequirementIssue(db,q),/linked refund/);
 assert.throws(()=>revise(unrelated,{requestId:first.id}),/original allocation/);
 const a=additional(unrelated,first,10);decide(a);pay(a);
 assert.equal(finance.refundRequirementIssue(db,first),'');
 assert.match(finance.refundResolutionIssue(db,ticket.id),/linked refund/);
 assert.throws(()=>additional(unrelated,first,10),/already has/);
 assert.throws(()=>revise(a,{requestId:second.id,goods:10}),/original allocation/);
 const b=additional(unrelated,second,20);decide(b);pay(b,18);
 assert.match(finance.refundResolutionIssue(db,ticket.id),/not confirmed/);
 pay(b,2,'PAY-B-BALANCE');
 assert.equal(finance.refundResolutionIssue(db,ticket.id),'');
 assert.equal(finance.refundOrderBalance(db,b).paid,31);
});
test('V72 SD03 an explicitly chosen return can settle its too-late cancellation only',()=>{
 const {db,ticket,service,request,decide,pay}=setup();
 const first=service('RETURN'),cancel={ticketId:ticket.id,id:'CANCEL',kind:'Cancellation',refundTreatment:'Refund required',revision:1,execution:{alternativeRequestId:first.id}};
 const a=request({requestId:first.id});decide(a);pay(a);
 assert.equal(finance.refundRequirementIssue(db,cancel),'');
 cancel.execution.alternativeRequestId='OTHER';assert.match(finance.refundRequirementIssue(db,cancel),/linked refund/);
 cancel.execution.alternativeRequestId=first.id;first.revision=2;assert.match(finance.refundRequirementIssue(db,cancel),/linked refund/);
});
test('V72 SD10 dispute handover retains reminder, invalidates stale update, then assigns provider follow-up to transferee',()=>{
 const {db,admin,cashier,ticket}=setup(),book=new TaskBook(db,{actor:()=>cashier,clock:()=>at});
 const d=disputes.createDispute(db,cashier,{ticketId:ticket.id,externalReference:'DISPUTE-72',provider:'Bank',providerDeadline:hours(60),nextCheck:hours(12),ownerId:cashier.id,notes:'Package disputed',proof:'Document',at});
 const task=book.open(ticket.id)[0],previousVersion=d.version;
 book.revise(task,{ownerId:admin.id,dueAt:task.dueAt,reason:'Shift handover'});
 assert.equal(task.remindAt,hours(12));assert.equal(d.nextCheck,hours(12));assert.equal(d.ownerId,admin.id);assert.equal(d.owner,admin.name);
 assert.equal(d.providerDeadline,hours(60));assert.equal(d.history.at(-1).before.ownerId,cashier.id);assert.equal(d.history.at(-1).after.ownerId,admin.id);
 const evidence={result:'Evidence actually submitted',proof:'Merchant receipt',notes:'Submitted',at:hours(3),nextCheck:hours(30)};
 assert.throws(()=>disputes.updateDispute(db,d.id,cashier,{...evidence,expectedVersion:previousVersion}),/changed/);
 disputes.updateDispute(db,d.id,admin,{...evidence,expectedVersion:d.version});
 const follow=book.open(ticket.id)[0];assert.equal(follow.ownerId,admin.id);assert.equal(follow.step,'provider-result');
});
test('V72 SD11 wrong Shopify line is rejected without mutation and any migrated mismatch stays unverified',()=>{
 const {db,ticket,linked}=setup();const before=structuredClone(ticket);
 assert.throws(()=>linked(ticket,2),/item does not match/);assert.deepEqual(ticket,before);
 linked();assert(verifiedShopifyContext(db,ticket).valid);
 ticket.productId='SKU-4';ticket.shopifyLink.caseProductId='SKU-4';assert(!verifiedShopifyContext(db,ticket).valid);
});
test('V72 SD11 question-only products restrict links while multi-product comparisons permit either selected item',()=>{
 const {db,ticket,linked}=setup();
 ticket.productId='';ticket.questions=[{productIds:['SKU-1']}];
 assert.throws(()=>linked(ticket,2),/item does not match/);
 ticket.questions[0].productIds.push('SKU-4');linked(ticket,2);
 assert.equal(verifiedShopifyContext(db,ticket).line.portalProductId,'SKU-4');
 assert(verifiedShopifyContext(db,ticket).valid);
 ticket.questions[0].productIds.pop();assert(!verifiedShopifyContext(db,ticket).valid);
});
test('V72 SD19 rejected revised evidence retained in history while complete original allocation becomes effective',()=>{
 const {request,decide,revise,head}=setup();const r=request();decide(r);
 const fields=['goods','shipping','status','approverId','requesterId','revision','requestedAt','ledgerBaseVersion','reason','evidence','decisionNote','authorization','requestedScope'];
 const before=structuredClone(fields.map(k=>r[k]));
 revise(r);decide(r,'Reject',head);
 assert.deepEqual(fields.map(k=>r[k]),before);
 assert.equal(r.history.at(-1).proposal.approverId,head.id);assert.equal(r.history.at(-1).proposal.evidence,'Invoice B');
 revise(r);assert.equal(r.revision,3);
});
for(const action of ['Approve','Reject'])test('V72 SD25 '+action+' a Shopify allocation on another ticket without changing the original manual settlement',()=>{
 const {db,ticket,request,decide,pay,additional,service,linked}=setup();
 const original=service('MANUAL'),a=request({requestId:original.id});decide(a);pay(a);
 const first=structuredClone(a),ledger=db.refundLedgers.find(l=>l.id===a.ledgerId),snapshot=structuredClone(ledger);
 const second={...structuredClone(ticket),id:'TEST-72-B',order:'1001'};db.tickets.push(second);linked(second);
 const b=additional(a,service('SHOPIFY',second),2);
 assert.deepEqual(ledger,snapshot);assert.equal(finance.refundResolutionIssue(db,ticket.id),'');
 decide(b,action);if(action==='Approve'){pay(b);assert.equal(finance.refundOrderBalance(db,b).paid,3);}
 else assert.deepEqual(ledger,snapshot);
 assert.deepEqual(a,first);assert.equal(finance.refundScopeIssue(db,a),'');assert.equal(finance.refundResolutionIssue(db,ticket.id),'');
});
