import {boot} from '../replay/evidence/desk-fixture.mjs';
import {lib,fixture,intake,at,queue,email,assert,E,A,tryClose} from './setup.mjs';
import {writeFileSync} from 'node:fs';
const R=await lib('email-outcomes');
const rows=[];
async function test(id,expect,fn,ui=true){
 const f=ui?await boot():fixture();
 try{const observed=fn(f); if(ui)f.check();rows.push({id,expect,result:'PASS',observed});}
 catch(e){console.log(id,e.message.slice(0,245),e.stack.split('\n').filter(s=>s.includes('channel-supplement')).slice(0,2));rows.push({id,expect,result:'FAIL',error:e.message.slice(0,190)});}
 finally{if(ui)f.w.close()}
}
const close=f=>{if(f.all('dialog[open]').length)f.dlg('close')};
const sample=(f,scenario='8 L filter dimensions',mailboxId='uk')=>{f.nav('inbox');f.act('v7-sample');f.submit({scenario,mailboxId});return f.content('h1').split(' ')[0]};
const reviewed=(f,id)=>{f.act('v7-conversation',id);f.dlg('v7-email-reviewed');close(f)};
const fresh=(f,m='uk')=>{f.role('U2');const id=sample(f,'8 L filter dimensions',m);f.act('claim');f.act('questions-open');f.submit();reviewed(f,id);return id};
const send=(f,id,message='Dimensions verified with customer.',special=false)=>{
 f.act('v7-conversation',id);f.input('#v7-reply',message,'input');if(special)f.input('#v7-escalation-reviewed',true);f.input('#v7-final-confirm',true);f.submit({},'#v7-reply-form');
};
const accepted=f=>{f.click('dialog[open] [data-act="v7-reply-outcome"][data-arg$="|accepted"]');close(f)};
const finishQ=(f,outcome='Answered by email')=>{f.act('task-complete');f.submit({actual:true,outcome,note:'Confirmed reference'})};
const happy=f=>{const id=fresh(f);send(f,id);accepted(f);finishQ(f);return id};
const caseOf=(ds,id)=>ds.tickets.find(t=>t.ticket_id===id);
const open=(f,id)=>{f.nav('tickets');f.input('#ticket-search',id);f.act('ticket',id)};
await test('CH01','Safety after first answer. Agent block, manager decision, second accepted reply, closure and history',f=>{
 const id=happy(f);assert.equal(sample(f,'Safety concern on latest email'),id);reviewed(f,id);send(f,id,'Safety case recorded',true);assert.match(f.content('#v7-reply-error'),/manager/);close(f);
 f.role('U4');open(f,id);f.act('v7-conversation',id);f.dlg('v7-review-concern');f.submit({reason:'Incident 154 reviewed with Head of CS',confirmed:true});close(f);
 f.role('U2');open(f,id);f.act('status');f.submit({status:'Resolved',note:'Read'});assert.match(f.content('#form-error'),/reply/);close(f);
 send(f,id,'Incident response confirmed',true);accepted(f);
 f.act('status');f.submit({status:'Resolved',note:'Manager reviewed case'});assert.match(f.content('#form-error'),/Record each new question/);close(f);
 f.act('v7-conversation',id);f.dlg('v7-email-topic');
 for(const [field,value] of [['queryTypeId','QUE-1'],['mainCategoryId','MAIN-1'],['childCategoryId','CAT-5']])f.input('[data-q-row="0"] [data-q-field="'+field+'"]',value);
 f.click('[data-q-row="0"] [data-q-action="answer"]');f.submit();f.finish(id);
 const d=f.data(),m=d.communications.filter(m=>m.ticket_id===id&&m.direction==='inbound'),task=d.followups.find(t=>t.ticketId===id&&t.step==='email-escalation');
 assert.equal(caseOf(d,id).status,'Closed');assert.equal(caseOf(d,id).question_count,2);assert(d.questions.some(q=>q.ticket_id===id&&q.type==='Complaint'&&q.source_message_id===m[1].source_message_id));assert.equal(m[1].message_escalation.reviewedBy,'U4');assert.equal(task.status,'completed');assert.notEqual(m[0].message_outcome.reference,m[1].message_outcome.reference);
 return {id,reviewer:m[1].message_escalation.reviewedBy,task:task.id,contacts:m.map(v=>v.message_outcome.reference),status:'Closed'};
});
await test('CH02','A second product question receives a separate answer and both questions close',f=>{
 const id=happy(f);sample(f,'Ask again on latest classified email');reviewed(f,id);f.act('questions-open');f.submit();
 send(f,id,'6 litre size response');accepted(f);finishQ(f);f.finish(id);const ds=f.data(),t=caseOf(ds,id);assert.equal(t.status,'Closed');assert.equal(Number(t.question_count),2);return {id,questions:t.question_count,status:t.status};
});
await test('CH03','A missing email, then a verified outside email with reference and time',f=>{
 const id=fresh(f);finishQ(f);assert.match(f.content('#form-error'),/accepted/);close(f);f.act('v7-conversation',id);f.dlg('v7-outside-answer');f.submit({channel:'Email',reference:'Customer mail SENT-552',confirmed:true});close(f);finishQ(f);f.finish(id);
 const d=f.data(),m=d.communications.find(m=>m.ticket_id===id);assert.equal(caseOf(d,id).status,'Closed');assert.equal(m.message_outcome.reference,'Customer mail SENT-552');assert(m.message_outcome.at);return m.message_outcome;
});
await test('CH04','Accepted acknowledgement does not count as an answer',f=>{
 const id=fresh(f);f.act('v7-conversation',id);f.dlg('v7-reply-template');f.input('#v7-final-confirm',true);f.submit({},'#v7-reply-form');accepted(f);finishQ(f);assert.match(f.content('#form-error'),/accepted/);close(f);send(f,id);accepted(f);finishQ(f);f.finish(id);const d=f.data();assert.equal(caseOf(d,id).status,'Closed');return {id,replyCount:d.communications.filter(m=>m.ticket_id===id&&m.direction==='outbound').length};
});
await test('CH05','Missed US call without proof stays open. An evidence reference allows a no-contact request.',f=>{
 f.role('U2');f.nav('calls');f.act('ct-incoming');f.submit({outcome:'Missed'});f.dlg('ct-disposition');f.submit({disposition:'No further contact requested'});assert.match(f.content('#form-error'),/evidence/);f.submit({note:'Account opt-out REF-300'});close(f);
 const ds=f.data();assert.equal(ds.calls[0].note,'Account opt-out REF-300');const tasks=ds.followups.filter(t=>t.sourceType==='call');assert.equal(tasks.length,2);assert.deepEqual(tasks.map(t=>t.status).sort(),['cancelled','completed']);assert(tasks.some(t=>t.step==='disposition'&&t.status==='completed'));return {reference:ds.calls[0].note,tasks:tasks.map(t=>t.step)};
});
await test('CH06','Customer says thanks after resolution work. Explicit courtesy check allows closure.',f=>{
 const id=happy(f);sample(f,'Thank you on latest email');reviewed(f,id);f.act('v7-conversation',id);f.dlg('v7-courtesy');f.submit();close(f);f.finish(id);const ds=f.data();assert.equal(caseOf(ds,id).status,'Closed');const m=ds.communications.find(m=>m.ticket_id===id&&m.message_outcome?.kind==='Courtesy only');assert(m);return m.message_outcome;
});
await test('CH07','Manually flag a concern missed by keyword matching. No AI approval until manager decision.',f=>{
 const id=fresh(f);f.act('v7-conversation',id);f.dlg('v7-flag-concern');f.submit({kind:'Safety'});close(f);f.act('ai-draft',id);f.submit();assert(!f.all('#ai-approve').length);assert.match(f.content('dialog'),/Human safety/);close(f);const ds=f.data();const m=ds.communications.find(m=>m.ticket_id===id);assert.equal(m.message_escalation.kind,'Safety');return m.message_escalation;
});
await test('CH08','Manual updates stay separate, require a manager decision and traceable outcome',f=>{
 f.role('U2');f.start();f.qtopic(0);const id=f.save();f.act('claim');
 for(const text of ['This made me sick','Thank you!']){f.input('#note-kind','Customer reply received');f.input('#note-text',text);f.click('#note-form button[type="submit"]')}
 assert.match(f.content(),/Safety escalation/);assert(!f.all('main [data-act="contact-reviewed"]').length);
 f.role('U5');open(f,id);f.act('contact-escalation');f.submit({reason:'Emergency team checked REF 225',confirmed:true});f.role('U2');open(f,id);f.act('contact-reviewed');f.submit({reference:'PHONE-911',confirmed:true,channel:'Phone'});f.act('contact-courtesy');f.submit();assert(!f.all('[data-act="contact-reviewed"]').length);
 const ds=f.data();assert.equal(caseOf(ds,id).incoming_update,null);assert(ds.activities.some(a=>a.ticketId===id&&a.text.includes('PHONE-911')));return {id,reviewer:'U5',reference:'PHONE-911',pending:0};
});
await test('CH09','Late acceptance cannot answer a newer risk. Ordinary completion, snooze and reassignment rejected.',f=>{
 const t=intake(f,'Answered'),a=queue(f);let m=E.receiveEmail(f.db,email('uk',{id:'danger',text:'My son swallowed a part.'}),f.u,at(4)).message;
 E.simulateReplyResult(f.db,a.id,f.u,'accepted',at(5));assert(!m.outcome);const task=f.flow.get(m.escalation.taskId);
 assert.throws(()=>f.flow.finish(task,'Read'));assert.throws(()=>f.flow.revise(task,{ownerId:f.u.id,dueAt:at(8),reason:'Deadline'}));assert.throws(()=>f.flow.snooze(task,15));assert.equal(task.status,'open');
 E.markEmailReviewed(f.db,t.id,f.u,{baseVersion:t.version},at(6));assert.match(tryClose(f),/manager/);return {task:task.id,owner:task.ownerId,stillOpen:true};
},false);
await test('CH10','France requires an in-scope manager. A later thank-you cannot clear a safety report.',f=>{
 const t=intake(f,'Follow-up','fr'),message=(id,text,n)=>E.receiveEmail(f.db,email('fr',{id,text}),f.u,at(n)).message;
 const risk=message('fr-2','Mon enfant a avalé un morceau.',1),thanks=message('fr-3','Merci.',2);E.markEmailReviewed(f.db,t.id,f.u,{baseVersion:t.version},at(3));
 R.recordCourtesy(f.db,t.id,f.u,{messageId:thanks.id,baseVersion:t.version,reason:'Merci only'},at(4));
 const input={messageId:risk.id,baseVersion:t.version,reason:'Incident 93 escalated and reviewed',decision:R.DECISIONS[0],confirmed:true};
 assert.throws(()=>R.reviewEmailConcern(f.db,t.id,f.cm,input,at(5)),/scope/);R.reviewEmailConcern(f.db,t.id,f.user('U5'),input,at(6));
 const reply=queue(f,'Safety follow-up',at(7),{escalationReview:A.replyReviewKind(f.db,t),respondsTo:[risk.id]});E.simulateReplyResult(f.db,reply.id,f.u,'accepted',at(8));
 assert.equal(risk.outcome.reference,reply.id);assert.equal(R.unansweredMail(f.db,t.id).length,1);return {country:t.country,reviewer:risk.escalation.reviewedBy,unanswered:R.unansweredMail(f.db,t.id).map(m=>m.id)};
},false);
await test('CH11','Reject invalid, future, pre-receipt and missing external references',f=>{
 const t=intake(f),proof={baseVersion:t.version,messageId:'same-notice',confirmed:true,channel:'Email',reference:'EM-225',contactAt:'2026-12-24T15:31'};
 for(const change of [{contactAt:'2026-12-24T15:29'},{contactAt:'2026-12-24T15:45'},{contactAt:'2026-02-30T15:31'},{reference:' '},{channel:'Not known'},{confirmed:false}])assert.throws(()=>R.recordOutsideReply(f.db,t.id,f.u,{...proof,...change},at(7)));
 const out=R.recordOutsideReply(f.db,t.id,f.u,proof,at(7));assert.equal(out.at,at(1));assert.equal(out.recordedAt,at(7));return out;
},false);
writeFileSync('evidence/channel-supplement.json',JSON.stringify(rows,null,2));console.log('Additional channel checks',rows.length,'passed',rows.filter(r=>r.result==='PASS').length);process.exit(rows.some(r=>r.result==='FAIL')?1:0);
