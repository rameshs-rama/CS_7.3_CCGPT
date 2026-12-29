import {boot} from '../replay/evidence/desk-fixture.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const rows=[];
async function test(id,fn){
 const f=await boot();try{
  const outcome=fn(f);f.check();rows.push({id,result:'PASS',outcome});console.log(id,outcome);
 }catch(e){rows.push({id,result:'FAIL',error:e.message});console.log(id,e.message.slice(0,200),e.stack.split('\n').filter(s=>s.includes('channel-controls')).slice(0,2),f.d.querySelector('#form-error')?.textContent)}finally{f.w.close()}
}
const close=f=>{if(f.all('#modal[open]').length)f.dlg('close')};
const open=(f,id)=>{f.nav('tickets');f.input('#ticket-search',id);f.act('ticket',id)};
const sample=(f,scenario='8 L filter dimensions')=>{f.nav('inbox');f.act('v7-sample');f.submit({scenario});return f.content('h1').split(' ')[0]};
const review=(f,id)=>{f.act('v7-conversation',id);f.dlg('v7-email-reviewed');close(f)};
function send(f,id,text){
 f.act('v7-conversation',id);f.input('#v7-reply',text,'input');f.input('#v7-final-confirm',true);f.submit({},'#v7-reply-form');f.click('dialog[open] [data-act="v7-reply-outcome"][data-arg$="|accepted"]');close(f)
}
function answered(f){
 f.role('U2');const id=sample(f);f.act('claim');f.act('questions-open');f.submit();review(f,id);send(f,id,'The 8 L measurement is 42 cm.');
 f.act('task-complete');f.submit({actual:true,outcome:'Answered by email',note:'Link in last email'});return id;
}
await test('UAT-03 positive manager review and reply',f=>{
 f.role('U2');f.nav('calls');f.act('ct-incoming');f.submit({});f.dlg('ct-new');f.act('intake-proceed');f.qtopic(0);f.click('[data-q-action=answer]');const id=f.save();f.act('claim');f.act('ct-detail');f.dlg('ct-link');f.submit({identityConfirmed:true,ticketId:id});
 for(const s of ['Customer answered','Completed'])f.click('dialog[open] [data-act="ct-event"][data-arg*="'+s+'"]');
 f.dlg('ct-disposition');f.submit({disposition:'Question answered',note:'My child was hospitalised. I found mould inside the filter.'});close(f);
 f.act('status',id);f.submit({status:'Resolved',note:'Original question answered'});assert(f.content('#form-error'));close(f);
 f.role('U4');open(f,id);assert(!f.all('main [data-act="contact-escalation"]').length);
 f.role('U5');open(f,id);f.act('contact-escalation');f.submit({reason:'US incident reviewed under SAF-101',confirmed:true});
 f.role('U2');open(f,id);f.act('status',id);f.submit({status:'Resolved',note:'Reviewed'});assert(f.content('#form-error'));close(f);
 f.act('contact-reviewed');f.submit({reference:'PHONE-152',confirmed:true,channel:'Phone'});f.finish(id);
 const d=f.data(),call=d.calls.find(c=>c.ticketId===id),task=d.followups.find(t=>t.id===call.safetyReviewTaskId);
 assert.equal(task.status,'completed');assert.equal(task.ownerId,'U5');assert.equal(d.tickets.find(t=>t.ticket_id===id).status,'Closed');
 return {id,manager:task.ownerId,task:task.id,status:'Closed'};
});
await test('UAT-10 pending topic and later courtesy',f=>{
 const id=answered(f);sample(f,'Ask again on latest classified email');review(f,id);send(f,id,'The six litre unit measures 38 cm.');
 sample(f,'Thank you on latest email');review(f,id);f.act('v7-conversation',id);f.dlg('v7-courtesy');f.submit();close(f);
 f.act('v7-conversation',id);f.dlg('v7-email-topic');f.click('[data-q-action=answer]');f.submit();f.finish(id);
 const d=f.data(),qs=d.questions.filter(q=>q.ticket_id===id),latest=d.communications.find(m=>m.ticket_id===id&&m.body.includes('6 litre'));
 assert.equal(qs.length,2);assert(qs.some(q=>q.source_message_id===latest.source_message_id&&q.immediate));assert.equal(d.tickets.find(t=>t.ticket_id===id).status,'Closed');
 return {id,questions:qs.length,second:latest.source_message_id,status:'Closed'};
});
await test('UAT-10 explicit continuation proof',f=>{
 const id=answered(f);sample(f,'Thank you on latest email');review(f,id);send(f,id,'You are welcome.');
 f.act('v7-conversation',id);f.dlg('v7-continue-topic');f.submit({confirmed:true});close(f);f.finish(id);
 const d=f.data(),m=d.communications.find(m=>m.ticket_id===id&&m.email_topic_link);
 assert.equal(m.email_topic_link.questionId,id+'-Q1');assert.equal(m.email_topic_link.actorId,'U2');assert.equal(d.tickets.find(t=>t.ticket_id===id).status,'Closed');assert.equal(d.questions.filter(q=>q.ticket_id===id).length,1);
 return {id,question:m.email_topic_link.questionId,actor:m.email_topic_link.actorId,status:'Closed'};
});
writeFileSync('new/channel-controls.json',JSON.stringify(rows,null,2));process.exit(rows.some(x=>x.result==='FAIL')?1:0)
