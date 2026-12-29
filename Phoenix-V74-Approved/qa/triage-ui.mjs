import {boot} from './replay/evidence/desk-fixture.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const rows=[];
const close=f=>{if(f.all('#modal[open]').length)f.dlg('close')};
const open=(f,id,role='U2')=>{close(f);f.role(role);f.nav('tickets');f.input('#ticket-search',id);f.act('ticket',id)};
const sample=(f,scenario,mailboxId)=>{f.nav('inbox');f.act('v7-sample');f.submit({scenario,mailboxId});return f.content('h1').split(' ')[0]};
async function test(label,run){
 const f=await boot();
 try{const outcome=await run(f);f.check();rows.push({scenario:label,result:'PASS',outcome});console.log('PASS',label,outcome);}
 catch(e){
  const error=e.stack.split('\n').slice(0,4).join('\n'),err=f.d.querySelector('#form-error')?.textContent;
  console.log('FAIL',label,error.slice(0,370),err,f.d.querySelector('#toast')?.textContent,f.d.querySelector('#note-error')?.textContent,f.d.querySelector('dialog[open]')?.textContent.slice(-185),f.all('dialog[open] select,dialog[open] input').slice(0,5).map(x=>[x.name,x.value]));
  rows.push({scenario:label,result:'FAIL',error,err});process.exitCode=1;
 }finally{f.w.close()}
}
function blocked(f){
 f.act('status');f.submit({status:'Resolved',note:'Attempt to resolve before all obligations clear'});
 assert(f.d.querySelector('#modal[open] #form-error')?.textContent,'Closing too early');const why=f.content('#form-error');close(f);return why;
}
function finance(f,id){
 open(f,id,'U7');f.act('verify-payment');
 f.submit({result:'No dispute found',proof:'Provider lookup DEMO-44',confirmed:true});assert(!f.all('#modal[open]').length);
}
function manager(f,id){
 open(f,id,'U5');f.act('v7-conversation',id);f.dlg('v7-review-concern');f.submit({reason:'Investigated with customer, logged SAF-87',confirmed:true});close(f);
}
function answered(f,id){
 open(f,id);const before=blocked(f);f.act('v7-conversation',id);f.dlg('v7-outside-answer');f.submit({reference:'SAF-87 follow-up',channel:'Phone',confirmed:true});close(f);
 f.act('task-complete');f.submit({actual:true,outcome:'Answered by phone',note:'Manager confirmed, case SAF-87'});assert(!f.all('#modal[open]').length);return before;
}
function verifyClosed(f,id,blockedBy,dual=false){
 f.finish(id);assert(!f.all('#modal[open]').length);
 const d=f.data(),t=d.tickets.find(t=>t.ticket_id===id),tasks=d.followups.filter(task=>task.ticketId===id);
 assert.equal(t.status,'Closed');assert(tasks.every(x=>x.status==='completed'));const safety=tasks.filter(x=>x.safetyReview);
 assert.equal(safety.length,1);assert.equal(safety[0].safetyReview.reviewedBy,'U5');assert.equal(safety[0].safetyReview.customerOutcome.actorId,'U2');
 if(dual)assert.equal(tasks.find(x=>x.paymentReview)?.paymentReview.verifiedBy,'U7');
 return {id,blockedBy,final:t.status,manager:safety[0].safetyReview.reviewedBy,customerOutcome:safety[0].safetyReview.customerOutcome,finance:tasks.find(x=>x.paymentReview)?.paymentReview.status,steps:tasks.map(x=>x.step)};
}
for (const first of ['Safety','Finance','French'])await test('Email · '+first+' first',f=>{
 f.role('U2');const dual=first!=='French',id=sample(f,dual?'Bank dispute or urgent safety concern':'Injury reported',dual?'uk':'fr');
 assert.match(f.content(),/Safety/);if(dual)assert.match(f.content(),/Finance/);
 f.act('claim');f.act('questions-open');f.qtopic(0);f.submit();assert(!f.all('#modal[open]').length);
 f.act('v7-conversation',id);f.dlg('v7-email-reviewed');close(f);
 const stops=[blocked(f)];
 if(first==='Finance'){finance(f,id);open(f,id);stops.push(blocked(f))}
 manager(f,id);stops.push(answered(f,id));
 if(first==='Safety'){stops.push(blocked(f));finance(f,id);open(f,id)}
 return verifyClosed(f,id,stops,dual);
});
for (const kind of ['Call','Chat','Internal note','Flag'])await test(kind+' · injury outcome',f=>{
 let id;
 f.role('U2');
 if(kind==='Call'){
  f.nav('calls');f.act('ct-incoming');f.submit({});f.dlg('ct-new');f.act('intake-proceed');f.qtopic(0);f.click('[data-q-action=answer]');id=f.save();f.act('claim');f.act('ct-detail');f.dlg('ct-link');f.submit({identityConfirmed:true,ticketId:id});
  for(const s of ['Customer answered','Completed'])f.click('dialog[open] [data-act="ct-event"][data-arg*="'+s+'"]');
  f.dlg('ct-disposition');f.submit({disposition:'Question answered',note:'My son burnt his hand'});close(f);
 }else{
  f.start();f.input('#channel','Chat','input');f.qtopic(0);f.click('[data-q-action=answer]');
  if(kind==='Chat')f.input('#description','Mon enfant saigne.','input');
  id=f.save();f.act('claim');
  if(kind==='Internal note'){f.input('#note-kind','Internal note');f.input('#note-text','My child is bleeding after using the tap','input');f.click('#note-form button[type=submit]');}
  if(kind==='Flag'){f.act('flag-safety');f.submit({report:'Potential exposure reported by customer'});}
 }
 const stops=[blocked(f)];
 open(f,id,'U5');f.act('contact-escalation');f.submit({reason:'Reviewed incident under SAF-101',confirmed:true});
 open(f,id);stops.push(blocked(f));f.act('contact-reviewed');f.submit({reference:'PHONE-152',confirmed:true,channel:'Phone'});
 return verifyClosed(f,id,stops);
});
const minutes=n=>new Date(Date.now()+19800000+n*60000).toISOString().slice(0,16);
await test('Order-linked UK claim · reported injury and confirmed £200 bank credit from Logistics',f=>{
 f.role('U2');f.start();f.input('#channel','Chat','input');f.input('#order','DUAL-44','input');f.qtopic(0);f.click('[data-q-action=answer]');
 f.input('#description','I opened a chargeback. My son burnt his hand.','input');const id=f.save();f.act('claim');
 const stops=[blocked(f)];
 f.role('U7');f.nav('logistics');f.act('tab','Disputes');f.act('verify-payment');
 f.input('#result','Register confirmed dispute');assert.equal(f.get('#providerDeadline').value,'');
 f.submit({paymentReference:'PAY-44',amount:'200',currency:'GBP',provider:'Shopify Payments',externalReference:'DIS-44',providerDeadline:minutes(1440),nextCheck:minutes(360),proof:'Demo provider reference',confirmed:true});
 assert.match(f.content('#modal-title'),/Dispute evidence/);
 f.submit({result:'Evidence actually submitted',proof:'Synthetic provider receipt',eventId:'RECEIPT-44',notes:'Confirmation from bank',nextCheck:minutes(240)});
 assert.equal(f.all('#modal[open]').length,0);
 f.click(f.all('[data-act=dispute]').find(el=>el.dataset.arg.startsWith('DIS-M-')));
 f.submit({result:'Provider confirmed closed',settlement:'Customer credited',bankCredit:'200',currency:'GBP',capturedAmount:'200',proof:'Confirmed credit receipt',notes:'Payment received by customer',nextCheck:minutes(30)});
 assert.equal(f.all('#modal[open]').length,0);
 open(f,id,'U5');f.act('contact-escalation');f.submit({reason:'Reviewed incident under SAF-101',confirmed:true});
 open(f,id);f.act('contact-reviewed');f.submit({reference:'PHONE-152',confirmed:true,channel:'Phone'});
 stops.push(blocked(f));assert.match(stops.at(-1),/customer update/i);
 f.input('#note-kind','Customer update sent');const ref=f.all('#linked-task option').find(el=>/dispute/i.test(el.textContent));assert(ref);f.input('#linked-task',ref.value);
 f.input('#sent-confirm',true);f.input('#note-text','Customer confirms receipt of bank credit','input');f.click('#note-form button[type=submit]');
 assert.equal(f.content('#note-error'),'');const closed=verifyClosed(f,id,stops,true);
 const d=f.data().disputes.find(x=>x.externalReference==='DIS-44');assert.equal(d.bankCredit,200);assert(d.submittedAt&&d.providerDeadline);assert(d.customerNotice);
 f.nav('insights');f.act('date-range');f.submit({from:minutes(0).slice(0,10),to:minutes(0).slice(0,10)});
 assert.match(f.content(),/Safety and quality/);assert.match(f.content(),/Mean first review/);
 return {...closed,disputeId:d.id,settlement:d.settlement,credit:d.bankCredit,notice:d.customerNotice.evidence,summary:'Safety and quality visible'};
});

writeFileSync(new URL('./triage-ui.json',import.meta.url),JSON.stringify(rows,null,2));process.exit(process.exitCode||0)
