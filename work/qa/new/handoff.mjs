import {boot} from '../replay/evidence/desk-fixture.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const out=[];
async function test(id,module,scenario,expected,run){
 const f=await boot();try{
 f.start();f.input('#channel','Call','input');f.qtopic(0);f.qtopic(1);const t=f.save();f.act('claim');
 const pending=()=>{f.role('U3');f.act('claim');f.dlg('claim-confirm')};
 const note=(text,at)=>{f.input('#note-kind','Customer reply received');f.input('#note-text',text,'input');if(at)f.input('#note-time',at);f.click('#note-form button[type=submit]')};
 const snapshot=()=>{const d=f.data();const ticket=d.tickets.find(x=>x.ticket_id===t),tasks=d.followups.filter(x=>x.ticketId===t);return {d,ticket,tasks}};
 const [ok,observed,priority]=run({...f,t,pending,note,snapshot});f.check();
 out.push({id,module,scenario,expected,observed,result:ok===true?'Pass':ok===false?'Fail':'Review',priority:ok?'':priority||'P2'});console.log(id,out.at(-1).result,observed)
 }catch(e){console.log(id,e.stack.slice(0,320))}finally{f.w.close()}
}
await test('H01','My work','A colleague requests takeover of a two-topic call. The active agent declines.','Notify the requester and retain the original worker and both tasks.',f=>{
 f.pending();f.role('U2');f.act('handover-decline');f.role('U3');f.nav('dashboard');const notice=f.content().includes('Decline')&&f.content().includes(f.t);const {ticket,tasks}=f.snapshot();return [notice&&ticket.working_now_id==='U2'&&tasks.filter(x=>x.status==='open').length===2,'Decline visible '+notice+', worker '+ticket.working_now_id+', tasks '+tasks.length]
});
await test('H02','My work','Requester withdraws a takeover while the original agent is away.','The original agent sees the withdrawal and remains responsible.',f=>{
 f.pending();f.act('handover-withdraw');f.role('U2');f.nav('dashboard');const notice=f.content().includes('Withdraw')&&f.content().includes(f.t);const {ticket}=f.snapshot();return [notice&&!ticket.handover&&ticket.working_now_id==='U2','Withdrawal visible '+notice+', worker '+ticket.working_now_id]
});
await test('H03','All Tickets','Before takeover is accepted a new agent records another customer reply. Accept takeover.','Keep the incoming reply available for the successor and preserve task deadlines.',f=>{
 f.pending();f.note('Please confirm delivery to a different address');f.role('U2');f.act('handover-accept');f.role('U3');const visible=f.content().includes('New customer update')&&f.content().includes('different address');const {ticket,tasks}=f.snapshot();return [visible&&ticket.working_now_id==='U3'&&tasks.every(x=>Date.parse(x.originalDueAt)===Date.parse(x.dueAt)),'Update visible '+visible+', worker '+ticket.working_now_id+', original deadlines retained '+tasks.every(x=>Date.parse(x.originalDueAt)===Date.parse(x.dueAt))]
});
await test('H04','Follow-ups','A second agent tries to add a new customer commitment while requesting takeover.','Prevent a third follow-up while takeover is pending.',f=>{
 f.pending();f.act('task-add');f.submit({});const reason=f.d.querySelector('#form-error')?.textContent||'';if(f.d.querySelector('dialog[open]'))f.dlg('close');const {tasks}=f.snapshot();return [!!reason&&tasks.length===2,'Task count '+tasks.length+'. '+reason]
});
await test('H05','Follow-ups','The new worker answers both pending questions on one call after an accepted takeover.','Original task owners remain recorded. Both answers show the new worker.',f=>{
 f.pending();f.role('U2');f.act('handover-accept');f.role('U3');f.act('questions-answer');for(const b of f.all('#edit-form [name=question]'))f.click(b);f.submit({answer:'Confirmed sizes and models on callback.',confirmed:true});const {tasks,d}=f.snapshot();const qs=d.questions.filter(x=>x.ticket_id===f.t);return [qs.length===2&&qs.every(x=>x.answered_by_id==='U3')&&tasks.every(x=>x.status==='completed'&&x.ownerId==='U2'),'Answer IDs '+qs.map(x=>x.answered_by_id).join(', ')+', original owners '+tasks.map(x=>x.ownerId).join(', ')+', task states '+tasks.map(x=>x.status).join(', ')]
});
await test('H06','All Tickets','Log a customer reply on a brand-new ticket with an accidental event date in 1999.','Flag impossible reply ordering or require confirmation of historical evidence.',f=>{
 f.note('Please deliver tomorrow','1999-01-01T00:00');const err=f.content('#note-error');const {d}=f.snapshot();const old=d.activities.filter(x=>x.ticketId===f.t&&x.at.startsWith('1999'));return [old.length?null:true,'Incoming replies dated 1999 on this new call ticket: '+old.length+'. '+err]
});
await test('H07','All Tickets','A call agent accidentally enters a future time when entering a customer update.','Reject the time and do not log the update.',f=>{
 f.note('Please call after six','2099-01-01T00:00');const err=f.content('#note-error');const {d}=f.snapshot();return [/future|up to now/i.test(err)&&!d.activities.some(x=>x.ticketId===f.t&&x.at.startsWith('2099')),err]
});
writeFileSync('new/handoff.json',JSON.stringify(out,null,2));process.exit(out.length===7?0:1);
