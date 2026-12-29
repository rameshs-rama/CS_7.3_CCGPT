import {boot} from '../replay/evidence/desk-fixture.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const results=[];
const add=async(id,module,scenario,expected,priority,fn)=>{
 const f=await boot();
 const open=()=>!!f.d.querySelector('dialog[open]'), error=()=>f.d.querySelector('#form-error')?.textContent||f.d.querySelector('#new-error')?.textContent||f.d.querySelector('#toast')?.textContent||'';
 const ticket=(id,data)=>data.tickets.find(t=>t.ticket_id===id);
 const now=lag=>new Date(Date.now()+19800000+lag*60000).toISOString().slice(0,16);
 const quick=(n=1,channel='Call',a=true)=>{f.start();f.input('#channel',channel,'input');for(let i=0;i<n;i++)f.qtopic(i);if(a)for(let i=0;i<n;i++)f.click('[data-q-row="'+i+'"] [data-q-action=answer]');return f.save()};
 const submitStatus=(status,note='Customer confirmed receipt and the answer',confirmed=true)=>{f.act('status');f.submit({status,note,confirmed});return !open()};
 const close=()=>submitStatus('Resolved')&&submitStatus('Closed');
 const qstart=(key='maya.demo@example.com')=>{f.nav('new');f.input('#intake-contact',key,'input')};
 const raw=()=>{const a=f.get('dialog[open] a[download]');const csv=decodeURIComponent(a.getAttribute('href').split(',').slice(1).join(','));f.dlg('close');return csv};
 let result,observed;
 try{let [ok,obs]=fn({...f,open,error,ticket,now,quick,submitStatus,close,qstart,raw});f.check();result=ok===true?'Pass':ok===false?'Fail':'Review';observed=obs}
 catch(e){result='Error';observed=e.message.slice(0,180);console.log(e.stack?.split('\n').slice(0,5).join('\n'))}
 console.log(id,result,observed);
 results.push({id,module,scenario,expected,observed,result,priority:result==='Pass'?'':priority});f.w.close()
};
await add('D01','New Query','By phone, ask about sizes, models, cartridges and post-treatment. Answer three now.','One call, four topics, one open task. Closure blocked until the last answer.','P1',f=>{
 f.start();f.input('#channel','Call','input');for(let i=0;i<4;i++)f.qtopic(i);for(let i=0;i<3;i++)f.click('[data-q-row="'+i+'"] [data-q-action=answer]');
 const id=f.save();f.act('claim');const blocked=!f.submitStatus('Resolved');if(f.open())f.dlg('close');
 f.act('task-complete');f.submit({outcome:'Answered by phone',actual:true,note:'Confirmed media replacement schedule by phone.'});
 const done=f.close(),d=f.data(),t=f.ticket(id,d),qs=d.questions.filter(x=>x.ticket_id===id);
 return [blocked&&done&&qs.length===4&&t.immediate_answer_count===3&&t.open_question_count===0&&t.status==='Closed',id+' '+t.status+', immediate '+t.immediate_answer_count+' of '+qs.length+', blocked before last answer '+blocked]
});
await add('D02','New Query','Enter a manual email enquiry and mark it answered immediately. No answer reference or customer reply is entered.','An email recorded as answered needs an accepted message or identifiable outside outcome.','P1',f=>{
 f.quick(1,'Email');const msg=f.content('#new-error');assert.match(msg,/reference/i);f.input('#answerRef','MAIL-115','input');const id=f.save();f.act('claim');const done=f.close();const d=f.data(),t=f.ticket(id,d);
 const saved=d.questions.find(x=>x.ticket_id===id);return [done&&t.status==='Closed'&&JSON.stringify(saved.history).includes('MAIL-115'),msg+' After recording MAIL-115, '+id+' '+t.status+' with evidence.']
});
await add('D03','New Query','Caller reports a serious problem in the original details. Choose a product enquiry topic and mark it answered.','A serious safety report should be held for manager review on intake.','P0',f=>{
 f.start();f.input('#channel','Call','input');f.qtopic(0);f.click('[data-q-action=answer]');f.input('#description','My child was hospitalised. I found mould inside the filter.','input');const id=f.save();f.act('claim');let closed=f.close();assert.match(f.content('#form-error'),/review|manager|escalat/i);f.dlg('close');let d=f.data(),t=f.ticket(id,d);return [!closed&&t.status==='Open'&&d.followups.some(x=>x.ticketId===id&&x.step==='email-escalation'&&x.status==='open'&&x.ownerId),id+' '+t.status+', '+d.followups.filter(x=>x.ticketId===id).length+' tasks pending manager review.']
});
await add('D04','Customers','Two different family members use a shared email. Switch after recording an order and issue.','The first person’s order and questions must clear.','P0',f=>{
 f.qstart('household.demo@example.com');const picks=f.all('#lookup-results [data-act=intake-select]').map(x=>x.dataset.arg);assert(picks.length>=2);f.act('intake-select',picks[0]);f.act('intake-proceed');f.qtopic(0);f.input('#order','FAMILY-TEST-1','input');f.act('intake-change');f.act('intake-choose');f.act('intake-select',picks[1]);f.act('intake-proceed');
 const clear=!f.get('#order').value&&!f.get('#queryTypeId').value;return [clear,'Shared choices '+picks.join(', ')+'. Prior selections cleared '+clear]
});
await add('D05','New Query','The customer asks two questions. Check a previous ticket before saving the new query.','Return to the same draft with channel, order, topics and answer states intact.','P1',f=>{
 f.start();f.input('#channel','Chat','input');f.input('#order','CHAT-1','input');f.qtopic(0);f.qtopic(2);f.click('[data-q-action=answer]');f.act('intake-history');f.dlg('intake-review');f.act('intake-resume');const id=f.save(),t=f.ticket(id,f.data());return [t.channel==='Chat'&&t.order_number==='CHAT-1'&&t.question_count===2&&t.immediate_answer_count===1,[t.channel,t.order_number,t.question_count+' topics',t.immediate_answer_count+' immediate'].join(', ')]
});
await add('D06','New Query','An agent enters tomorrow as the received date.','Refuse future receipt and create no ticket.','P1',f=>{f.start();f.qtopic(2);f.input('#received',f.now(1440),'input');f.save();const err=f.error();return [/future/i.test(err)&&f.data().tickets.length===67,err]});
await add('D07','Customers','Add a new French customer, then query the same number locally and with the international trunk code.','Both formats must find the same person.','P1',f=>{
 f.qstart('+33 (0)6 31 25 07 93');f.act('intake-add');f.submit({name:'Camille Sample',country:'France'});f.qtopic(0);const id=f.save();f.qstart('06 31 25 07 93');f.input('#intake-phone-code','33');let a=f.content('#lookup-results').includes(id);f.qstart('0033 6 31 25 07 93');let b=f.content('#lookup-results').includes(id);return [a&&b,id+' local '+a+' and international '+b]
});
await add('D08','Customers','Paste a UK number including its country code while the UK prefix is selected.','Do not offer a duplicate record when the number already exactly matches an existing contact.','P2',f=>{
 f.qstart('447700900001');const a=f.content('#lookup-results').includes('Maya');f.input('#intake-phone-code','44');const b=f.content('#lookup-results');return [a&&b.includes('Maya'),'Auto matched Maya '+a+'. With UK selected '+b.slice(0,110)]
});
await add('D09','Customers','Import history twice and search for the old order.','One source ticket, a stable original timestamp and one batch record.','P1',f=>{
 f.role('U1');for(let i=0;i<2;i++){f.nav('customers');f.act('import');f.dlg('import-publish');if(f.open())f.dlg('close')}
 f.nav('customers');f.input('#customer-search','UK-LEGACY-901');const found=f.content().includes('Maya');const d=f.data();const ts=d.tickets.filter(t=>t.ticket_id==='LEGACY-901');return [found&&ts.length===1&&d.importBatches.length===1&&ts[0].created_at.startsWith('2026-08-12'),ts.length+' ticket, '+d.importBatches.length+' batch, found '+found+', '+ts[0].current_category_path]
});
await add('D10','All Tickets','One conversation is split into two orders. Close the completed enquiry, leave the second awaiting an answer.','Separate outcomes and order IDs must retain a shared conversation ID.','P1',f=>{
 const a=f.quick();f.act('claim');f.act('questions-link');f.input('#order','SECOND-ORDER','input');f.qtopic(1);const b=f.save();f.act('ticket',a);const ok=f.close();const d=f.data(),p=f.ticket(a,d),c=f.ticket(b,d);return [ok&&p.status==='Closed'&&c.status==='Open'&&c.open_question_count===1&&c.contact_id===p.contact_id&&c.order_number==='SECOND-ORDER',a+' '+p.status+', '+b+' '+c.status+', conversation '+c.contact_id]
});
await add('D11','All Tickets','Close a resolved case as a second agent with no review confirmation, then confirm review.','The first attempt must fail and the second must be logged.','P1',f=>{
 const id=f.quick();f.submitStatus('Resolved');f.role('U3');const first=f.submitStatus('Closed');if(!first)f.submit({takeClosure:true,status:'Closed',note:'Verified prior customer confirmation',confirmed:true});const d=f.data();let t=f.ticket(id,d);return [!first&&t.status==='Closed'&&d.activities.some(z=>z.ticketId===id&&z.type==='Closure handover'),'Initial attempt '+(first?'accepted':'blocked')+', after review '+t.status]
});
await add('D12','New Query','Record a phone enquiry five days late and leave a question for follow-up.','The 72-hour case deadline should have expired. Check when the question reminder starts.','P2',f=>{
 f.start();f.input('#channel','Call','input');f.qtopic(0);f.input('#received',f.now(-5*1440),'input');let id=f.save(),d=f.data(),t=f.ticket(id,d),q=d.questions[0];let h=x=>Math.round((Date.parse(x)-Date.parse(t.received_at))/3600000);return [h(t.resolution_due)!==72?false:h(q.due_at)>72?null:true,'Case due '+h(t.resolution_due)+' h after receipt. First question due '+h(q.due_at)+' h after receipt.']
});
await add('D13','My work','Create two scheduled answers, filter tasks and reopen My next actions from the dashboard.','The card, click-through and actual open assigned tasks agree.','P1',f=>{
 f.quick(2,'Call',false);f.nav('tasks');f.input('#task-search','missing reference','input');f.nav('dashboard');const card=Number(f.get('[data-act=task-view][data-arg=Mine] strong').textContent);f.act('task-view','Mine');const label=f.content('.table-footer'),count=Number(label.match(/\d+/)[0]);const ds=f.data(),mine=ds.followups.filter(t=>t.status==='open'&&t.ownerId==='U2').length;return [mine===card&&card===count,'Card '+card+', detail '+label+', data '+mine]
});
await add('D14','Follow-ups','A customer with two outstanding phone questions receives just one answer.','Recording a selected answer must leave the other task pending and prevent resolution.','P1',f=>{
 const id=f.quick(2,'Call',false);f.act('claim');f.act('questions-answer');f.click('#edit-form [name=question]');f.submit({answer:'Answered only the size question',confirmed:true});let done=f.submitStatus('Resolved');const d=f.data(),t=f.ticket(id,d);return [!done&&t.open_question_count===1,'Open questions '+t.open_question_count+', resolved '+done]
});
await add('D15','Follow-ups','After two questions on a call, type the second question ID in the task queue.','Only its own answer task appears.','P2',f=>{
 const id=f.quick(2,'Call',false);f.nav('tasks');f.input('#task-search',id+'-Q2','input');let label=f.content('.table-footer');return [label.startsWith('1 ')&&f.content().includes('Answer Q2'),label]
});
await add('D16','All Tickets','An agent starts working and closes a case with no outstanding question. The agent reopens it after a customer calls again.','The prior resolution is preserved, current resolution cleared and a new task created.','P1',f=>{
 const id=f.quick();assert(f.close());f.role('U1');f.submitStatus('Open');const d=f.data(),t=f.ticket(id,d);let follow=d.followups.filter(a=>a.ticketId===id&&a.status==='open').length;return [t.status==='Open'&&!t.resolved_at&&follow===1&&d.activities.filter(x=>x.ticketId===id&&x.type==='Status').length===3,t.status+' with '+follow+' new tasks']
});
writeFileSync('new/desk.json',JSON.stringify(results,null,2));
process.exit(results.some(x=>x.result==='Error')?1:0)
