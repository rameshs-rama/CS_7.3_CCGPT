// MD-06/07. All checks use synthetic records. A customer report is never
// evidence of a provider dispute. The finance task predates any dispute.
import {istDate,TaskBook,future,stamp,managerMayDecide} from './operations.js?v=v74-20261229-md1';
import {eligibleUser,requireAction,reopenTicket} from './workflow-access.js?v=v74-20261229-md1';
import {samePayment,creditEvidence,cents} from './finance-ledger.js?v=v74-20261229-md1';
import {createDispute} from './disputes.js?v=v74-20261229-md1';
import {v7Log} from './v7-config.js?v=v74-20261229-md1';
import {safetyEvidence} from './triage-signals.js?v=v74-20261229-md1';

const book=(db,u,at)=>new TaskBook(db,{clock:()=>at,actor:()=>u});
const info=(db,id)=>db.tickets.find(t=>t.id===id);
const orderOf=t=>String(t?.order||(!t?.shopifyLink?.invalidatedAt&&t?.shopifyLink?.orderName)||'').trim();
const refOf=m=>m.key||m.id;
export const paymentReviews=db=>(db.tasks||[]).filter(task=>task.step==='verify-payment');
const openReviews=db=>paymentReviews(db).filter(task=>task.status==='open');

export function keepUrgentOpen(db,t,u,at){
 t.priority='High';
 if(reopenTicket(t)){
  t.status='Open';
  v7Log(db,t,u,'Urgent case reopened','Previous resolution retained. New customer evidence needs review.',at);
 }
}

export function safetyRecord(db,t,m,u,at,task){
 keepUrgentOpen(db,t,u,at);
 const detail={...safetyEvidence(t,m),evidenceId:refOf(m),triageStatus:'Manager review'};
 Object.assign(m.escalation,detail);
 task.safetyReview={...detail,raisedBy:u.id,at};
}
export function safetyDecision(task,m){
 if(!task.safetyReview)return;
 const {decision,reason,reviewedAt,reviewedBy}=m.escalation;
 m.escalation.triageStatus='Customer outcome due';
 Object.assign(task.safetyReview,{decision,reason,reviewedAt,reviewedBy,triageStatus:m.escalation.triageStatus});
}
export function safetyOutcome(db,m,proof){
 if(m?.escalation?.kind!=='Safety'||!m.escalation.reviewedBy)return;
 const task=db.tasks.find(x=>x.id===m.escalation.taskId);
 if(!task?.safetyReview)return;
 const customerOutcome={actorId:proof.actorId,at:proof.at,recordedAt:proof.recordedAt||proof.at,channel:proof.channel||'Email',reference:proof.reference||proof.id};
 m.escalation.triageStatus='Outcome recorded';
 Object.assign(task.safetyReview,{customerOutcome,triageStatus:m.escalation.triageStatus});
}
// Count a ticket once by first safety flag, including reviewed and cleared
// incidents. A repeated message can still require its own manager decision.
export function safetySummary(db,u,from,to,match=()=>true){
 const user=db.users.find(x=>x.id===u?.id);
 const grouped=new Map(),incidents=new Map();
 for(const task of db.tasks||[]){
  const t=info(db,task.ticketId);
  if(!task.safetyReview||!t||t.test||!managerMayDecide(user,t)||!eligibleUser(db,user,'insights',t))continue;
  if(!incidents.has(t.id))incidents.set(t.id,[]);
  incidents.get(t.id).push(task);
 }
 for(const [id,tasks] of incidents){
  const t=info(db,id),first=tasks[0],day=istDate(first.safetyReview.at);
  if(!match(first)||day<from||day>to)continue;
  const products=new Set([t.sku,t.shopifyLink?.snapshot?.line?.sku,...(t.questions||[]).flatMap(q=>q.productIds||[]).map(id=>db.masters?.Products?.find(p=>p.id===id)?.sku)].filter(Boolean));
  if(!products.size)products.add('Not identified');
  for(const sku of products){
   const key=JSON.stringify([t.country,sku]),row=grouped.get(key)||{country:t.country,sku,cases:0,open:0,reviewed:0,actions:0,cleared:0,awaitingOutcome:0,completed:0,reviewMinutes:0};
   row.cases++;
   if(tasks.some(x=>!x.safetyReview.reviewedAt))row.open++;
   else if(tasks.some(x=>!x.safetyReview.customerOutcome))row.awaitingOutcome++;
   else row.completed++;
   if(first.safetyReview.reviewedAt){
    row.reviewMinutes+=Math.max(0,Date.parse(first.safetyReview.reviewedAt)-Date.parse(first.safetyReview.at))/60000;
    row.reviewed++;
   }
   if(tasks.some(x=>x.safetyReview.decision==='Escalation action completed'))row.actions++;
   else if(tasks.every(x=>x.safetyReview.decision==='Reviewed and cleared'))row.cleared++;
   grouped.set(key,row);
  }
 }
 return [...grouped.values()].map(row=>({...row,meanMinutes:row.reviewed?Math.round(row.reviewMinutes/row.reviewed):null,repeats:row.sku==='Not identified'?null:row.cases-1}));
}

const linkedTasks=(db,review)=>db.tasks.filter(t=>review.safetyTaskIds.includes(t.id));
const reviewScope=(db,review,u)=>review.ticketIds.every(id=>info(db,id)&&eligibleUser(db,u,'dispute',info(db,id)));
export function mayVerify(db,task,u){
 const actor=db.users.find(x=>x.id===u?.id),review=task.paymentReview;
 return !!actor&&reviewScope(db,review,actor)&&!linkedTasks(db,review).some(x=>x.ownerId===actor.id||x.safetyReview?.reviewedBy===actor.id);
}
function assignFinance(db,task,at){
 const review=task.paymentReview,eligible=db.users.filter(x=>mayVerify(db,task,x));
 const owner=eligible.find(x=>x.roles.includes('finance'))||eligible[0];
 const backup=db.users.find(x=>x.id!==owner?.id&&x.roles.includes('super')&&x.status==='Active');
 const old=task.ownerId;
 task.ownerId=owner?.id||'';
 task.backupId=backup?.id||'';
 if(old!==task.ownerId){review.version++;task.history.push({at,actorId:'system',actor:'Workflow',action:'Finance review routed',fromId:old,toId:task.ownerId});}
 if(!task.ownerId||Date.parse(at)>Date.parse(task.dueAt)){
  if(!review.escalatedAt){
   review.escalatedAt=at;
   task.history.push({at,actorId:'system',actor:'Workflow',action:'Finance review escalated',reason:!task.ownerId?'No separate eligible Finance owner. Restore eligible access.':'Internal verification check overdue.'});
  }
 }
}
export function checkPaymentReviews(db,at){
 for(const task of openReviews(db))assignFinance(db,task,at);
}
export function referPayment(db,t,m,u,at){
 keepUrgentOpen(db,t,u,at);
 const ledger=book(db,u,at);
 let task=openReviews(db).find(item=>{
  const p=item.paymentReview;
  return p.ticketIds.includes(t.id)||samePayment(db,p,t)||samePayment(db,info(db,item.ticketId),t);
 });
 if(!task){
  const id='VERIFY-'+(db.taskNext+1);
  task=ledger.create({ticketId:t.id,sourceType:'dispute',step:'verify-payment',sourceId:id,ownerId:'',dueAt:future(1,at),title:'Urgent · Finance to verify bank dispute and actual provider deadline'});
  task.paymentReview={ticketId:t.id,ticketIds:[],status:'Verify payment',orderReference:orderOf(t),brand:t.brand,country:t.country,sourceOrderId:t.shopifyLink?.invalidatedAt?undefined:t.shopifyLink?.orderId,storeId:t.shopifyLink?.invalidatedAt?undefined:t.shopifyLink?.storeId,
   safetyTaskIds:[],evidenceIds:[],nextCheck:task.dueAt,providerDeadline:null,version:0,history:[]};
  task.remindAt=at;
 }
 const r=task.paymentReview,key=refOf(m);
 if(r.evidenceIds.includes(key))return task;
 if(!r.ticketIds.includes(t.id))r.ticketIds.push(t.id);
 if(m.escalation?.kind==='Safety'&&!r.safetyTaskIds.includes(m.escalation.taskId))r.safetyTaskIds.push(m.escalation.taskId);
 r.version++;r.evidenceIds.push(key);m.paymentReviewTaskId=task.id;
 assignFinance(db,task,at);
 r.history.push({at,actorId:u.id,action:'Verification requested',evidenceId:key,ticketId:t.id,ownerId:task.ownerId});
 ledger.sync();
 v7Log(db,t,u,'Finance review requested',task.id+' · '+(task.ownerId?ledger.owner(task.ownerId):'No eligible owner. Escalated to Super Admin.')+' · Report only. Hold related refunds until verified. No provider deadline assumed.',at);
 return task;
}
export function matchingDisputes(db,task){
 const p=task.paymentReview,t=info(db,task.ticketId);
 return (db.disputes||[]).filter(d=>p.ticketIds.includes(d.ticketId)||samePayment(db,p,d)||samePayment(db,t,d));
}
export const PAYMENT_RESULTS=['No dispute found','Link existing dispute','Register confirmed dispute'];
export function verifyPayment(db,id,supplied,values,at){
 const task=paymentReviews(db).find(x=>x.id===id),r=task?.paymentReview,t=info(db,task?.ticketId);
 if(!r||!t||task.status!=='open'||r.version!==values.version||values.ticketVersion!==t.version)throw Error('This review changed. Open the latest Finance task.');
 const u=requireAction(db,supplied,'dispute',t);
 if(!mayVerify(db,task,u))throw Error('A separate authorised Finance reviewer must verify this payment.');
 const proof=String(values.proof||'').trim(),result=values.result;
 if(proof.length<3||proof.length>250||values.confirmed!==true||!PAYMENT_RESULTS.includes(result))throw Error('Confirm the provider check, select its outcome and record a meaningful evidence reference.');
 if(!Number.isFinite(Date.parse(at))||Date.parse(at)<Date.parse(task.createdAt))throw Error('Check the Finance review time.');
 const related=matchingDisputes(db,task);
 let d=null;
 if(result!=='No dispute found'){
  const order=orderOf(t),currency=String(values.currency||'').toUpperCase(),amount=cents(values.amount),payment=creditEvidence(db,t);
  const paymentReference=String(values.paymentReference||'').trim();
  if(!order||r.orderReference&&!samePayment(db,r,t)||r.ticketIds.some(x=>!samePayment(db,t,info(db,x))))throw Error('Verify the same original order on the linked tickets before confirming a dispute.');
  const expectedCurrency=payment.currency||({'United States':'USD','United Kingdom':'GBP','France':'EUR'})[t.country];
  if(!paymentReference||paymentReference.length>150||amount<=0||currency!==expectedCurrency||payment.capturedAmount&&amount>cents(payment.capturedAmount))throw Error('Check the payment reference, currency and disputed amount against the original payment.');
  if(result==='Link existing dispute'){
   d=related.find(item=>item.id===values.disputeId);
   const source=info(db,d?.ticketId);
   if(!d||!source||!samePayment(db,d,t)||!eligibleUser(db,u,'dispute',source)||!Number.isFinite(Date.parse(d.providerDeadline))||d.kind==='Reported - verify'||!d.externalReference)throw Error('Select a verified matching dispute with its original provider reference and deadline.');
   if(d.amount&&cents(d.amount)!==amount||d.currency&&d.currency!==currency||d.paymentReference&&d.paymentReference!==paymentReference)throw Error('The payment details differ from the existing dispute. Reconcile them before linking.');
  }else{
   if(related.some(x=>x.status!=='Provider confirmed closed'))throw Error('An existing dispute needs checking. Link its original provider record.');
   if(!values.provider||!values.providerDeadline||!Number.isFinite(Date.parse(stamp(values.providerDeadline))))throw Error('Record the actual deadline from the provider.');
   d=createDispute(db,u,{...values,at,ticketId:t.id,ownerId:u.id,kind:'Chargeback',notes:'Finance verified '+currency+' '+(amount/100)+' against '+paymentReference,proof,reviewTaskId:task.id});
  }
  Object.assign(d,{paymentReference,currency,amount:amount/100});
  (d.history??=[]).push(Object.freeze({at,recordedAt:at,occurredAt:at,actor:u.name,actorId:u.id,action:'Payment verified',proof,notes:currency+' '+(amount/100)+' · '+paymentReference+' · '+task.id}));
  d.version=(d.version||1)+1;
  Object.assign(r,{orderReference:order,disputeId:d.id,externalReference:d.externalReference,providerDeadline:d.providerDeadline,paymentReference,currency,amount:d.amount});
 }else if(related.some(x=>x.status!=='Provider confirmed closed'))throw Error('A matching open dispute is already recorded. Check the provider evidence before linking.');
 Object.assign(r,{status:result,checkedAt:at,verifiedBy:u.id,proof,version:r.version+1});
 r.history.push({at,actorId:u.id,action:result,proof,disputeId:d?.id,providerDeadline:d?.providerDeadline});
 const ledger=book(db,u,at);
 ledger.finish(task,result+' · '+(d?.id||proof));
 for(const id of r.ticketIds){
  const ticket=info(db,id);
  v7Log(db,ticket,u,'Finance review completed',task.id+' · '+result+' · '+(d?.id||proof)+' · No money transferred.',at);
 }
 return {task,dispute:d};
}
