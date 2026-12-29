// Manual records only: no provider submission, payment or external integration.
// version is mandatory optimistic concurrency; history snapshots are append-only.
import {validateCredit,pendingPaymentCheck} from './finance-ledger.js?v=v74-20261229-md1';
import {TaskBook,stamp} from './operations.js?v=v74-20261229-md1';
import {requireAction,eligibleUser} from './workflow-access.js?v=v74-20261229-md1';
const copy=x=>JSON.parse(JSON.stringify(x));
function immutable(x){if(x&&typeof x==='object'){Object.values(x).forEach(immutable);Object.freeze(x);}return x;}
const snapshot=d=>({status:d.status,proof:d.proof||'',notes:d.notes||'',submitted:!!d.submitted,submittedAt:d.submittedAt||null,providerClosedAt:d.providerClosedAt||null,customerNotice:d.customerNotice||null,ownerId:d.ownerId||'',due:d.due||null,nextCheck:d.nextCheck||null,providerDeadline:d.providerDeadline||null,latestSubmissionAt:d.latestSubmissionAt||null,lastProviderUpdate:d.lastProviderUpdate||null,settlement:d.settlement||null,bankCredit:d.bankCredit||0,...(d.providerPaymentId?{providerPaymentId:d.providerPaymentId,currency:d.currency,capturedAmount:d.capturedAmount}:{})});
const clock=(at)=>{if(!at||!Number.isFinite(new Date(at).getTime()))throw Error('A valid recorded time is required.');return new Date(at).toISOString();};
function occurrence(value,at){const v=stamp(value||at);if(!Number.isFinite(new Date(v).getTime())||new Date(v)>new Date(at))throw Error('The event time must be valid and cannot be in the future.');return v;}
function deadline(value,at){const v=stamp(value);if(!Number.isFinite(new Date(v).getTime())||new Date(v)<=new Date(at))throw Error('Choose a future internal follow-up time.');return v;}
function evidenceReminder(nextCheck,providerDeadline,at){if(new Date(providerDeadline)>new Date(at)&&new Date(nextCheck)>new Date(providerDeadline))throw Error('The evidence check must be no later than the provider deadline.');}
function owner(db,id,grant,t){const u=db.users.find(u=>u.id===id);if(!eligibleUser(db,u,grant,t))throw Error('Choose an active owner with the required access in this country.');return u;}
function append(d,u,action,before,at,occurredAt,extra={}){d.history.push(immutable(copy({action,actorId:u.id,actor:u.name,at,recordedAt:at,occurredAt,before,after:snapshot(d),...extra})));}
function book(db,u,at){db.tasks||=[];db.taskNext||=0;return new TaskBook(db,{clock:()=>at,actor:()=>u});}
function validateCompletion(db,u,id,actual,at){const probe=book(copy(db),u,at);for(const task of probe.open().filter(t=>t.sourceType==='dispute'&&t.sourceId===id))probe.finish(task,'Validation only','completed',actual);}
export function initialiseDisputes(db){
 db.disputes||=[];
 for(const d of db.disputes){const t=db.tickets.find(t=>t.id===d.ticketId);if(t){d.orderReference??=t.order||'';d.brand??=t.brand;d.country??=t.country;}d.version??=1;d.ownerId??=db.users.find(u=>u.name===d.owner)?.id||'';d.history??=[immutable(copy({action:'Imported snapshot',at:null,recordedAt:null,occurredAt:null,actorId:null,after:snapshot(d),note:'Earlier dispute event history is unavailable.'}))];}
 return db.disputes;
}
export const DISPUTE_UPDATES=['Evidence pack draft','Evidence actually submitted','Provider confirmed closed'];
export function createDispute(db,u,{ticketId,externalReference,provider='',kind='Chargeback',providerDeadline,ownerId,nextCheck,notes,proof,at,reviewTaskId}){
 const t=db.tickets.find(t=>t.id===ticketId);if(!t)throw Error('Link the dispute to an existing ticket.');u=requireAction(db,u,'dispute',t);at=clock(at);
 const pending=pendingPaymentCheck(db,t);
 if(pending&&pending.id!==reviewTaskId)throw Error('Open Verify payment against '+pending.id+' to check the report before registration.');
 const reference=String(externalReference||'').trim(),service=String(provider||'').trim();
 if(!reference||!notes?.trim()||!proof?.trim())throw Error('Record the provider reference, case notes and supporting evidence.');
 const providerDue=stamp(providerDeadline);if(!Number.isFinite(new Date(providerDue).getTime()))throw Error('Record the actual provider deadline.');
 if((db.disputes||[]).some(d=>String(d.externalReference||'').trim().toLowerCase()===reference.toLowerCase()&&String(d.provider||'').trim().toLowerCase()===service.toLowerCase()))throw Error('This provider dispute reference is already recorded.');
 if(!['Chargeback','Inquiry','Reported - verify'].includes(kind))throw Error('Select chargeback, inquiry or reported dispute.');const assigned=owner(db,ownerId,'dispute',t),due=deadline(nextCheck,at);evidenceReminder(due,providerDue,at);
 let n=1;while((db.disputes||[]).some(d=>d.id==='DIS-M-'+n))n++;
 const d={id:'DIS-M-'+n,ticketId:t.id,kind,brand:t.brand,country:t.country,sourceOrderId:t.shopifyLink?.invalidatedAt?undefined:t.shopifyLink?.orderId,storeId:t.shopifyLink?.invalidatedAt?undefined:t.shopifyLink?.storeId,orderReference:t.order||(!t.shopifyLink?.invalidatedAt&&t.shopifyLink?.orderName)||'',externalReference:reference,provider:service,providerDeadline:providerDue,ownerId:assigned.id,owner:assigned.name,due:providerDue,nextCheck:due,status:'Evidence needed',proof:proof.trim(),notes:notes.trim(),submitted:false,version:1,createdAt:at,createdBy:u.id,history:[],synthetic:true};
 append(d,u,'Dispute registered',null,at,at,{proof:d.proof,notes:d.notes});(db.disputes||=[]).push(d);
 const task=book(db,u,at).create({ticketId:t.id,sourceType:'dispute',sourceId:d.id,step:'evidence',title:'Prepare dispute evidence before provider deadline',ownerId:assigned.id,dueAt:providerDue});task.remindAt=due;return d;
}
export function updateDispute(db,id,u,{expectedVersion,result,proof,notes,occurredAt,nextCheck,ownerId,customerOwnerId,at,eventId='',settlement='',bankCredit='',currency,capturedAmount,externalReference,allowRevision=false}){
 const d=db.disputes?.find(d=>d.id===id),t=db.tickets.find(t=>t.id===d?.ticketId);if(!d||!t)throw Error('Open an existing linked dispute.');u=requireAction(db,u,'dispute',t);at=clock(at);
 if(expectedVersion!==(d.version??1))throw Error('This dispute changed. Reopen the latest record.');
 if(d.status==='Provider confirmed closed')throw Error('The provider outcome is already closed. Record the customer update separately.');
 if(!DISPUTE_UPDATES.includes(result)||!proof?.trim()||!notes?.trim())throw Error('Select an update and record its evidence and notes.');
 if(d.submitted&&result==='Evidence pack draft')throw Error('Submitted evidence cannot be changed back to a draft.');
 const actual=occurrence(occurredAt,at),due=deadline(nextCheck,at),closing=result==='Provider confirmed closed';
 const receipt=String(eventId||proof).trim();
 if(result==='Evidence actually submitted'&&d.submitted){
  if(!eventId||d.submissionIds?.includes(receipt)){
   append(d,u,'Duplicate confirmation ignored',snapshot(d),at,actual,{eventId:receipt,proof:proof.trim(),notes:notes.trim()});
   return d;
  }
  if(/shopify/i.test(d.provider)||!allowRevision)throw Error('The original submission is locked. Record a revision only when a provider accepted another submission.');
  if(Date.parse(actual)<Date.parse(d.latestSubmissionAt||d.submittedAt))throw Error('A later provider revision cannot predate the first submission.');
 }
 if(closing){
  if(!['No bank credit','Customer credited'].includes(settlement))throw Error('Confirm the bank outcome before releasing the payment hold.');
  if(settlement==='Customer credited'&&(!/^\d+(?:\.\d{1,2})?$/.test(String(bankCredit))||!Number.isFinite(Number(bankCredit))||Number(bankCredit)<=0||Number(bankCredit)>100000000))throw Error('Record the actual amount the bank credited in the original payment currency.');
  if(d.submittedAt&&Date.parse(actual)<Date.parse(d.latestSubmissionAt||d.submittedAt))throw Error('The provider closure cannot predate a confirmed submission.');
 }
 const candidate=d.externalReference?d:{...d,externalReference:String(externalReference||'').trim()};
 if(closing&&!d.externalReference&&candidate.externalReference&&db.disputes.some(x=>x!==d&&x.externalReference?.toLowerCase()===candidate.externalReference.toLowerCase()))throw Error('This dispute reference is already recorded.');
 if(closing&&settlement==='Customer credited'&&d.paymentReference&&d.currency&&currency&&currency!==d.currency)throw Error('Check the verified payment currency before recording a credit.');
 if(closing&&settlement==='Customer credited'&&d.amount&&Number(bankCredit)>d.amount)throw Error('The credit exceeds the amount confirmed on this dispute. Reconcile the provider evidence.');
 const credit=closing&&settlement==='Customer credited'?validateCredit(db,candidate,bankCredit,{currency,capturedAmount}):null;
 if(result==='Evidence pack draft')evidenceReminder(due,d.providerDeadline,at);
 const assigned=closing?owner(db,customerOwnerId||db.users.find(x=>x.roles.includes('cs')&&eligibleUser(db,x,'work',t))?.id||db.users.find(x=>eligibleUser(db,x,'work',t))?.id,'work',t):owner(db,ownerId||d.ownerId,'dispute',t);
 if(result!=='Evidence pack draft')validateCompletion(db,u,d.id,actual,at);
 initialiseDisputes(db);const before=snapshot(d);
 Object.assign(d,{status:closing?'Provider confirmed closed':result==='Evidence actually submitted'?'Submitted; awaiting decision':'Draft prepared',proof:proof.trim(),notes:notes.trim(),version:d.version+1,ownerId:assigned.id,owner:assigned.name,due:result==='Evidence pack draft'?d.providerDeadline:due,nextCheck:due,updatedAt:at});
 if(result==='Evidence actually submitted'){d.submitted=true;d.submittedAt??=actual;d.latestSubmissionAt=actual;d.lastProviderUpdate=actual;(d.submissionIds??=[]).push(receipt);}
 if(closing){if(credit)Object.assign(d,credit,{externalReference:candidate.externalReference});d.settlement=settlement;d.bankCredit=settlement==='Customer credited'?Number(bankCredit):0;d.lastProviderUpdate=actual;d.providerClosedAt=actual;d.customerNotice=null;}
 append(d,u,result,before,at,actual,{eventId:receipt,proof:proof.trim(),notes:notes.trim()});
 const tasks=book(db,u,at);
 if(result==='Evidence pack draft'){
  const task=tasks.create({ticketId:t.id,sourceType:'dispute',sourceId:d.id,step:'evidence',title:'Complete and submit dispute evidence',ownerId:assigned.id,dueAt:d.providerDeadline});
  if(task.ownerId!==assigned.id)tasks.revise(task,{ownerId:assigned.id,dueAt:task.dueAt,reason:notes.trim()});
  task.remindAt=due;tasks.event(task,'Evidence draft updated',{nextCheck:due,providerDeadline:d.providerDeadline});tasks.check();tasks.sync();
 }else{
  // Provider occurrence and staff entry are separate facts. TaskBook retains the
  // recorded clock while correcting any provisional missed-deadline flag.
  for(const task of tasks.open().filter(t=>t.sourceType==='dispute'&&t.sourceId===d.id))tasks.finish(task,result,'completed',actual);
  tasks.create({ticketId:t.id,sourceType:'dispute',sourceId:d.id,step:closing?'customer-update':'provider-result',title:closing?'Inform customer of the dispute outcome':'Check the external dispute outcome',ownerId:assigned.id,dueAt:due});
 }return d;
}
export function recordDisputeCustomerNotice(db,id,u,{evidence,at,occurredAt}={}){
 const d=db.disputes?.find(d=>d.id===id),t=db.tickets.find(t=>t.id===d?.ticketId);if(!d||!t)throw Error('Open an existing linked dispute.');u=requireAction(db,u,'work',t);at=clock(at);
 if(d.status!=='Provider confirmed closed')throw Error('Record the provider outcome before the final customer update.');
 if(d.customerNotice)throw Error('The final customer update is already recorded.');
 if(!evidence?.trim())throw Error('Record evidence of the customer update.');
 const actual=occurrence(occurredAt,at);if(d.providerClosedAt&&new Date(actual)<new Date(d.providerClosedAt))throw Error('The customer update cannot predate the provider outcome.');
 validateCompletion(db,u,d.id,actual,at);
 initialiseDisputes(db);const before=snapshot(d);d.customerNotice=immutable({at:actual,recordedAt:at,actorId:u.id,actor:u.name,evidence:evidence.trim()});d.version++;append(d,u,'Customer informed',before,at,actual,{evidence:evidence.trim()});const tasks=book(db,u,at);for(const task of tasks.open().filter(t=>t.sourceType==='dispute'&&t.sourceId===d.id))tasks.finish(task,'Customer informed of the provider outcome','completed',actual);return d;
}
export function disputeResolutionIssue(db,ticketId){
 const reviews=(db.tasks||[]).filter(x=>x.paymentReview?.ticketIds.includes(ticketId));
 if(reviews.some(x=>x.status!=='completed'||!x.paymentReview.verifiedBy))return 'Finance must verify the reported payment dispute before resolving.';
 const links=reviews.map(x=>x.paymentReview.disputeId).filter(Boolean);
 if(links.some(id=>!db.disputes.some(d=>d.id===id)))return 'Check the linked dispute record before resolving.';
 const records=(db.disputes||[]).filter(d=>d.ticketId===ticketId||links.includes(d.id));
 if(records.some(d=>d.status!=='Provider confirmed closed'))return 'A payment dispute is still unresolved. Record the actual provider outcome before resolving.';
 if(records.some(d=>!d.customerNotice))return 'Record the customer update for every closed dispute before resolving.';
 return '';
}
