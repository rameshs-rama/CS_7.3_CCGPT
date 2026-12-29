import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initAIAccess} from '../dist/access-v7.js';
import {initKnowledge} from '../dist/knowledge-v7.js';
import {initAI,generateAIDraft,reviewAIDraft,reviewFlags} from '../dist/ai-assist-v7.js';
import {initEmail,receiveEmail,classifyEmailTicket,markEmailReviewed} from '../dist/email-v7.js';
import {setMarket} from '../dist/market-routing.js';
import {reviewEmailConcern,recordOutsideReply,flagEmailConcern,recordContactOutcome} from '../dist/email-outcomes.js';
import {holdSafety} from '../dist/manual-intake.js';
import {demoDataExport} from '../dist/cs-records.js';
import {resolutionIssue} from '../dist/replacements.js';
import {initCloudTalk,startOutboundCall,simulateCallEvent,recordCallDisposition} from '../dist/cloudtalk-v7.js';
import {initialiseDisputes,updateDispute,createDispute,disputeResolutionIssue,recordDisputeCustomerNotice} from '../dist/disputes.js';
import * as fin from '../dist/finance.js';
import {validateTicketStatus} from '../dist/workflow-access.js';
import {verifyPayment,safetySummary,paymentReviews,checkPaymentReviews} from '../dist/triage.js';

const at=n=>new Date(Date.UTC(2026,11,29,10,n)).toISOString();
const dual='I opened a chargeback. Is the leaking unit safe to use?';
function setup(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at(0));prepareV7(db,at(0));initAIAccess(db);initKnowledge(db,at(0));
 const [admin,cs,,uk,head,warehouse,finance]=db.users;
 const flow=new TaskBook(db,{clock:()=>at(0),actor:()=>cs});flow.seed();
 fin.initialiseFinance(db);initialiseDisputes(db);initEmail(db,at(0));initAI(db,at(0));initCloudTalk(db);
 let seq=0;
 const send=(text=dual,market='uk',args={})=>receiveEmail(db,{id:'MD-'+(++seq),threadId:'thread-'+seq,from:'test@example.com',subject:'My tap',mailboxId:market,text,...args},cs,at(0));
 function claim(t){
  t.workerId=cs.id;t.worker=cs.name;
  const n=db.categoryNodes.find(x=>x.name==='Dimensions');
  classifyEmailTicket(db,t.id,cs,{baseVersion:t.version,queryTypeId:n.queryTypeId,mainCategoryId:n.parentId,childCategoryId:n.id,productId:'SKU-1'},at(1));
  markEmailReviewed(db,t.id,cs,{baseVersion:t.version},at(1));
 }
 const inspect=(t,m,u=head)=>reviewEmailConcern(db,t.id,u,{baseVersion:t.version,manual:!!m.manual,messageId:m.id,reason:'Safety team checked the recording',decision:'Escalation action completed',confirmed:true},at(2));
 const reply=(t,m)=>(m.manual?recordContactOutcome:recordOutsideReply)(db,t.id,cs,{baseVersion:t.version,messageId:m.id,contactAt:'2026-12-29T15:33',confirmed:true,channel:'Phone',reference:'Simulated call record 123'},at(3));
 const summary=()=>safetySummary(db,head,'2026-12-29','2026-12-29');
 const verify=(task,values={},u=finance)=>verifyPayment(db,task.id,u,{version:task.paymentReview.version,ticketVersion:db.tickets.find(t=>t.id===task.ticketId).version,result:'No dispute found',proof:'Provider statement 76',confirmed:true,...values},at(2));
 const register=(task,values={})=>verify(task,{result:'Register confirmed dispute',provider:'Shopify Payments',paymentReference:'PAY-UK-88',amount:'200',currency:'GBP',externalReference:'DISP-21',providerDeadline:at(50),nextCheck:at(14),...values}).dispute;
 const update=(d,result,params={})=>updateDispute(db,d.id,finance,{expectedVersion:d.version,result,proof:'Provider evidence 32',notes:'Bank confirmed',nextCheck:at(54),at:at(5),...params});
 const close=t=>{
  assert.equal(resolutionIssue(db,t.id,flow.open(t.id)),'');
  validateTicketStatus(db,cs,t,'Resolved','All outcomes confirmed');t.status='Resolved';t.resolvedAt=at(8);
  validateTicketStatus(db,cs,t,'Closed','All notices sent');t.status='Closed';
 };
 return {db,admin,cs,head,uk,warehouse,finance,flow,send,claim,inspect,reply,summary,verify,register,update,close};
}
test('MD-06-T01 · English and French reports retain evidence and require a human decision and outcome',()=>{
 const f=setup();
 for(const [text,language,signal] of [['My child is bleeding after using the tap','English','Bleeding'],['My son burnt his hand','English','Burn'],['Mon enfant saigne','French','Bleeding']]){
  const {ticket:t,message:m}=f.send(text);
  const task=f.flow.get(m.escalation.taskId);
  assert.equal(m.text,text);assert.equal(t.priority,'High');assert.equal(m.escalation.kind,'Safety');
  assert.equal(task.safetyReview.language,language);assert.equal(task.safetyReview.signal,signal);assert.equal(task.safetyReview.evidenceId,m.key);
  assert.equal(task.dueAt,at(0));assert.ok(task.ownerId&&task.backupId&&task.ownerId!==task.backupId);
  f.claim(t);
  const d=generateAIDraft(f.db,t.id,f.cs,{baseVersion:t.version},at(2));assert(d.requiresHandoff);
  assert.throws(()=>reviewAIDraft(f.db,d.id,f.cs,{baseVersion:t.version,action:'approve',text:'Routine reply'},at(3)),/handoff/);
  assert.throws(()=>f.inspect(t,m,f.cs),/Manager/);assert.throws(()=>f.reply(t,m),/manager/i);
  assert.throws(()=>f.flow.finish(task,'Close now'),/manager/);assert.match(resolutionIssue(f.db,t.id,[]),/manager/);
 }
 assert.equal(f.db.v7.outbox.length,0);assert.equal(f.summary()[0].cases,3);assert.equal(f.summary()[0].repeats,2);
 assert.deepEqual(safetySummary(f.db,f.cs,'2026-12-01','2026-12-31'),[]);
});
test('MD-06-T02 · Equipment failure alone does not infer injury and manual escalation stays available',()=>{
 const f=setup(),{ticket:t,message:m}=f.send('The dispenser indicator burnt out');
 assert(!m.escalation);assert.equal(f.summary().length,0);
 assert(!reviewFlags('Le voyant a brûlé').safety);
 assert(reviewFlags('Je me suis brûlé la main').safety);
 assert(reviewFlags('The fuse burnt out and my hand is bleeding').safety);
 flagEmailConcern(f.db,t.id,f.cs,{baseVersion:t.version,messageId:m.id,kind:'Safety'},at(1));
 assert.equal(m.escalation.kind,'Safety');assert.equal(f.summary()[0].open,1);
});
test('MD-06-T03 · Archived France retains its eligible pair and one urgent review after replay',()=>{
 const f=setup();
 setMarket(f.db,'COUNTRY-V7-2',f.admin,{leadId:f.head.id,backupId:f.admin.id,shift:'Weekdays 09:00 to 18:00 IST'},at(0));
 const {ticket:t,message:m,route}=f.send('Mon enfant saigne','fr');
 assert.equal(route.urgent,true);assert.equal(route.escalatedAt,at(0));
 assert.equal(m.escalation.ownerId,f.head.id);assert.equal(m.escalation.backupId,f.admin.id);
 assert(f.send(m.text,'fr',{id:m.id,threadId:m.threadId}).duplicate);assert.equal(f.flow.open(t.id).filter(x=>x.safetyReview).length,1);
 assert.throws(()=>f.inspect(t,m,f.uk),/scope/);
 assert.deepEqual(safetySummary(f.db,f.uk,'2026-12-29','2026-12-29'),[]);
});
test('MD-06-T04 · Later email, manual note and call disposition keep the original answer evidence',()=>{
 const f=setup(),{ticket:t,message:m}=f.send('Sizes?');f.claim(t);f.reply(t,m);f.close(t);
 const prior=structuredClone(m.outcome);
 const res=f.send('He scalded his hand','uk',{threadId:m.threadId});
 assert.equal(res.ticket.id,t.id);assert.equal(t.status,'Open');assert.deepEqual(m.outcome,prior);
 assert(t.previousResolutions.length);assert.equal(f.summary()[0].open,1);
 holdSafety(f.db,t,f.cs,'Client signale une brûlure',at(6),at(5));assert.equal(t.unreviewedContact.escalation.signal,'Burn');
 assert.equal(f.summary()[0].cases,1);
 const us=f.db.tickets.find(x=>x.customerId==='CUS-309');
 Object.assign(us,{country:'United States',status:'Open',workerId:f.cs.id,worker:f.cs.name,version:1,events:[]});
 const c=startOutboundCall(f.db,us.id,f.cs,{baseVersion:us.version,requestId:'test'},at(0));
 for(const outcome of ['Agent answered','Customer answered','Completed'])simulateCallEvent(f.db,c.id,f.cs,{baseVersion:c.version,eventId:'event-'+c.version,outcome},at(1));
 recordCallDisposition(f.db,c.id,f.cs,{baseVersion:c.version,disposition:'Question answered',note:'My son burnt his hand and I filed a chargeback'},at(2));
 assert.equal(f.flow.get(c.safetyReviewTaskId).safetyReview.signal,'Burn');assert.equal(paymentReviews(f.db).length,1);
});
test('MD-06-T05 · Decision alone cannot close. Dated evidence closes the hold and survives the export',()=>{
 const f=setup(),{ticket:t,message:m}=f.send('My son burnt his hand');f.claim(t);f.inspect(t,m);
 assert.match(resolutionIssue(f.db,t.id,f.flow.open(t.id)),/enquiry/);assert.equal(f.summary()[0].awaitingOutcome,1);
 f.reply(t,m);f.close(t);
 assert.equal(f.summary()[0].completed,1);assert.equal(f.summary()[0].meanMinutes,2);assert.equal(f.summary()[0].actions,1);
 const exported=demoDataExport(f.db,f.admin,at(9)).datasets.followups.find(x=>x.id===m.escalation.taskId).safetyReview;
 assert.equal(exported.reviewedBy,f.head.id);assert.equal(exported.customerOutcome.actorId,f.cs.id);assert.equal(exported.customerOutcome.at,at(3));
});
test('MD-07-T01 · Finance and Safety have simultaneous owners, internal checks and no simulated payout',()=>{
 const f=setup(),before=f.db.disputes.length,refunds=f.db.refunds.length,{ticket:t,message:m}=f.send();
 const payment=paymentReviews(f.db)[0];
 assert.equal(m.paymentReviewTaskId,payment.id);assert.equal(payment.ticketId,t.id);
 assert.equal(payment.ownerId,f.finance.id);assert.notEqual(payment.ownerId,m.escalation.ownerId);
 assert.equal(payment.paymentReview.providerDeadline,null);assert.equal(payment.paymentReview.nextCheck,at(60));assert.equal(payment.remindAt,at(0));
 assert.equal(f.db.disputes.length,before);assert.equal(f.db.refunds.length,refunds);
 assert.throws(()=>f.verify(payment,{},f.cs),/scope/);assert.throws(()=>f.flow.finish(payment,'Complete'),/Finance/);
 assert.throws(()=>f.flow.snooze(payment,15),/Finance/);assert.throws(()=>f.flow.revise(payment,{}),/Finance/);
 checkPaymentReviews(f.db,at(61));assert.equal(payment.paymentReview.escalatedAt,at(61));
});
test('MD-07-T02 · Either team finishes first. The other remains independent and blocks final closure',()=>{
 for(const financeFirst of [false,true]){
  const f=setup(),{ticket:t,message:m}=f.send(),task=paymentReviews(f.db)[0];f.claim(t);
  if(financeFirst){
   f.verify(task);assert.match(resolutionIssue(f.db,t.id,f.flow.open(t.id)),/manager/);
   f.inspect(t,m);f.reply(t,m);
  }else{
   f.inspect(t,m);f.reply(t,m);assert.match(resolutionIssue(f.db,t.id,[]),/Finance/);f.verify(task);
  }
  f.close(t);assert.equal(f.flow.open(t.id).length,0);
 }
});
test('MD-07-T03 · No actual dispute requires evidence and clears just this payment hold',()=>{
 const f=setup(),before=f.db.disputes.length,{ticket:t}=f.send(),task=paymentReviews(f.db)[0];
 const other=f.send(dual,'us').ticket;
 assert.throws(()=>f.verify(task,{proof:' '}),/evidence/);assert.throws(()=>f.verify(task,{confirmed:false}),/evidence/);
 assert.ok(fin.pendingPaymentCheck(f.db,t));f.verify(task);assert(!fin.pendingPaymentCheck(f.db,t));
 assert.ok(fin.pendingPaymentCheck(f.db,other));assert.equal(f.db.disputes.length,before);
 assert.throws(()=>f.verify(task),/changed/);assert.equal(task.paymentReview.verifiedBy,f.finance.id);
 assert.match(resolutionIssue(f.db,t.id,[]),/conversation/i);
});
test('MD-07-T04 · Replayed messages and confirmations preserve one original dispute, submission and deadline',()=>{
 const f=setup(),{ticket:t,message:m}=f.send(),task=paymentReviews(f.db)[0];t.order='MD-ORDER';
 assert(f.send(dual,'uk',{id:m.id,threadId:m.threadId}).duplicate);
 const t2=f.send('An order question').ticket;t2.order='#md-order';
 f.send(dual,'uk',{threadId:t2.email.threadId});assert.equal(paymentReviews(f.db).length,1);
 assert.equal(task.paymentReview.ticketIds.length,2);assert.throws(()=>f.register(task,{providerDeadline:''}),/deadline/);
 const d=f.register(task);assert.equal(d.amount,200);assert.equal(d.externalReference,'DISP-21');
 f.update(d,'Evidence actually submitted',{eventId:'REC-1'});f.update(d,'Evidence actually submitted',{eventId:'REC-1',at:at(6)});
 assert.equal(d.submittedAt,at(5));assert.equal(d.submissionIds.length,1);assert.equal(d.providerDeadline,at(50));
 assert.match(disputeResolutionIssue(f.db,t2.id),/unresolved/);
 const repeat=f.send('Bank dispute','uk',{threadId:m.threadId});
 const check=paymentReviews(f.db).at(-1);
 assert.throws(()=>f.register(check),/existing/);
 assert.equal(f.verify(check,{result:'Link existing dispute',disputeId:d.id,paymentReference:'PAY-UK-88',amount:'200',currency:'GBP'}).dispute,d);
 assert.equal(f.db.disputes.filter(x=>x.externalReference==='DISP-21').length,1);
 assert.equal(repeat.message.paymentReviewTaskId,check.id);
});
test('MD-07-T05 · £200 bank credit on a related ticket blocks a second payout and requires customer notice',()=>{
 const f=setup(),{ticket:t,message:m}=f.send();t.order='TEST-UK-200';f.claim(t);
 const sibling={...t,id:'SIBLING',events:[],order:'#test-uk-200',email:null,worker:f.cs.name,workerId:f.cs.id,version:1};
 f.db.tickets.push(sibling);
 const r=fin.requestRefund(f.db,f.cs,{ticketId:sibling.id,currency:'GBP',goods:200,shipping:0,reason:'Test receipt',evidence:'Confirmation',approverId:f.uk.id,at:at(1)});
 fin.verifyRefundSource(f.db,r,f.finance,{goods:200,shipping:0,proof:'Invoice and payment',at:at(1)});
 fin.decideRefund(f.db,r,f.uk,{decision:'Approve',checkedBalance:true,note:'Order verified',decisionToken:fin.refundDecisionToken(r),at:at(1)});
 const pay=()=>fin.recordRefundAttempt(f.db,r,f.finance,{amount:200,reference:'PAY-2',result:'Succeeded',proof:'Provider reference',at:at(8)});
 assert.throws(pay,/hold/);
 const d=f.register(paymentReviews(f.db)[0]);
 assert.throws(pay,/hold/);f.inspect(t,m);f.reply(t,m);
 f.update(d,'Provider confirmed closed',{settlement:'Customer credited',bankCredit:200,currency:'GBP',capturedAmount:200});
 assert.throws(pay,/credit|balance/);assert.equal(r.attempts.length,0);
 assert.match(resolutionIssue(f.db,t.id,[]),/customer update/);
 recordDisputeCustomerNotice(f.db,d.id,f.cs,{evidence:'Confirmed to customer',at:at(7)});
 fin.applyBankCredit(f.db,r,f.finance,{amount:200,disputeId:d.id,proof:'Checked bank confirmation',at:at(8)});
 assert.equal(r.paid,200);assert.throws(pay);assert.equal(r.attempts.length,1);assert.equal(r.attempts[0].creditDisputeId,d.id);f.close(t);
 const exportData=demoDataExport(f.db,f.admin,at(12)).datasets;
 const saved=exportData.disputes.find(x=>x.id===d.id);
 assert.equal(saved.paymentReference,'PAY-UK-88');assert.equal(saved.customerNotice.actorId,f.cs.id);assert.equal(saved.bankCredit,200);
});
