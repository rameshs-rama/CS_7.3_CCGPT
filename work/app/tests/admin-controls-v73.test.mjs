import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {assertDelegation,recordResetReview,effectiveScope,renameMaster} from '../dist/admin.js';
import {categoryFilterMatches} from '../dist/category-analytics.js';
import {questionExportRows} from '../dist/question-analytics.js';
import {initialiseTicketActors,validateTicketStatus} from '../dist/workflow-access.js';
import {transferWorker} from '../dist/work-handover.js';
import {TaskBook} from '../dist/operations.js';
import {initialiseCatalog} from '../dist/catalog.js';
const at='2026-12-24T10:02:00Z', later='2026-12-25T14:00:00Z';
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseTicketActors(db);
 const role={id:'staffing',name:'Assign basic accounts',grants:['read','users','roles','accounts']};
 db.roles.push(role);
 const delegate={id:'D',name:'Delegate',roles:['staffing'],status:'Active',scope:'United Kingdom',email:'delegate@example.com'};
 db.users.push(delegate);
 return {db,delegate,role,admin:db.users[0]};
}
test('V7.3 delegated users cannot change their own or another privileged identity',()=>{
 const {db,delegate,admin}=fixture();
 for(const who of [admin,delegate,db.users[3]]){
  assert.throws(()=>assertDelegation(db,delegate,'user',who,{...who,roles:['super']},at),/Super Admin/);
  assert.throws(()=>assertDelegation(db,delegate,'user',who,{...who,email:'second@example.com'},at),/Super Admin/);
 }
 assert.equal(db.adminLog.length,6);
 assert(db.adminLog.every(x=>x.actorId===delegate.id&&x.at===at));
 assert.doesNotThrow(()=>assertDelegation(db,admin,'user',delegate,{...delegate,roles:['head']},at));
});
test('V7.3 creating another account or editing a colleague’s role cannot bypass authority',()=>{
 const {db,delegate,role}=fixture();
 const simple={id:'basic',name:'Basic',grants:['read']};
 db.roles.push(simple);
 const base={scope:delegate.scope,roles:[simple.id]};
 assert.doesNotThrow(()=>assertDelegation(db,delegate,'user',null,base,at));
 for(const id of ['cm','super','head','finance','staffing','cs']){
  assert.throws(()=>assertDelegation(db,delegate,'user',null,{...base,roles:[id]},at),/Super Admin/);
 }
 for(const proposed of [['read','export'],['read','work'],['read','roles']]){
  assert.throws(()=>assertDelegation(db,delegate,'role',simple,{...simple,grants:proposed},at),/Super Admin/);
  assert.throws(()=>assertDelegation(db,delegate,'role',role,{...role,grants:proposed},at),/Super Admin/);
 }
 assert.throws(()=>assertDelegation(db,delegate,'user',null,{...base,scope:'France'},at),/market scope/);
 delegate.status='Inactive';
 assert.throws(()=>assertDelegation(db,{...delegate,status:'Active'},'user',null,base,at),/permission/);
});
test('V7.3 effective approval scope follows global decision authorities and country managers',()=>{
 const {db}=fixture();
 for(const roles of [['super'],['head'],['head','cm','cs']])assert.equal(effectiveScope({roles,scope:'France'}),'All markets');
 assert.equal(effectiveScope(db.users[3]),'United Kingdom');
});
test('V7.3 reset self-review preserves pending status, records the denial and allows a different reviewer',()=>{
 const {db,delegate,admin}=fixture();
 const request={id:'ZZZ',requesterId:delegate.id,email:delegate.email,status:'Pending verification'};
 db.resets.push(request);assert.throws(()=>recordResetReview(db,request,delegate,at),/different reviewer/);
 assert.equal(request.status,'Pending verification');assert.equal(request.reviewHistory[0].action,'Self-review refused');
 assert(recordResetReview(db,request,admin,at).eligible);assert.equal(request.accountId,delegate.id);
 assert.deepEqual(request.reviewHistory.map(r=>r.actorId),[delegate.id,admin.id]);
});
test('V7.3 ticket and source-question filters resolve current channels without merging a reused alias',()=>{
 const {db}=fixture(),channels=db.masters['Query Channels'];
 const t=db.tickets[0];assert.equal(t.channelId,'QUE-1');
 renameMaster(db,'Query Channels',channels[0],'Service mail');channels.push({id:'NEW',name:'Email',active:true});
 assert(categoryFilterMatches(db,t,{channel:'Service mail'}));
 assert(!categoryFilterMatches(db,t,{channel:'Email'}));assert(categoryFilterMatches(db,t,{channel:'QUE-1'}));
 const other={...t,channelId:'NEW'};assert(categoryFilterMatches(db,other,{channel:'Email'}));
 assert(!categoryFilterMatches(db,other,{channel:'Service mail'}));
 t.questions=[{id:'Q',primary:true,categoryId:t.categoryId,productIds:[],history:[],sourceMessageId:'MSG'}];
 const [q]=questionExportRows(db,[t]);assert.equal(q.channel_id,'QUE-1');assert.equal(q.channel,'Service mail');
 assert(!categoryFilterMatches(db,{channel:q.channel,channelId:q.channel_id},{channel:'Email'}));
});
test('V7.3 pending takeover blocks status and task changes, preserving first deadline after acceptance',()=>{
 const {db}=fixture(),t=db.tickets[0],first=db.users[2],second=db.users[1];
 assert.equal(t.workerId,first.id);db.tasks=[];db.taskNext=0;
 const flow=new TaskBook(db,{clock:()=>at,actor:()=>second});
 const task=flow.create({ticketId:t.id,title:'Support enquiry',ownerId:first.id,dueAt:later});
 const values={ownerId:second.id,dueAt:'2026-12-25T15:00:00Z',reason:'Customer requested later call'};
 assert.throws(()=>flow.revise(task,values),/takeover/);
 transferWorker(db,t,second,{action:'Request',version:t.version,at});
 assert.throws(()=>validateTicketStatus(db,second,t,'Waiting for finance','Awaiting review'),/takeover/);
 assert.throws(()=>flow.revise(task,values),/takeover/);assert.equal(task.dueAt,later);assert.equal(task.ownerId,first.id);
 transferWorker(db,t,first,{action:'Accept',version:t.version,at});
 flow.revise(task,values);assert.equal(task.ownerId,second.id);assert.equal(task.originalDueAt,later);
 assert.doesNotThrow(()=>validateTicketStatus(db,second,t,'Waiting for finance','Waiting on finance'));
});
