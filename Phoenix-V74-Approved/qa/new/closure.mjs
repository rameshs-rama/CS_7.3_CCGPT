import {boot} from '../replay/evidence/desk-fixture.mjs';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const results=[];
const open=(f,id)=>{f.nav('tickets');f.input('#ticket-search',id);f.act('ticket',id)};
const now=lag=>new Date(Date.now()+19800000+lag*60000).toISOString().slice(0,16);
const closed=(f,id)=>{f.finish(id);assert(!f.d.querySelector('dialog[open]'),f.d.querySelector('#form-error')?.textContent);let d=f.data();assert.equal(d.tickets.find(t=>t.ticket_id===id)?.status,'Closed');return d};
for(const [channel,manager,words,field] of [
 ['Call','U4','What sizes do you sell? My child was hospitalised. I found mould inside the filter.','description'],
 ['Chat','U5','I became sick after using this cartridge.','note'],
 ['Call','U1','My child swallowed fragments from the filter and is vomiting.','description']
]){
 const f=await boot();
 f.role('U2');f.start();f.input('#channel',channel,'input');f.qtopic(0);f.click('[data-q-action=answer]');
 if(field==='description')f.input('#description',words,'input');
 else {f.click('[data-q-action=noteToggle]');f.input('[data-q-field=text]',words,'input')}
 const id=f.save();f.act('claim');assert.match(f.content(),/Safety escalation/);
 assert.equal(f.all('[data-act=contact-escalation]').length,0);assert.equal(f.all('[data-act=contact-reviewed]').length,0);
 f.act('status');f.submit({status:'Resolved',note:'Answered the sizes question'});assert.match(f.content('#form-error'),/review/i);f.dlg('close');
 f.role(manager);open(f,id);f.act('contact-escalation');f.submit({reason:'  ',confirmed:true});assert.ok(f.d.querySelector('dialog[open]'));
 f.submit({reason:'Escalation completed and logged SAF-74',confirmed:true});assert(!f.d.querySelector('dialog[open]'));
 f.role('U2');open(f,id);
 f.act('status');f.submit({status:'Resolved',note:'Manager has reviewed'});assert.match(f.content('#form-error'),/review/i);f.dlg('close');
 f.act('contact-reviewed');f.submit({channel:'Phone',contactAt:now(-100),reference:'OLD',confirmed:true});assert.match(f.content('#form-error'),/time/);
 f.submit({channel:'Phone',contactAt:now(0),reference:'CALL-74',confirmed:true});assert(!f.d.querySelector('dialog[open]'));
 const d=closed(f,id),events=d.activities.filter(x=>x.ticketId===id),tasks=d.followups.filter(x=>x.ticketId===id);
 assert(events.some(x=>x.actorId===manager&&x.text.includes('SAF-74')));
 assert(events.some(x=>x.actorId==='U2'&&x.text.includes('CALL-74')));
 assert.equal(tasks.filter(x=>x.step==='email-escalation'&&x.status==='completed').length,1);
 assert(tasks[0].backupId&&tasks[0].backupId!==tasks[0].ownerId);
 results.push({channel,manager,field,words,steps:['Immediate topic','Closure blocked','Blank review blocked','Decision recorded','Closure still blocked','Old proof blocked','New reference entered','Resolved','Closed'],events,tasks});
 f.check();f.w.close();console.log('Safety path',manager,'passed');
}
for(const method of ['immediate','several','single']){
 const f=await boot();f.role('U2');f.start();f.input('#channel','Email','input');f.qtopic(0);if(method!=='single')f.qtopic(1);
 if(method==='immediate'){
  f.click('[data-q-action=answerAll]');f.input('#answerTime',now(-60),'input');f.input('#answerRef','SHARED-74','input');f.save();assert.match(f.content('#new-error'),/time/);f.input('#answerTime',now(0),'input');
 }
 const id=f.save();f.act('claim');
 if(method==='several'){
  f.act('questions-answer');for(const x of f.all('#edit-form [name=question]'))f.click(x);
  f.submit({answer:'Both questions answered in an email.',confirmed:true});assert.match(f.content('#form-error'),/reference/);
  f.submit({answerRef:'SHARED-74'});assert(!f.d.querySelector('dialog[open]'));
 }
 if(method==='single'){
  f.act('task-complete');f.submit({actual:true,note:'Gave the sizes over the phone',outcome:'Answered by phone'});assert.match(f.content('#form-error'),/reference/);
  f.submit({reference:'SHARED-74'});assert(!f.d.querySelector('dialog[open]'));
 }
 const d=closed(f,id);
 const q=d.questions.filter(x=>x.ticket_id===id),events=d.activities.filter(x=>x.ticketId===id);
 assert(q.length===(method==='single'?1:2));
 assert(q.every(x=>x.status==='Answered'&&JSON.stringify(x.history).includes('SHARED-74')));
 results.push({channel:'Manual Email',method,closed:id,questions:q,events});f.check();f.w.close();console.log('Email',method,'passed');
}
writeFileSync('new/closure.json',JSON.stringify(results,null,2));process.exit(0);
