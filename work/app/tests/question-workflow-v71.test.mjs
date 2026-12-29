import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog,categoryUsage} from '../dist/catalog.js';
import {initialiseOperations,TaskBook,productInUse} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initAIAccess} from '../dist/access-v7.js';
import {initCloudTalk,receiveIncomingCall,linkCallToTicket,simulateCallEvent,recordCallDisposition} from '../dist/cloudtalk-v7.js';
import {initialiseQuestions,prepareQuestions,recordQuestions,checkQuestionAccess,updatePrimaryQuestion,checkLink,linkTickets} from '../dist/questions.js';
import {taskOwnerEligible,validateTicketStatus} from '../dist/workflow-access.js';
import {resolutionIssue} from '../dist/replacements.js';
import {classifyTicketRecord} from '../dist/cs-records.js';
import {questionExportRows} from '../dist/question-analytics.js';
const at='2026-12-23T09:00:00.000Z';
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initialiseQuestions(db);initAIAccess(db);initCloudTalk(db);
 const u=db.users.find(u=>u.id==='U2');
 const t={id:'DEMO-1001',country:'United States',customerId:'CUS-309',brand:db.tickets[0].brand,channel:'Call',workerId:u.id,worker:u.name,ownerId:u.id,events:[],status:'Open',version:1,created:at,categoryId:'QCAT-1',category:'Enquiry > Product > Available sizes',type:'Enquiry',queryTypeId:'QUE-2'};
 db.tickets.unshift(t);
 const f={db,t,u,time:at};
 f.flow=new TaskBook(db,{clock:()=>f.time,actor:()=>f.u});
 f.row=(i,more={})=>({queryTypeId:'QUE-2',mainCategoryId:db.categoryNodes.find(x=>x.id==='QCAT-1').parentId,childCategoryId:'QCAT-'+i,ownerId:u.id,status:'Follow-up',dueAt:'2026-12-24T14:30',...more});
 f.save=(rows,opts={initial:true})=>{const qs=prepareQuestions(db,t,f.u,rows,f.time,opts);recordQuestions(t,qs,f.flow);return qs;};
 return f;
}
test('QW01 four questions, three recorded answers and one real task, then closed without changing a service approval',()=>{
 const {t,db,u,flow,row,save}=fixture(),old=structuredClone(db.requests);
 const qs=save([1,2,3,4].map(i=>row(i,{status:i===4?'Follow-up':'Answered',productIds:i===1?['SKU-1','SKU-3','SKU-1']:[]})));
 assert.equal(flow.open(t.id).length,1);assert.equal(qs.length,4);assert.equal(qs[0].productIds.length,2);
 assert.match(resolutionIssue(db,t.id,[]),/outstanding question/);
 flow.finishSource('ticket',t.id,'Service request raised');assert.equal(qs[3].status,'Follow-up');
 flow.finish(flow.get(qs[3].taskId),'Answered by phone');
 assert.equal(resolutionIssue(db,t.id,flow.open(t.id)),'');assert.equal(qs[3].immediate,false);assert.equal(qs[3].answeredById,u.id);
 for(const status of ['Resolved','Closed']){validateTicketStatus(db,u,t,status,'Customer confirmed');t.status=status;}
 assert.throws(()=>prepareQuestions(db,t,u,[row(1)],at),/Reopen/);
 assert.equal(questionExportRows(db).length,4);assert.deepEqual(db.requests,old);
});
test('QW02 repeated same topic retains distinct notes, one reminder per follow-up, no cancellation and no unclaimed completion',()=>{
 const {t,u,flow,row,save}=fixture();const [q1,q2]=save([row(1,{text:'Counter space'}),row(1,{text:'Shelf height'})]);
 assert.notEqual(q1.taskId,q2.taskId);assert.equal(flow.open(t.id).length,2);
 const task=flow.get(q1.taskId);
 assert.throws(()=>flow.finish(task,'cancelled','cancelled'),/answer/);
 t.workerId='U3';assert.throws(()=>flow.finish(task,'Answered'),/Start working/);t.workerId=u.id;
 assert.throws(()=>flow.finish(task,' '),/answer/);flow.finish(task,'Dimensions shared');flow.finish(task,'No duplicate');
 assert.equal(q1.history.length,2);assert.equal(q2.status,'Follow-up');assert.equal(flow.open(t.id).length,1);
});
test('QW03 changing owner and due dates preserves a missed commitment and resolves under a second agent',()=>{
 const f=fixture(),{db,t,flow,row,save}=f;const [q]=save([row(3)]),task=flow.get(q.taskId);
 f.time='2026-12-24T10:05:00.000Z';
 assert.throws(()=>flow.revise(task,{ownerId:'U4',dueAt:'2026-12-25T14:30',reason:'UK only'}),/eligible/);
 flow.revise(task,{ownerId:'U3',dueAt:'2026-12-25T14:30',reason:'Handover'});
 assert.equal(q.dueAt,task.dueAt);assert.equal(q.ownerId,'U3');assert.equal(task.ownerAtFirstMiss,'U2');
 assert.equal(task.firstMissedAt,task.originalDueAt);assert.equal(flow.missed('2026-12-24','2026-12-24').length,1);
 f.u=db.users.find(x=>x.id==='U3');t.workerId=f.u.id;flow.finish(task,'Explained cartridges');
 assert.equal(q.answeredById,'U3');assert.equal(q.createdById,'U2');assert.equal(q.history[1].before.ownerId,'U2');
});
test('QW04 bad sibling leaves no partial questions, classification, product or task changes',()=>{
 const {t,db,row,save}=fixture(),before=structuredClone(t);
 for(const bad of [{queryTypeId:'QUE-1'},{productIds:['gone']},{childCategoryId:'CAT-1'},{dueAt:'2027-02-31T12:00'},{dueAt:'2026-12-23T14:29'},{text:'x'.repeat(501)},{ownerId:'U7'},{status:'Approved'}]){
  assert.throws(()=>save([row(1),row(2,bad)]),/Question 2/);
  assert.deepEqual(t,before);assert.equal(db.tasks.length,0);
 }
});
test('QW05 all demo roles enforce work permissions, active scope and ticket version while avoiding role changes',()=>{
 const {t,db}=fixture();assert.equal(db.users.length,8);
 for(const u of db.users){t.workerId=u.id;if(['U2','U3','U5','U1'].includes(u.id))assert.equal(checkQuestionAccess(db,t,u,1).id,u.id);else assert.throws(()=>checkQuestionAccess(db,t,u,1));}
 const actor=db.users[0];t.workerId=actor.id;
 assert.throws(()=>checkQuestionAccess(db,t,actor,0),/changed/);actor.status='Disabled';assert.throws(()=>checkQuestionAccess(db,t,actor,1),/active/);
});
test('QW06 supervisor classification is independent of immediate outcome, historical snapshot is retained',()=>{
 const {db,t,u,row,save,flow}=fixture();t.categoryId='CAT-15';t.category='Needs classification';
 const [q,other]=save([row(1,{mainCategoryId:'__review',childCategoryId:'',status:'Answered'}),row(2,{status:'Answered'})],{initial:true,allowReview:true});
 assert.throws(()=>validateTicketStatus(db,u,t,'Resolved','Customer confirmed'),/manager/);
 const manager=db.users.find(x=>x.id==='U5');
 const change=classifyTicketRecord(db,t,manager,{...row(3),reason:'Cartridge question confirmed',baseVersion:t.version},at);
 updatePrimaryQuestion(db,t,change,manager.id,at);
 assert.equal(q.categorySnapshot.categoryId,'CAT-15');assert.equal(q.categoryId,'QCAT-3');assert.equal(other.categoryId,'QCAT-2');
 assert.equal(q.immediate,true);assert.equal(flow.open(t.id).length,0);assert.equal(q.history.at(-1).actorId,manager.id);
});
test('QW07 answered questions do not waive the normal approval or returns checks',()=>{
 const {t,db,row,save}=fixture();save([row(1,{status:'Answered'})]);
 const pending=db.tickets.find(x=>x.id==='DEMO-208'),approved=db.tickets.find(x=>x.id==='DEMO-104');
 for(const ticket of [pending,approved]){const block=resolutionIssue(db,ticket.id,[]);assert.ok(block);ticket.questions=t.questions;assert.equal(resolutionIssue(db,ticket.id,[]),block);}
});
test('QW08 linked order reuses conversation, never inherits questions or authority and rejects a changed customer',()=>{
 const {t,db,row,save,u}=fixture();save([row(1,{status:'Answered'})]);
 const next={id:'OTHER',customerId:t.customerId,country:t.country};assert.throws(()=>checkLink(db,{...next,customerId:'wrong'},u,t.id,t.version));
 assert.throws(()=>checkLink(db,next,u,t.id,0),/changed/);
 linkTickets(checkLink(db,next,u,t.id,t.version),next);db.tickets.push(next);
 assert.deepEqual(next.relatedTicketIds,[t.id]);assert.deepEqual(t.relatedTicketIds,[next.id]);
 assert.equal(t.contactId,next.contactId);assert.equal(next.questions,undefined);assert.equal(next.workerId,undefined);assert.equal(questionExportRows(db)[0].related_ticket_ids[0],next.id);
});
test('QW09 comparison-only products and secondary categories cannot be deleted as unused',()=>{
 const {db,t,row,save}=fixture();assert.equal(categoryUsage(db,'QCAT-3'),0);
 db.masters.Products.push({name:'Example cartridge',id:'SKU-5',active:true,brand:t.brand});
 save([row(1),row(3,{productIds:['SKU-5']})]);assert.equal(categoryUsage(db,'QCAT-3'),1);assert.equal(productInUse(db,'SKU-5'),true);
});
test('QW10 email review assignment requires both work and email permission',()=>{
 const {db,t,u}=fixture(),task={ticketId:t.id,step:'email-initial-classification',sourceType:'ticket'};
 assert.ok(taskOwnerEligible(db,u,task));const roles=structuredClone(db.roles);for(const r of roles)r.grants=r.grants.filter(x=>x!=='emailSend');
 assert.equal(taskOwnerEligible(db,u,task,roles),false);assert.ok(taskOwnerEligible(db,u,{...task,step:'followup'},roles));
});
test('QW12 an unread customer reply on a captured conversation must be reviewed, even after the last answer',()=>{
 const {db,t,row,save}=fixture();save([row(1,{status:'Answered'})]);t.email={unread:1};assert.match(resolutionIssue(db,t.id,[]),/Email conversation/);
 t.email.unread=0;assert.equal(resolutionIssue(db,t.id,[]),'');
});
test('QW11 incoming CloudTalk call links only after identity verification, holds wrap-up and answers separately',()=>{
 const {db,u,t,save,row,flow}=fixture();
 const call=receiveIncomingCall(db,u,{callUuid:'in-1',eventId:'incoming',phone:'+12025550103',marketId:'us',outcome:'Incoming ringing'},at);
 t.pendingCallId=call.id;const qs=save([row(1,{status:'Answered'}),row(2)]);
 assert.match(resolutionIssue(db,t.id,[]),/outstanding question/);assert.match(resolutionIssue({...db,tickets:[{...t,questions:[]}]},t.id,[]),/link the incoming call/);
 const link=identityConfirmed=>linkCallToTicket(db,call.id,u,{ticketId:t.id,ticketVersion:t.version,baseVersion:call.version,identityConfirmed,identityEvidence:'Confirmed phone and customer'},at);
 assert.throws(()=>link(false));assert.equal(qs[0].sourceCallId,'');link(true);assert.equal(qs[0].sourceCallId,call.id);
 for(const outcome of ['Customer answered','Completed'])simulateCallEvent(db,call.id,u,{baseVersion:call.version,eventId:outcome,outcome},at);
 assert.ok(resolutionIssue(db,t.id,flow.open(t.id)));flow.finish(flow.get(qs[1].taskId),'Answered by agent');
 assert.ok(resolutionIssue(db,t.id,flow.open(t.id)));
 recordCallDisposition(db,call.id,u,{baseVersion:call.version,disposition:'Question answered'},at);
 assert.equal(resolutionIssue(db,t.id,flow.open(t.id)),'');assert.equal(questionExportRows(db).length,2);
 assert.ok(questionExportRows(db).every(r=>r.source_call_id===call.id&&r.channel==='Call'));
});
