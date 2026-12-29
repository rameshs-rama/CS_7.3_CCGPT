import {boot} from './replay/evidence/desk-fixture.mjs';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const results=[];
const test=async(id,run)=>{
 const f=await boot();
 try{const resultsText=await run(f);f.check();console.log('PASS',id,resultsText);results.push({id,resultsText,status:'Pass'});}
 catch(e){console.log('FAIL',id,e.stack.split('\n').slice(0,5).join('\n'),f.d.querySelector('#note-error')?.textContent,f.d.querySelector('#form-error')?.textContent,f.d.querySelector('#toast')?.textContent);process.exitCode=1;results.push({id,error:e.message,status:'Fail'});}
 finally{f.w.close()}
};
const minutesAgo=n=>new Date(Date.now()+19800000-n*60000).toISOString().slice(0,16);
function save(f,late=false){
 f.role('U2');f.start();f.input('#channel','Call','input');f.qtopic(0);
 if(late){f.input('#received',minutesAgo(7200),'input');assert.equal(f.get('#intake-deadline').hidden,false);}
 return f.save();
}
function readCSV(f){
 const link=f.d.querySelector('dialog[open] a[download]');if(!link)return [];
 const raw=decodeURIComponent(link.getAttribute('href').split(',').slice(1).join(',')).replace(/^\uFEFF/,'');f.dlg('close');
 const grid=[];let row=[],v='',quoted=false;
 for(let i=0;i<raw.length;i++){const c=raw[i];if(c==='"'){if(quoted&&raw[i+1]==='"'){v+='"';i++}else quoted=!quoted;}else if(c===','&&!quoted){row.push(v);v=''}else if(c==='\r'&&raw[i+1]==='\n'&&!quoted){row.push(v);grid.push(row);row=[];v='';i++}else v+=c;}
 row.push(v);grid.push(row);const head=grid.shift();return grid.map(row=>{if(row.length!==head.length||quoted)throw Error('Unexpected CSV shape');return Object.fromEntries(head.map((k,i)=>[k,row[i]]))});
}

async function compareMissed(before){
 return test('MD-03 UI · '+(before?'open':'answered')+' missed-period CSV via both routes',f=>{
  const id=save(f,true);
  if(!before){
   f.act('claim');f.act('task-complete');f.submit({outcome:'Answered by phone',note:'Sent size chart by phone',actual:true});
   assert.equal(f.all('dialog[open]').length,0);f.finish(id);assert.match(f.content(),/Closed/);
  }
  f.role('U1');f.nav('insights');f.input('#report-source','ticket');f.act('report-export');
  const a=readCSV(f);f.act('task-view','Missed in period');f.act('tasks-export');const b=readCSV(f);
  assert.ok(a.length);const one=rows=>rows.filter(x=>x.ticket_id===id);
  assert.equal(one(a).length,1);assert.equal(one(b).length,1);
  const row=one(a)[0],other=one(b)[0];
  assert.equal(row.first_missed_deadline,row.case_due);assert.equal(row.followup_compliance,'Missed');assert.equal(row.original_due,row.first_missed_deadline);
  for(const key of ['first_missed_deadline','owner_at_first_miss','ticket_entry_minutes','customer_wait_minutes','resolution_delay_minutes','case_due','question_due','recovery_due','followup_compliance'])assert.equal(row[key],other[key],key);
  assert.equal(row.status,before?'open':'completed');assert.equal(row.owner_at_first_miss,'Rithika');assert.ok(+row.ticket_entry_minutes>=7200);
  if(!before){assert.ok(+row.customer_wait_minutes>=7200);assert.ok(+row.resolution_delay_minutes>=2880);}
  return [id,one(a).length,one(b).length,row.owner_at_first_miss,row.first_missed_deadline,row.status,row.followup_compliance,row.ticket_entry_minutes,row.customer_wait_minutes,row.resolution_delay_minutes];
 });
}
await compareMissed(true);await compareMissed(false);
const send=f=>f.click('#note-form button[type=submit]');
function note(f,at){f.input('#note-kind','Customer reply received');f.input('#note-text','Please confirm the measurements','input');f.input('#note-time',at)}
await test('MD-03 UI · overdue case, immediate alert and recovery',f=>{
 const id=save(f,true);
 assert.match(f.content(),/Overdue · owner alerted/);assert.match(f.content(),/Recovery ·/);
 f.act('claim');f.act('task-open');assert.match(f.content('#modal'),/Recovery agreed/);
 f.dlg('task-edit');f.submit({dueAt:minutesAgo(-1445),reason:'Customer requested morning call'});
 assert.ok(!f.d.querySelector('#modal[open]'));
 f.nav('dashboard');assert.match(f.content(),/Overdue/);
 f.nav('tasks');assert.match(f.content(),/Recovery/);
 const ds=f.data(),t=ds.tickets.find(t=>t.ticket_id===id),q=ds.questions.find(q=>q.ticket_id===id),cb=ds.followups.find(t=>t.ticketId===id);
 assert.equal(t.resolution_due,cb.firstMissedAt);assert.equal(q.due_at,t.resolution_due);
 assert.equal(q.recovery_due,cb.recoveryDueAt);assert.equal(cb.ownerAtFirstMiss,'U2');
 return [id,q.ticket_entry_minutes,q.followup_compliance,q.due_at,q.recovery_due];
});
await test('MD-04 UI · old reply blocked and corrected',f=>{
 const id=save(f);note(f,'1999-01-01T00:00');assert.equal(f.get('#earlier-warning').hidden,false);
 send(f);assert.match(f.content('#note-error'),/Record earlier/);
 f.click('#fix-activity-time');assert.equal(f.get('#earlier-warning').hidden,true);send(f);
 const ds=f.data(),items=ds.activities.filter(x=>x.ticketId===id&&x.type==='Customer reply received');
 assert.equal(items.length,1);assert.equal(items[0].correctedFrom,'1999-01-01T00:00+05:30');return [id,items[0].at,items[0].recordedAt];
});
await test('MD-04 UI · genuine earlier contact',f=>{
 const id=save(f);note(f,minutesAgo(1440));f.click('#keep-activity-time');f.input('#earlier-reason','Earlier email');f.input('#earlier-reference','MSG-113');send(f);
 assert.match(f.content(),/Earlier email · MSG-113/);
 const ds=f.data(),a=ds.activities.filter(x=>x.ticketId===id&&x.type==='Customer reply received').at(-1);assert.equal(a.historicalReason,'Earlier email');assert.equal(a.actorId,'U2');
 return [id,a.at,a.recordedAt,a.historicalReference];
});
await test('MD-04 UI · historical answer after historical manual note still requires proof',f=>{
 const id=save(f);f.act('claim');note(f,minutesAgo(1440));f.click('#keep-activity-time');f.input('#earlier-reason','Earlier email');f.input('#earlier-reference','MSG-113');send(f);
 f.act('contact-reviewed');f.submit({channel:'Email',contactAt:minutesAgo(1340),reference:'MAIL-321',confirmed:true});
 assert.match(f.content('#form-error'),/Record earlier contact/);
 f.click(f.all('#edit-form button').find(el=>el.textContent==='Record earlier contact'));f.submit({historicalReason:'Earlier email'});
 assert.equal(f.all('dialog[open]').length,0);
 const ds=f.data(),a=ds.activities.find(x=>x.ticketId===id&&x.type==='Customer update answered');
 assert.equal(a.historicalReference,'MAIL-321');assert.ok(Date.parse(a.at)<Date.parse(a.recordedAt));return [id,a.at,a.recordedAt,a.historicalReason];
});
await test('MD-04 UI · immediate historic email proof',f=>{
 f.role('U2');f.start();f.input('#channel','Email','input');f.qtopic(0);f.click('[data-q-action=answer]');f.input('#received',minutesAgo(1440),'input');
 f.input('#answerTime',minutesAgo(1200),'input');f.input('#answerRef','MAIL-153','input');
 f.save();assert.match(f.content('#new-error'),/Record earlier contact/);
 f.click(f.all('#manual-proof button').find(el=>el.textContent==='Record earlier contact'));f.input('[name=historicalReason]','Earlier email');
 const id=f.save(),ds=f.data(),q=ds.questions.find(q=>q.ticket_id===id);
 assert.equal(q.history.at(-1).historicalReason,'Earlier email');assert.match(q.history.at(-1).reason,/MAIL-153/);
 return [id,q.created_at,q.answered_at,q.history.at(-1).reason];
});
function wrong(f){
 f.role('U2');f.nav('calls');f.act('ct-incoming');f.submit({outcome:'Missed'});f.dlg('ct-disposition');f.submit({disposition:'Wrong number'});
 assert.ok(!f.get('#ct-stop-fields').hidden);assert.ok(f.get('#wrongNumberReason').required);
}
await test('MD-05 UI · cancelled unconfirmed disposition keeps both tasks',f=>{
 wrong(f);f.dlg('close');const ds=f.data(),call=ds.calls.at(-1),tasks=ds.followups.filter(t=>t.sourceId===call.id&&t.status==='open');assert.equal(tasks.length,2);return [call.id,tasks.map(t=>t.step)];
});
await test('MD-05 UI · suppress and restore once',f=>{
 wrong(f);f.submit({wrongNumberReason:'Invalid number',confirmWrongNumber:true});assert.match(f.content('#modal'),/Invalid number/);f.dlg('ct-correct-number');f.submit({correctionReason:'Reviewed the customer phone number'});
 assert.match(f.content('#modal'),/Callback active/);f.dlg('close');f.nav('tasks');f.input('#task-source','call');assert.match(f.content(),/Return missed customer call/);
 const ds=f.data(),call=ds.calls.at(-1),tasks=ds.followups.filter(t=>t.sourceId===call.id&&t.status==='open');assert.equal(tasks.length,1);assert.equal(tasks[0].step,'callback');assert.equal(call.wrongNumber.previousTaskId,tasks[0].id);return [call.id,tasks[0].id,call.wrongNumberCorrection.correctionReason];
});
writeFileSync('intake-ui-results.json',JSON.stringify(results,null,2));
process.exit(process.exitCode||0);
