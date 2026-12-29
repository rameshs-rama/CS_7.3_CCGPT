import {readFileSync,writeFileSync} from 'node:fs';import {run} from './desk-fixture.mjs';
import assert from 'node:assert/strict';
const count=f=>+f.content('.table-footer').match(/\d+/)[0];
const immediate=f=>{f.start();f.qtopic(0);f.click('[data-q-action=answer]');return (f.input('#answerRef','TEST-REPLY-21','input'),f.save())};
const cases={
 'W01 Ticket queue pagination no missing or repeated IDs at 10-row boundary':f=>{
 const ids=f.data().tickets.map(t=>t.ticket_id).sort();
 f.nav('tickets');const seen=[];
 do{seen.push(...f.all('#main tbody button[data-act=ticket]').map(e=>e.dataset.arg));if(f.get('[data-act=next-page]').disabled)break;f.act('next-page')}while(seen.length<100);
 assert.deepEqual(seen.sort(),ids);return seen.length},
 'W02 Status-only filters correspond to each status in JSON':f=>{
 const tickets=f.data().tickets;f.nav('tickets');let totals={};
 for(const el of f.all('#ticket-status option').slice(1)){f.input('#ticket-status',el.value);assert.equal(count(f),tickets.filter(t=>t.status===el.value).length);totals[el.value]=count(f)}
 return totals},
 'W03 Open team tickets to Resolved must show records or disclose conflicting hidden filter':f=>{
 f.act('open-team');f.input('#ticket-status','Resolved');const actual=count(f);f.nav('dashboard');f.nav('tickets');const revisit=count(f);f.act('clear-filters');f.input('#ticket-status','Resolved');const explicit=count(f);
 assert.equal(actual,explicit,JSON.stringify({actual,revisit,explicit}));},
 'W04 Switching user and clicking All Tickets must release previous invisible owner filter':f=>{
 f.act('work-tab','Tickets assigned to me');f.act('dashboard-all');let first=count(f);
 f.role('U3');f.nav('tickets');let second=count(f);f.act('clear-filters');let total=count(f);assert.equal(second,total,JSON.stringify({first,second,total}))},
 'W05 Follow-ups source filters and task state reconcile to open records':f=>{
 const tasks=f.data().followups;f.nav('tasks');let results={};
 for(const source of f.all('#task-source option').slice(1)){f.input('#task-source',source.value);let expected=tasks.filter(t=>t.status==='open'&&t.sourceType===source.value).length;assert.equal(count(f),expected);results[source.value]=expected}
 for(const state of ['Decisions','Open','Mine','History','Rejected','Overdue']){
 f.act('task-view',state);const expected=tasks.filter(t=>state==='History'?t.status!=='open':t.status==='open'&&({Decisions:t.step==='decision',Open:true,Mine:t.ownerId==='U1',Rejected:t.step==='rejection',Overdue:Date.parse(t.dueAt)<Date.now()})[state]);assert.equal(count(f),expected.length,state)}
 return results},
 'W06 Snoozing an overdue item keeps overdue escalation for the head of CS':f=>{
 f.act('reminders');f.dlg('task-snooze','TASK-27');assert.match(f.content('.reminder-button'),/Reminders \(1\)/);
 f.role('U5');f.act('reminders');assert.match(f.content('dialog'),/Manager attention .*1 overdue/);assert.match(f.content('dialog'),/DEMO-803/);f.dlg('close');
 const task=f.data().followups.find(x=>x.id==='TASK-27');assert.equal(task.dueAt,task.originalDueAt);assert.equal(task.status,'open');return task.id},
 'W07 Invalid custom reminder does not change task or accept a past date':f=>{
 f.act('reminders');f.dlg('task-snooze-custom','TASK-26');f.submit({at:'2000-01-01T11:00'});assert.match(f.content('#form-error'),/future/);f.dlg('close');assert.match(f.content('.reminder-button'),/Reminders \(2\)/)},
 'W08 An order correction based on an earlier ticket version cannot overwrite updated data':f=>{
 const id=immediate(f);f.act('ticket-correction');f.submit({order:'UK-QA',reason:'Customer cites new order number'});f.nav('tickets');f.act('ticket',id);f.act('claim');f.role('U1');f.nav('requests');f.act('tab','Protected corrections');f.act('correction-review');f.submit({note:'Check latest'});assert.match(f.content('#form-error'),/ticket changed/);f.dlg('close');assert.equal(f.data().tickets.find(t=>t.ticket_id===id).order_number,'')},
 'W09 A held answer and a complaint on one call retain separate types and tasks':f=>{
 f.start();f.input('#channel','Call');f.qtopic(0);f.click('[data-q-action=add]');f.input('[data-q-row="1"] input[data-q-field=search]','refund delay','input');f.click('[data-q-row="1"] [data-q-action=pick]');f.click('[data-q-action=answer]');const id=f.save();
 f.act('claim');f.input('#note-kind','Customer update sent');f.input('#note-text','Still investigating this refund.','input');f.input('#sent-confirm',true);f.click('#note-form button[type=submit]');
 const ds=f.data(),q=ds.questions.filter(q=>q.ticket_id===id);assert.deepEqual(q.map(r=>[r.type,r.status,r.channel]),[['Enquiry','Answered','Call'],['Complaint','Follow-up','Call']]);assert.equal(ds.followups.filter(t=>t.ticketId===id&&t.status==='open').length,1)},
 'W10 Mixed questioned ticket can select agent and reject a deadline earlier than capture without saving a partial ticket':f=>{
 f.start();f.qtopic(1);f.qtopic(2);f.input('[data-q-row="1"] [data-q-field="ownerId"]','U3');f.input('[data-q-row="1"] [data-q-field="dueAt"]','2000-02-01T13:00','input');f.save();assert.match(f.content('#new-error'),/Question 2 .*future/);const ds=f.data();assert.equal(ds.questions.length,0);assert.equal(ds.tickets.length,67)},
 'W11 Reopen a closed ticket, finish review and close again preserves original and current resolution':f=>{
 const id=immediate(f);f.finish(id);f.act('status');f.submit({status:'Open',note:'Customer asks for alternative size'});f.act('claim');f.act('questions-open');f.qtopic(1);f.click('#modal [data-q-action=answer]');f.submit({answerRef:'SECOND-REPLY'});assert.ok(!f.d.querySelector('dialog[open]'));f.act('task-open');f.dlg('task-complete');f.submit({actual:true,note:'Alternative sizes confirmed on email'});f.finish(id);
 const ds=f.data(),t=ds.tickets.find(t=>t.ticket_id===id);assert.equal(t.status,'Closed');assert.equal(t.previous_resolutions.length,1);assert(t.resolved_at);assert.equal(t.question_count,2);assert.equal(ds.followups.filter(a=>a.ticketId===id&&a.status==='open').length,0)},
 'W12 Non-UK CS action accepted only for eligible market':f=>{
 f.start('zara.demo@example.com');f.qtopic(0);const id=f.save();f.role('U4');f.act('claim',id);assert.match(f.content('#toast'),/scope/);f.act('status');f.submit({status:'In progress',note:'Attempt from another market'});assert.match(f.content('#form-error'),/country|permission/);f.dlg('close');const t=f.data().tickets.find(t=>t.ticket_id===id);assert.equal(t.status,'Open');assert.equal(t.working_now_id,'')},
 'W13 Explicit update takeover choice keeps original worker when cancelled':f=>{
 const id=immediate(f);f.act('claim');f.role('U3');f.input('#note-text','Checking the available product sizes.','input');f.click('#note-form button[type=submit]');assert.match(f.content('#modal'),/Take over from Rithika/);f.dlg('close');const ds=f.data();assert.equal(ds.tickets.find(t=>t.ticket_id===id).working_now_id,'U2');assert.ok(!ds.activities.find(t=>t.ticketId===id&&t.type==='Internal note'))},
 'W14 Active handover and review required for another agent to resolve and close':f=>{
 const id=immediate(f);f.act('claim');f.role('U3');f.act('status');f.submit({status:'Resolved',note:'Requested'});assert.match(f.content('#form-error'),/takeover/);f.dlg('close');
 f.act('claim');f.dlg('claim-confirm');f.role('U2');f.act('handover-accept');f.role('U3');f.act('status');f.submit({status:'Resolved',note:'Answer verified'});
 f.role('U2');f.act('status');f.submit({status:'Closed',confirmed:true,note:'Review confirmation'});assert.match(f.content('#form-error'),/claim closure/);
 f.submit({takeClosure:true});let ds=f.data(),t=ds.tickets.find(t=>t.ticket_id===id);assert.equal(t.status,'Closed');assert.equal(t.last_editor,'Rithika');assert(ds.activities.some(e=>e.ticketId===id&&e.type==='Closure handover'));return {status:t.status,worker:t.working_now,lastChange:t.last_editor,changes:ds.activities.filter(e=>e.ticketId===id).map(e=>e.actor+' '+e.type)}},
 'W15 An unsaved internal note remains private to the original agent':f=>{
 const id=immediate(f);f.act('claim');f.input('#note-text','Unsaved Rithika note','input');f.role('U3');const draft=f.get('#note-text').value;assert.equal(draft,'');f.role('U2');assert.equal(f.get('#note-text').value,'Unsaved Rithika note');assert(!f.data().activities.some(a=>a.text==='Unsaved Rithika note'));return {id,privateDraft:true}},
 'W16 Ordinary follow-ups with identical titles are indistinguishable at sent-update selection':f=>{
 immediate(f);f.act('claim');for(const ownerId of ['U2','U3']){f.act('task-add');f.submit({ownerId})}
 f.input('#note-kind','Customer update sent');const choices=f.all('#linked-task option').slice(1).map(x=>[x.value,x.textContent]);assert.equal(new Set(choices.map(c=>c[1])).size,2,JSON.stringify(choices))},
 'W17 Exact task match ranks before prefix matches':f=>{
 f.nav('tasks');f.input('#task-search','TASK-1','input');assert.match(f.get('#main tbody tr td .sub').textContent,/^TASK-1 ·/);return {matches:count(f)}}
};
await run('worker-journeys',cases);const path='worker-journeys-results.json', entries=JSON.parse(readFileSync(path));for(const row of entries){if(row.status==='check')row.status='fail'}writeFileSync(path,JSON.stringify(entries,null,2));console.log('Worker final',entries.reduce((r,o)=>({...r,[o.status]:(r[o.status]||0)+1}),{}));process.exit()
