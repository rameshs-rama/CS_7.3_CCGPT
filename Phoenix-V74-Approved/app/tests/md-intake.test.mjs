import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initialiseOperations,TaskBook,future} from '../dist/operations.js';
import {initialiseQuestions,prepareQuestions,recordQuestions} from '../dist/questions.js';
import {requireAnswerEvidence} from '../dist/email-resolution.js';
import {initEmail,receiveEmail} from '../dist/email-v7.js';
import {initCloudTalk,recordCallDisposition,receiveIncomingCall,correctWrongNumber,startOutboundCall} from '../dist/cloudtalk-v7.js';
import {questionExportRows} from '../dist/question-analytics.js';
import {csvText,demoDataExport} from '../dist/cs-records.js';
import {caseTiming,checkAnswerTime,validateManualActivity,missedSummary,commitmentTiming} from '../dist/intake-history.js';

const received='2026-12-21T04:30:00.000Z'; // Monday, 10 am IST
const deadline=future(72,received),saturday=future(120,received),asLocal=at=>future(5.5,at).slice(0,16);
function fixture(at=saturday){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initialiseQuestions(db);initCloudTalk(db);
 const u=db.users.find(x=>x.id==='U2'),t={id:'MD3-1',country:'United States',customerId:'CUS-309',brand:db.tickets[0].brand,channel:'Call',worker:u.name,workerId:u.id,status:'Open',owner:u.name,ownerId:u.id,events:[],version:1,created:at,recorded:at,received,resolutionDue:deadline,slaBasis:'Customer receipt · 72 hours',categoryId:'QCAT-1',category:'Enquiry > Product > Available sizes',type:'Enquiry',queryTypeId:'QUE-2'};
 db.tickets.unshift(t);
 const f={db,t,u,time:at},flow=new TaskBook(db,{clock:()=>f.time,actor:()=>f.u});
 f.ask=(due=future(24,at))=>{
  const [q]=prepareQuestions(db,t,f.u,[{queryTypeId:'QUE-2',mainCategoryId:db.categoryNodes.find(n=>n.id==='QCAT-1').parentId,childCategoryId:'QCAT-1',ownerId:f.u.id,status:'Follow-up',dueAt:asLocal(due)}],f.time,{initial:true});
  recordQuestions(t,[q],flow);return flow.get(q.taskId);
 };
 f.flow=flow;
 f.miss=(id='call1')=>receiveIncomingCall(db,f.u,{callUuid:id,eventId:'missed-'+id,outcome:'Missed',marketId:'us',phone:'+12025550103'},f.time);
 f.mark=(c,options={})=>recordCallDisposition(db,c.id,f.u,{baseVersion:c.version,disposition:'Wrong number',wrongNumberReason:'Confirmed wrong number',confirmWrongNumber:true,...options},f.time);
 f.reverse=(c,version=c.version)=>correctWrongNumber(db,c.id,f.u,{baseVersion:version,correctionReason:'Verified customer number'},f.time);
 f.callbacks=()=>flow.open().filter(t=>t.step==='callback');
 f.json=()=>demoDataExport(db,db.users.find(x=>x.id==='U1'),f.time).datasets;
 return f;
}
test('MD-03-T01 Monday receipt, Saturday entry, Sunday promise keeps missed Thursday case due',()=>{
 const f=fixture(),task=f.ask(),q=f.t.questions[0];
 assert.equal(task.firstMissedAt,deadline);assert.equal(task.dueAt,q.dueAt);
 assert.equal((Date.parse(saturday)-Date.parse(task.dueAt))/3600000,48);
 assert.equal(task.ownerAtFirstMiss,'U2');assert.equal(f.flow.reminders('U2')[0],task);
 assert.equal(Date.parse(task.recoveryDueAt),Date.parse(future(144,received)));
 assert.equal(task.recoveryDueAt,q.questionDueAt);
 assert.equal(f.json().followups.find(x=>x.id===task.id).recoveryDueAt,q.questionDueAt);
});
test('MD-03-T02 earlier question commitment takes precedence and remains enforceable',()=>{
 const f=fixture(received),task=f.ask(future(12,received));
 assert.equal(Date.parse(task.dueAt),Date.parse(future(12,received)));assert.equal(task.firstMissedAt,null);
 assert.throws(()=>f.flow.revise(task,{ownerId:f.u.id,dueAt:deadline,reason:'Extend'}),/earlier/);
 f.time=future(13,received);f.flow.check();assert.equal(task.firstMissedAt,task.originalDueAt);
});
test('MD-03-T03 recovery changes never clear the first miss or erase the recorded intake',()=>{
 const f=fixture(),task=f.ask(),recovery=future(18,saturday);
 f.flow.revise(task,{ownerId:'U2',dueAt:recovery,reason:'Promised Tuesday call'});
 assert.equal(task.dueAt,deadline);assert.equal(task.firstMissedAt,deadline);assert.equal(task.recoveryDueAt,recovery);
 const before=structuredClone(task);
 assert.throws(()=>f.flow.revise(task,{ownerId:'U2',dueAt:future(-1,saturday),reason:'Already past'}),/future/);
 assert.deepEqual(task,before);assert.equal(f.db.tickets[0],f.t);
});
test('MD-03-T04 handover reassigns the reminder, preserving first miss attribution',()=>{
 const f=fixture(),task=f.ask();
 f.flow.revise(task,{ownerId:'U3',dueAt:task.dueAt,reason:'Shift handover'});
 assert.equal(f.flow.reminders('U3')[0],task);assert.equal(task.ownerAtFirstMiss,'U2');
 assert.equal(f.t.questions[0].ownerId,'U3');assert.equal(task.firstMissedAt,deadline);
 assert.equal(task.history.filter(x=>x.action==='Deadline missed').length,1);
});
test('MD-03-T05 complete late, reconcile missed-period CSV, current overdue, timing and question totals',()=>{
 const f=fixture(),task=f.ask(),missed=()=>f.flow.missed('2026-12-24','2026-12-24'),current=()=>f.flow.open().filter(t=>Date.parse(t.dueAt)<Date.parse(f.time));
 assert.equal(missed().length,1);assert.equal(current().length,1);assert.equal(f.flow.missed('2026-12-26','2026-12-26').length,0);
 f.time=future(2,saturday);f.flow.finish(task,'Customer received the measurements');f.t.resolvedAt=f.time;
 assert.equal(missed().length,1);assert.equal(current().length,0);
 const row=questionExportRows(f.db,[f.t])[0],summary=missedSummary(missed(),f.db.tickets);
 assert.equal(row.ticket_entry_minutes,7200);assert.equal(row.customer_wait_minutes,7320);assert.equal(row.resolution_delay_minutes,3000);
 assert.equal(row.first_missed_deadline,deadline);assert.equal(row.followup_compliance,'Missed');assert.equal(summary.delay,'3000 min (1/1)');
 const csv=csvText(missed().map(task=>({first_missed_deadline:task.firstMissedAt,...commitmentTiming(task,f.t)})));
 assert.ok(csv.includes('2026-12-24T04:30'));assert.match(csv,/"7200","7320","3000"/);assert.ok(csv.includes('Missed'));
});

const prior='1999-01-01T00:00+05:30',manual=(f,at,options={})=>validateManualActivity(f.t,{at,recordedAt:f.time,kind:'Customer reply received',...options});
test('MD-04-T01 historical reply requires a deliberate choice, reason and source',()=>{
 const f=fixture();assert.throws(()=>manual(f,prior),/Record earlier contact/);
 assert.throws(()=>manual(f,prior,{allowHistory:true,historicalReason:'Earlier email'}),/reference/);
 assert.equal(f.t.events.length,0);
});
test('MD-04-T02 ordinary updates need no reason and a corrected date remains auditable',()=>{
 const f=fixture(),ordinary=manual(f,saturday);
 assert.deepEqual(ordinary,{at:saturday,recordedAt:saturday});
 const update=manual(f,saturday,{correctedFrom:prior});f.t.events.push(update);
 assert.deepEqual(f.t.events,[{...ordinary,correctedFrom:prior}]);
});
test('MD-04-T03 genuine earlier email retains occurrence, recording time, reason, reference and actor',()=>{
 const f=fixture(future(24,received)),detail={allowHistory:true,historicalReason:'Earlier email',historicalReference:'MAIL-3421'};
 const event=manual(f,received,detail);f.t.events.push({...event,type:'Customer reply received',actor:f.u.name,actorId:f.u.id});
 assert.throws(()=>manual(f,received,detail),/already/);
 const saved=f.json().activities.find(e=>e.ticketId===f.t.id);assert.equal(saved.at,received);
 assert.equal(saved.recordedAt,f.time);assert.equal(saved.historicalReference,'MAIL-3421');assert.equal(saved.actorId,'U2');assert.equal(saved.historicalReason,'Earlier email');
 assert.equal(f.t.resolutionDue,deadline);
});
test('MD-04-T04 future events, old remedy and unrelated reply evidence cannot clear later work',()=>{
 const f=fixture(),task=f.ask();
 assert.throws(()=>manual(f,future(1,saturday)),/up to now/);
 assert.throws(()=>manual(f,'2026-02-30T12:00+05:30'),/calendar/);
 assert.throws(()=>manual(f,received,{allowHistory:true,historicalReason:'Delayed evidence',historicalReference:'M10',taskId:task.id}),/cannot complete/);
 assert.throws(()=>checkAnswerTime({at:received},f.t.questions),/predates/);
 f.db.v7.messages=[{ticketId:f.t.id,direction:'inbound',requiresOutcome:true,id:'old',outcome:{at:received,channel:'Email'}}];
 assert.throws(()=>requireAnswerEvidence(f.db,f.t.id,'Answered by email',f.t.questions[0]),/predates/);
 assert.equal(task.status,'open');assert.equal(f.t.questions[0].status,'Follow-up');
});
test('MD-04-T05 replay mailbox evidence once and exclude negative or unverified durations',()=>{
 const f=fixture();initEmail(f.db,saturday);
 const mail={id:'Mail-401',mailboxId:'us',threadId:'thread-401',subject:'Product query',text:'What sizes?',from:'incoming@example.com',receivedAt:received};
 const first=receiveEmail(f.db,mail,f.u,saturday),second=receiveEmail(f.db,mail,f.u,future(2,saturday));
 assert.equal(first.message.id,mail.id);assert.equal(first.message.receivedAt,received);assert.equal(first.message.recordedAt,saturday);
 assert.equal(second.duplicate,true);assert.equal(first.ticket,second.ticket);assert.equal(first.ticket.events.filter(e=>e.emailMessageId===mail.id).length,1);
 assert.deepEqual(caseTiming({...f.t,received:future(3,saturday),resolvedAt:received}),{ticket_entry_minutes:null,customer_wait_minutes:null,resolution_delay_minutes:null});
});
test('MD-05-T01 wrong-number suppression is atomic and rejects missing reason or confirmation',()=>{
 const f=fixture(),c=f.miss(),before=structuredClone(c);
 for(const options of [{wrongNumberReason:''},{wrongNumberReason:'No answer'},{confirmWrongNumber:false}])assert.throws(()=>f.mark(c,options),/verified reason|Confirm/);
 assert.deepEqual(c,before);assert.equal(f.callbacks().length,1);
});
test('MD-05-T02 one confirmed reason closes only that callback and disposition with an audit record',()=>{
 const f=fixture(),c=f.miss(),other=f.miss('call2'),cb=f.callbacks()[0];f.mark(c);
 assert.equal(cb.status,'cancelled');assert.equal(f.flow.open().filter(x=>x.sourceId===c.id).length,0);
 assert.equal(f.callbacks()[0].sourceId,other.id);assert.equal(c.wrongNumber.previousTaskId,cb.id);
 const call=f.json().calls.find(x=>x.id===c.id);
 assert.equal(call.wrongNumber.wrongNumberReason,'Confirmed wrong number');assert.equal(call.wrongNumber.actorId,'U2');assert.equal(call.wrongNumber.at,saturday);
});
test('MD-05-T03 no answer is actionable without mandatory notes or false suppression',()=>{
 const f=fixture(),c=f.miss();f.mark(c,{disposition:'No answer',confirmWrongNumber:false,wrongNumberReason:''});
 assert.equal(c.disposition,'No answer');assert.equal(c.wrongNumber,undefined);assert.equal(f.callbacks().length,1);assert.equal(c.note,'');
});
test('MD-05-T04 mapped correction twice reopens one original callback, preserving history and deadline',()=>{
 const f=fixture(),c=f.miss(),cb=f.callbacks()[0],due=cb.dueAt;f.mark(c);
 const version=c.version;f.time=future(25,saturday);
 assert.throws(()=>correctWrongNumber(f.db,c.id,f.db.users[0],{baseVersion:version,correctionReason:'Bad role'},f.time),/mapped/);
 f.reverse(c,version);f.reverse(c,version);
 assert.deepEqual(f.callbacks().map(t=>t.id),[cb.id]);assert.equal(cb.originalDueAt,due);assert.equal(cb.firstMissedAt,due);
 assert.equal(cb.history.filter(e=>e.action==='Callback restored').length,1);
 assert.equal(c.wrongNumberCorrection.actorId,'U2');assert.equal(c.disposition,'Callback required');
 const g=fixture(),old=g.miss();g.mark(old);const fresh=g.miss('already-open');
 g.reverse(old);assert.equal(g.callbacks().length,1);assert.equal(g.callbacks()[0].sourceId,fresh.id);
});
test('MD-05-T05 correcting a wrong number cannot supersede an independently verified no-contact preference',()=>{
 const f=fixture(),c=f.miss();f.mark(c);
 const other=f.miss('privacy-stop');f.mark(other,{disposition:'No further contact requested',note:'Email STOP-23'});
 f.reverse(c);assert.equal(f.callbacks().length,0);assert.equal(c.wrongNumberCorrection.suppressed,true);
 assert.equal(other.note,'Email STOP-23');assert.equal(other.disposition,'No further contact requested');
 assert.throws(()=>startOutboundCall(f.db,f.t.id,f.u,{requestId:'redial',baseVersion:f.t.version},saturday),/no-further-contact/);
 const again=f.miss('later-missed');assert.equal(f.callbacks().length,0);
 assert.throws(()=>f.mark(again,{disposition:'Callback required'}),/no-contact/);
 f.mark(again,{disposition:'No answer'});assert.equal(f.callbacks().length,0);
 const mistaken=f.miss('another-mistake');f.mark(mistaken);f.reverse(mistaken);assert.equal(f.callbacks().length,0);assert.equal(mistaken.wrongNumberCorrection.suppressed,true);
});
