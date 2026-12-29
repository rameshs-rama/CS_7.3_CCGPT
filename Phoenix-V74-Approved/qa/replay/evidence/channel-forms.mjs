import {run} from './desk-fixture.mjs';
import assert from 'node:assert/strict';
function incoming(f,scenario,mailboxId='uk'){f.nav('inbox');f.act('v7-sample');f.submit({scenario,mailboxId});return f.content('h1').split(' ')[0]}
function intake(f,mailbox='uk'){
 f.role('U2');const id=incoming(f,'8 L filter dimensions',mailbox);f.act('claim');f.act('questions-open');f.submit();
 f.act('v7-conversation',id);f.dlg('v7-email-reviewed');return id;
}
function queue(f,id){f.act('v7-conversation',id);f.input('#v7-reply','Thanks. I have answered your question.','input');f.input('#v7-final-confirm',true);f.submit({},'#v7-reply-form');}
const tests={};
for(const market of ['uk','fr'])tests['SD04 '+market+' escalation in the existing email forms']=f=>{
 const id=intake(f,market);assert.equal(incoming(f,'Safety concern on latest email',market),id);
 f.act('v7-conversation',id);assert.ok(f.get('#v7-escalation-reviewed'));f.dlg('v7-email-reviewed');
 f.act('ai-draft',id);f.submit();assert.match(f.content('dialog[open]'),/Human safety review/);assert(!f.d.querySelector('#ai-approve'));
 f.click('#ai-reject');assert.match(f.content('#ai-draft-error'),/handling/);f.input('#ai-review-note','Head of CS informed and taking over now','input');f.click('#ai-reject');
 assert.match(f.content('dialog[open]'),/Rejected/);f.dlg('close');const ds=f.data();
 assert(ds.aiDrafts.some(a=>a.ticketId===id&&a.requiresHandoff&&a.status==='Rejected'));assert(!ds.communications.some(r=>r.ticket_id===id&&r.direction==='outbound'));
 return {id,market};
};
tests['SD05 failed reply blocks email answer, phone evidence permits closure']=f=>{
 const id=intake(f);queue(f,id);f.click('dialog[open] [data-act="v7-reply-outcome"][data-arg$="|failed"]');
 f.act('task-complete');f.submit({actual:true,outcome:'Answered by email',note:'Same failed attempt'});assert.match(f.content('#form-error'),/not accepted/);f.dlg('close');
 f.act('v7-conversation',id);f.dlg('v7-alternative');f.submit({channel:'Phone',evidence:'Customer confirmed receipt on callback 122',confirmed:true});
 f.act('task-complete');f.submit({actual:true,outcome:'Answered by phone',note:'Confirmed on callback 122'});f.finish(id);
 const ds=f.data(),message=ds.communications.find(a=>a.ticket_id===id&&a.direction==='outbound');
 assert.equal(message.status,'Failed');assert.equal(message.attempt_history.at(-1).channel,'Phone');assert.equal(ds.tickets.find(t=>t.ticket_id===id).status,'Closed');
 return {id,state:message.status,alternative:message.attempt_history.at(-1)};
};
tests['SD29 new provider must pass a fresh setup in Connections']=f=>{
 f.role('U1');f.nav('connections');f.act('setup-ai');f.submit();f.act('setup-ai-test');f.submit();assert.match(f.content(),/Demo checks passed/);
 f.nav('automation');f.submit({provider:'Anthropic'},'#automation-form');f.nav('connections');
 assert.match(f.content(),/Anthropic/);assert.match(f.content(),/Provider changed/);assert(!f.d.querySelector('#main [data-act="setup-ai-test"]'));
 f.act('setup-ai');f.submit();f.act('setup-ai-test');f.submit();assert.match(f.content(),/Demo checks passed/);
};
await run('channel-forms',tests);process.exit();
