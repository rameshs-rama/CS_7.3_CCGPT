// Local demo controls reuse the existing ticket, Follow-ups and Logistics UI.
import {safetySummary,paymentReviews,mayVerify,matchingDisputes,PAYMENT_RESULTS,verifyPayment} from './triage.js?v=v74-20261229-md1';
import {creditEvidence} from './finance-ledger.js?v=v74-20261229-md1';
import {addContact} from './email-outcomes.js?v=v74-20261229-md1';
import {eligibleUser,requireAction} from './workflow-access.js?v=v74-20261229-md1';

export function triageUI(a){
 const {db,esc,fmt,btn,card,table,sel,field,area,now,local,future,user,flow,formModal,close,render,toast,ticket,dispute,navigate}=a;
 function verifyAction(task){
  if(task.status==='open')return mayVerify(db,task,user())?btn('Verify payment','verify-payment',task.id,'small primary'):btn('View task','task-open',task.id,'small');
  const did=task.paymentReview.disputeId;
  return did&&eligibleUser(db,user(),'dispute',ticket(task.ticketId))?btn('View dispute','dispute',did,'small'):btn('Review history','task-open',task.id,'small');
 }
 function panel(t){
  const finance=paymentReviews(db).filter(x=>x.paymentReview.ticketIds.includes(t.id));
  const concerns=db.tasks.filter(x=>x.ticketId===t.id&&x.safetyReview);
  const safety=concerns.find(x=>x.status==='open')||concerns.find(x=>!x.safetyReview.customerOutcome)||concerns.at(-1);
  const lines=[];
  if(safety){
   const r=safety.safetyReview;
   lines.push('<strong>Safety · '+esc(r.triageStatus)+'</strong> · '+esc(r.signal)+' · '+esc(r.language)+' · '+esc(flow.owner(safety.ownerId))+
    (safety.backupId?' · Backup '+esc(flow.owner(safety.backupId)):' · Backup unavailable. Ask Super Admin to restore coverage.')+
    (r.customerOutcome?' · Customer updated '+fmt(r.customerOutcome.at):'')+' '+btn('View review','task-open',safety.id,'small'));
  }
  for(const item of finance){
   const review=item.paymentReview,d=db.disputes.find(x=>x.id===review.disputeId);
   const progress=d?esc(d.status)+(d.settlement?' · '+esc(d.settlement)+(d.bankCredit?' '+esc(d.currency)+' '+esc(d.bankCredit):'')+(d.customerNotice?' · Customer informed':' · Customer notice due'):''):'';
   lines.push('<strong>Finance · '+esc(review.status)+'</strong> · '+esc(flow.owner(item.ownerId))+' · '+esc(item.id)+
    (item.status==='open'?(' · Hold related refunds. Check by '+fmt(item.dueAt)+' · Provider deadline unverified'+(review.escalatedAt?' · Escalated':'')):(' · '+fmt(review.checkedAt)+(progress?' · '+progress:'')))+' '+verifyAction(item));
  }
  if(!lines.length)return '';
  const pending=safety&&!safety.safetyReview.customerOutcome||finance.some(x=>x.status==='open');
  return '<div class="callout spaced '+(pending?'warn':'')+'">'+lines.join('<br>')+'</div>';
 }
 function queue(match){
  const items=paymentReviews(db).filter(x=>x.status==='open'&&match(x));
  if(!items.length)return '';
  return card('Finance checks · reported disputes','<p>Verify the payment before recording a provider case. These are internal check times. The bank deadline is still unknown.</p>'+
   table(['Review / ticket','Finance owner','Internal check','Action'],items.map(item=>'<tr><td>'+esc(item.id)+' '+btn(esc(item.ticketId),'ticket',item.ticketId,'link')+'</td><td>'+esc(flow.owner(item.ownerId))+'</td><td>'+fmt(item.dueAt)+(item.paymentReview.escalatedAt?' · Escalated':'')+'</td><td>'+verifyAction(item)+'</td></tr>')));
 }
 function verify(id){
  const task=paymentReviews(db).find(x=>x.id===id);
  if(!task||task.status!=='open')return toast('The Finance check is no longer open.');
  if(!mayVerify(db,task,user()))return navigate('ticket',task.ticketId);
  const r=task.paymentReview,t=ticket(task.ticketId),version=r.version,ticketVersion=t.version,order=t.order||(!t.shopifyLink?.invalidatedAt&&t.shopifyLink?.orderName)||'';
  const payment=creditEvidence(db,t),existing=matchingDisputes(db,task),choices=['Select outcome',...PAYMENT_RESULTS.filter(x=>x!=='Link existing dispute'||existing.length)];
  const inputLabel='I verified the provider record and checked the original payment. This is a demo.';
  formModal('Verify payment · '+esc(task.id),
   '<div class="wide callout">'+esc(t.id)+' · '+esc(t.country)+' · '+(order?'Order '+esc(order):'No order linked. Ask CS to verify an order on the ticket before confirming a dispute.')+
   '<br>Payment hold · Internal check '+fmt(r.nextCheck)+' · Bank deadline unverified. No funds will move.</div>'+
   sel('Provider check','result',choices)+field('Provider check reference','proof','','text','required maxlength="250"')+
   '<div id="payment-check" class="wide"></div><label class="check wide"><input type="checkbox" name="confirmed" required> '+inputLabel+'</label>','Save verification',v=>{
    const result=verifyPayment(db,id,user(),{...v,version,ticketVersion,confirmed:v.confirmed==='on'},now());
    close();render();
    if(result.dispute)dispute(result.dispute.id);
    else toast('No dispute recorded. The verification hold is cleared. Other approvals remain in place.');
   });
  const form=document.querySelector('#edit-form');
  form.elements.result.onchange=()=>{
   const result=form.elements.result.value,link=result==='Link existing dispute',create=result==='Register confirmed dispute';
   const fields=link?'<div><label for="disputeId">Existing provider record</label><select name="disputeId" id="disputeId" required>'+existing.map(d=>'<option value="'+esc(d.id)+'">'+esc(d.id+' · '+(d.externalReference||'Reference required'))+' · '+fmt(d.providerDeadline)+'</option>').join('')+'</select></div>':
    sel('Provider','provider',['Shopify Payments','PayPal','Bank / card provider','Other'])+field('Dispute reference','externalReference','','text','required')+
    field('Actual provider deadline (IST)','providerDeadline','','datetime-local','required')+field('Next internal check (IST)','nextCheck',local(future(1)),'datetime-local','required');
   form.querySelector('#payment-check').innerHTML=link||create?'<div class="form-grid">'+
    field('Original payment reference','paymentReference','','text','required maxlength="150"')+field('Disputed amount','amount','','number','required min="0.01" step="0.01"')+
    sel('Currency','currency',['GBP','USD','EUR'],payment.currency||(t.country==='France'?'EUR':t.country==='United States'?'USD':'GBP'))+fields+'</div>':'';
  };
 }
 function flag(t){
  if(!t||!eligibleUser(db,user(),'work',t))return toast('Ticket work permission is required.');
  const version=t.version;
  formModal('Flag a safety concern',area('What did the customer report?','report','','required maxlength="2000"')+
   '<div class="wide callout">A manager must assess this report. The portal will not contact the customer.</div>','Send for review',v=>{
    const u=requireAction(db,user(),'work',t);
    if(version!==t.version||!v.report?.trim())throw Error('Check the latest ticket and enter the reported concern.');
    addContact(db,t,u,v.report.trim(),now(),now(),true);
    close();render();toast('Safety review requested.');
   });
 }
 function summary(filters,match){
  if(!user().roles.some(x=>['cm','head','super'].includes(x)))return '';
  const rows=safetySummary(db,user(),filters.from,filters.to,match);
  return card('Safety and quality · manager review',
   '<p>First flag in the selected dates (IST). One case per ticket for each recorded SKU. Repeat means another flagged ticket for the same SKU and country. A flag does not establish cause.</p>'+
   (rows.length?table(['Country / SKU','Cases / repeats','Awaiting manager','Customer update due','Mean first review','Action taken / cleared','Outcomes recorded'],
    rows.map(r=>'<tr><td>'+esc(r.country)+'<span class="sub">'+esc(r.sku)+'</span></td><td>'+r.cases+' / '+(r.repeats??'—')+'</td><td>'+r.open+'</td><td>'+r.awaitingOutcome+'</td><td>'+(r.meanMinutes===null?'—':r.meanMinutes+' min')+'</td><td>'+r.actions+' / '+r.cleared+'</td><td>'+r.completed+'</td></tr>')):
    '<p class="field-hint">No matching safety flags. Include today to review new reports.</p>'));
 }
 return {panel,queue,verify,flag,summary};
}
