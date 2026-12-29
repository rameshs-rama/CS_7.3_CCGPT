import {boot} from '../replay/evidence/desk-fixture.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
export const rows=[];
const next=async (n,module,scenario,expected,fn,p='P1')=>{
 const f=await boot(),id='C'+String(n).padStart(2,'0');
 try{ const [ok,observed]=await fn(f);f.check();rows.push({id,module,scenario:'UI · '+scenario,expected,observed,result:ok===true?'Pass':ok===false?'Fail':'Review',priority:ok?'':p});console.log(id,rows.at(-1).result,observed)}
 catch(e){console.log('ERR',id,e.message.slice(0,155),e.stack.split('\n')[1],f.d.querySelector('dialog[open]')?.textContent.slice(-150));rows.push({id,module,scenario,expected,observed:'Harness: '+e.message.slice(0,120),result:'Review',priority:''})}
 finally{f.w.close()}
};
const close=f=>{if(f.all('#modal[open]').length)f.dlg('close')};
const sample=(f,scenario='8 L filter dimensions',mailboxId='uk')=>{f.nav('inbox');f.act('v7-sample');f.submit({scenario,mailboxId});return f.content('h1').split(' ')[0]};
const review=(f,id)=>{f.act('v7-conversation',id);f.dlg('v7-email-reviewed');close(f)};
const fresh=(f,m='uk')=>{f.role('U2');const id=sample(f,'8 L filter dimensions',m);f.act('claim');f.act('questions-open');f.submit();review(f,id);return id};
const send=(f,id,text='Dimensions verified and sent.',ack=false)=>{
 f.act('v7-conversation',id);f.input('#v7-reply',text,'input');if(ack)f.input('#v7-ack-only',true);f.input('#v7-final-confirm',true);f.submit({},'#v7-reply-form');
};
const accepted=f=>{f.click('dialog[open] [data-act="v7-reply-outcome"][data-arg$="|accepted"]');close(f)};
const finishQ=f=>{f.act('task-complete');f.submit({actual:true,outcome:'Answered by email',note:'Link in last email'})};
const happy=f=>{const id=fresh(f);send(f,id);accepted(f);finishQ(f);return id};
const status=(f,id)=>{f.act('status',id);f.submit({status:'Resolved',note:'Customer confirmed resolution'});let reason=f.d.querySelector('#modal[open] #form-error')?.textContent;close(f);if(!reason){f.act('status',id);f.submit({status:'Closed',note:'Close at customer request',confirmed:true});close(f)}const ds=f.data(),t=ds.tickets.find(t=>t.ticket_id===id);return {status:t.status,reason,ds,t}};
const openTicket=(f,id)=>{f.nav('tickets');f.input('#ticket-search',id);f.act('ticket',id)};
await next(1,'Email inbox','8 L answer accepted. Customer then asks for 6 L height. Review, send an answer and close without opening Questions.','Both questions captured for VOC or agent asked to log the second one.',f=>{
 const id=happy(f);assert.equal(sample(f,'Ask again on latest classified email'),id);review(f,id);
 send(f,id,'I sent the six litre height specification.');accepted(f);const q=status(f,id);
 return [q.status!=='Closed'||q.t.question_count===2,id+' '+q.status+', '+q.ds.communications.filter(m=>m.ticket_id===id&&m.direction==='inbound').length+' incoming messages, '+q.t.question_count+' question(s), '+q.ds.questions.filter(x=>x.ticket_id===id).map(x=>x.question_id).join(' ')]
});
await next(2,'Email inbox','Insert acknowledgement, add only a signature and record acceptance. Attempt to finish the question by email.','A signature alone should not turn the acknowledgement into an answer.',f=>{
 const id=fresh(f);f.act('v7-conversation',id);f.dlg('v7-reply-template');f.input('#v7-reply',f.get('#v7-reply').value+'\nRegards, Rithika','input');f.input('#v7-final-confirm',true);f.submit({},'#v7-reply-form');accepted(f);finishQ(f);if(f.all('#modal[open]').length)return [true,f.content('#form-error')];const q=status(f,id);
 return [q.status!=='Closed',id+' '+q.status+' with only acknowledgement and signature. '+q.ds.communications.find(m=>m.ticket_id===id&&m.direction==='inbound').message_outcome?.kind]
});
await next(3,'Calls','Verified US call about sizes. Customer reports child hospitalised in disposition note. Select Question answered, resolve and close.','Safety concern should require a manager decision before closure.',f=>{
 f.role('U2');f.nav('calls');f.act('ct-incoming');f.submit({});f.dlg('ct-new');f.act('intake-proceed');f.qtopic(0);f.click('[data-q-action=answer]');const id=f.save();f.act('claim');f.act('ct-detail');f.dlg('ct-link');f.submit({identityConfirmed:true,ticketId:id});
 for(const s of ['Customer answered','Completed'])f.click('dialog[open] [data-act="ct-event"][data-arg*="'+s+'"]');
 f.dlg('ct-disposition');f.submit({disposition:'Question answered',note:'My child was hospitalised. I found mould inside the filter.'});close(f);
 const q=status(f,id);const call=q.ds.calls.find(v=>v.ticketId===id);
 return [q.status!=='Closed',id+' '+q.status+' · '+call.id+' retained '+call.note+' Safety tasks '+q.ds.followups.filter(x=>x.ticketId===id&&/safety/i.test(x.title)).length];
},'P0');
await next(4,'Calls','Log missed US call, select Wrong number and leave note blank.','Require evidence to suppress future callbacks when nobody was reached.',f=>{
 f.role('U2');f.nav('calls');f.act('ct-incoming');f.submit({outcome:'Missed'});f.dlg('ct-disposition');f.submit({disposition:'Wrong number'});close(f);
 const d=f.data(),c=d.calls[0],o=d.followups.filter(x=>x.sourceId===c.id&&x.status==='open');return [o.length>0||null,c.id+' · '+c.disposition+' · '+o.length+' open tasks. Note length '+c.note.length];
},'P2');
await next(5,'Email inbox','Two messages pending. Submit without selecting which one the reply answers.','Refuse the submission and preserve both questions.',f=>{
 const id=fresh(f);sample(f,'Ask again on latest classified email');review(f,id);send(f,id);
 const msg=f.content('#v7-reply-error');return [/Select the messages/.test(msg),msg]
});
await next(6,'Email inbox','Customer thanks staff after proper resolution. Review the thanks and record a courtesy-only outcome.','Allow closure and avoid inflating VOC.',f=>{
 const id=happy(f);sample(f,'Thank you on latest email');review(f,id);f.act('v7-conversation',id);f.dlg('v7-courtesy');f.submit();close(f);const q=status(f,id);return [q.status==='Closed'&&Number(q.t.question_count)===1,id+' '+q.status+' · '+q.t.question_count+' question']
});
await next(7,'Automation settings','Change final text after confirming the reply.','A fresh human confirmation is required.',f=>{
 const id=fresh(f);f.act('v7-conversation',id);f.input('#v7-reply','Answer one','input');f.input('#v7-final-confirm',true);f.input('#v7-reply','Answer two','input');const c=f.get('#v7-final-confirm').checked;return [!c,'Final confirmation '+String(c)]
});
await next(8,'AI insights','Approve and use a draft but do not queue a reply. Compare metrics, sent mail and exports.','One use in composer, zero outbox items.',f=>{
 const id=fresh(f);f.act('ai-draft',id);f.submit();f.click('#ai-approve');f.click('#ai-use');close(f);f.role('U1');f.nav('ai-insights');f.act('ai-report-export');const s=decodeURIComponent(f.get('dialog[open] a[download]').getAttribute('href').split(',').slice(1).join(','));close(f);
 const ds=f.data(),out=ds.communications.filter(x=>x.ticket_id===id&&x.direction==='outbound').length;return [s.includes('Draft used in reply')&&out===0,'AI event rows '+ds.aiEvents.length+'; outbound '+out]
});
await next(9,'Review requests','UK review queued, result unknown. Customer opts out. Inspect stop task, original status and reminder flag.','Preserve the unknown outcome and create one follow-up.',f=>{
 f.role('U2');f.nav('reviews');f.act('ticket','V7-RESOLVED');f.act('v7-review','V7-RESOLVED');f.submit({});f.dlg('v7-review-outcome','REVIEW-V7-1|unknown');f.dlg('v7-review-preference','V7-RESOLVED');f.submit({preference:'Do not request reviews',reason:'Customer asks not to be contacted'});close(f);const ds=f.data(),r=ds.reviews[0],n=ds.followups.filter(t=>t.sourceType==='review'&&t.status==='open').length;return [n===1&&r.vendorCheckRequired&&r.status.includes('unknown'),r.status+' · stop tasks '+n+' · vendor check '+r.vendorCheckRequired]
});
await next(10,'Email inbox','Customer asks another question. Record both answers separately and close.','Both question records and contact outcomes are retained.',f=>{
 const id=happy(f);sample(f,'Ask again on latest classified email');review(f,id);f.act('questions-open');f.submit();send(f,id,'6 litre size response');accepted(f);finishQ(f);const q=status(f,id),n=q.ds.communications.filter(m=>m.ticket_id===id&&m.direction==='inbound'&&m.message_outcome).length;return [q.status==='Closed'&&Number(q.t.question_count)===2&&n===2,q.status+' · '+q.t.question_count+' question rows, '+n+' linked outcomes']
});
if(import.meta.url.endsWith('channel-ui.mjs')&&!process.argv[1].endsWith('channel.mjs'))process.exit(0);
