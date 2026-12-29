import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {assertUserAccessChange,assertRoleAccessChange,resetIdentity,recordResetReview,masterEditable,assertMasterEditable} from '../dist/admin.js';

function fixture(){const db=seed();initialiseCatalog(db);initialiseOperations(db,'2026-10-30T00:00:00Z');const flow=new TaskBook(db,{clock:()=> '2026-10-30T00:00:00Z',actor:()=>db.users[0]});flow.seed();return {db,flow};}
const byId=(db,id)=>db.users.find(user=>user.id===id);

test('both non-active states require handover and preserve task history',()=>{
 const {db}=fixture(),user=byId(db,'U2'),before=JSON.stringify(db);
 for(const status of ['Invited','Inactive'])assert.throws(()=>assertUserAccessChange(db,user,{...user,status}),/Hand over/);
 assert.equal(JSON.stringify(db),before);
});

test('active user cannot lose required work grant or ticket country scope',()=>{
 const {db}=fixture(),user=byId(db,'U2');
 assert.throws(()=>assertUserAccessChange(db,user,{...user,roles:['steward']}),/Hand over/);
 assert.throws(()=>assertUserAccessChange(db,user,{...user,scope:'Canada'}),/Hand over/);
});

test('harmless name and role-union changes remain allowed',()=>{
 const {db}=fixture(),user=byId(db,'U2');
 assert.doesNotThrow(()=>assertUserAccessChange(db,user,{...user,name:'Updated name'}));
 assert.doesNotThrow(()=>assertUserAccessChange(db,user,{...user,roles:['cs','steward']}));
});

test('scope narrowing remains allowed when all owned work is within that market',()=>{
 const {db}=fixture(),user=byId(db,'U2');
 for(const ticket of db.tickets)ticket.country='United Kingdom';
 assert.doesNotThrow(()=>assertUserAccessChange(db,user,{...user,scope:'United Kingdom'}));
});

test('a user can become inactive after outstanding work is handed over',()=>{
 const {db}=fixture(),user=byId(db,'U2');
 for(const task of db.tasks)if(task.ownerId===user.id&&task.status==='open')task.ownerId='U3';
 for(const ticket of db.tickets)for(const field of ['owner','worker','taskOwner'])if(ticket[field]===user.name)ticket[field]='Brinda';
 assert.doesNotThrow(()=>assertUserAccessChange(db,user,{...user,status:'Inactive'}));
});

test('shared role edits validate every affected user before changing any grants',()=>{
 const {db}=fixture(),role=db.roles.find(role=>role.id==='cs'),before=JSON.stringify(db);
 assert.throws(()=>assertRoleAccessChange(db,role,{...role,grants:['read']}),/Hand over/);
 assert.equal(JSON.stringify(db),before);
 assert.doesNotThrow(()=>assertRoleAccessChange(db,role,{...role,name:'Customer Support'}));
});

test('equivalent grant from a second role prevents a false handover block',()=>{
 const {db}=fixture(),role=db.roles.find(role=>role.id==='cs');
 db.roles.push({id:'backup',name:'Backup work',grants:['read','work','assign']});
 for(const user of db.users.filter(user=>user.roles.includes('cs')))user.roles.push('backup');
 assert.doesNotThrow(()=>assertRoleAccessChange(db,role,{...role,grants:['read']}));
});

test('decision, logistics and dispute owners cannot lose required authority',()=>{
 const {db}=fixture(),manager=byId(db,'U4'),logistics=byId(db,'U6'),finance=db.roles.find(role=>role.id==='finance');
 assert.throws(()=>assertUserAccessChange(db,manager,{...manager,roles:['cs']}),/Hand over/);
 assert.throws(()=>assertUserAccessChange(db,logistics,{...logistics,roles:['cs']}),/Hand over/);
 assert.throws(()=>assertRoleAccessChange(db,finance,{...finance,grants:finance.grants.filter(grant=>grant!=='dispute')}),/Hand over/);
});

test('read access loss is blocked even when a prior task owner was already out of scope',()=>{
 const {db}=fixture(),user=byId(db,'U2'),role=db.roles.find(role=>role.id==='cs');user.scope='Canada';
 assert.throws(()=>assertRoleAccessChange(db,role,{...role,grants:role.grants.filter(grant=>grant!=='read')}),/Hand over/);
});

test('classification owner cannot lose managerial authority while retaining work',()=>{
 const {db,flow}=fixture(),user=byId(db,'U5');
 flow.create({ticketId:'DEMO-104',sourceId:'CLASSIFY-TEST',step:'classification',title:'Classify customer issue',ownerId:user.id,dueAt:'2026-10-31T00:00:00Z'});
 assert.throws(()=>assertUserAccessChange(db,user,{...user,roles:['cs']}),/Hand over/);
});

test('missing reset account remains unmatched through repeated review',()=>{
 const {db}=fixture(),request=db.resets.find(request=>request.id==='RESET-102'),admin=byId(db,'U1');
 recordResetReview(db,request,admin,'2026-10-30T00:00:00Z');
 recordResetReview(db,request,admin,'2026-10-30T00:01:00Z');
 assert.equal(request.status,'Reviewed — no account');assert.equal(request.accountId,null);assert.equal(request.reviewHistory.length,1);assert.equal(resetIdentity(db,request).eligible,false);
});

test('reset uses normalized current account identity, with history and no password state',()=>{
 const {db}=fixture(),request=db.resets[0],admin=byId(db,'U1');request.status='Pending verification';request.email='  BRINDA.DEMO@EXAMPLE.COM  ';
 recordResetReview(db,request,admin,'2026-10-30T00:00:00Z');
 assert.equal(request.status,'Verified — link not sent (demo)');assert.equal(request.accountId,'U3');assert.equal(request.reviewHistory[0].previousStatus,'Pending verification');assert(!('password' in request));
 // V7.4 UAT-12. Deactivation must never rewrite an already signed decision.
 const completed=structuredClone(request);
 byId(db,'U3').status='Inactive';
 assert.equal(recordResetReview(db,request,admin,'2026-10-30T00:01:00Z').eligible,false);
 assert.equal(resetIdentity(db,request).eligible,false);
 assert.deepEqual(request,completed);
 assert.equal(request.reviewHistory.length,1);
});

test('ambiguous and invited accounts cannot be recorded as verified; CS review is denied',()=>{
 const {db}=fixture(),request=db.resets[0],admin=byId(db,'U1');
 byId(db,'U3').status='Invited';assert.equal(resetIdentity(db,request).eligible,false);
 db.users.push({...byId(db,'U3'),id:'DUPLICATE'});assert.equal(resetIdentity(db,request).state,'Reviewed — ambiguous account');
 const before=JSON.stringify(request);assert.throws(()=>recordResetReview(db,request,byId(db,'U2'),'2026-10-30T00:00:00Z'),/permission/);assert.equal(JSON.stringify(request),before);
 recordResetReview(db,request,admin,'2026-10-30T00:00:00Z');assert.equal(request.status,'Reviewed — ambiguous account');
});

test('fixed lifecycle master rejects mutation while other master lists stay editable',()=>{
 const {db}=fixture(),before=JSON.stringify(db.masters['Query Statuses']);
 assert.equal(masterEditable('Query Statuses'),false);assert.throws(()=>assertMasterEditable('Query Statuses'),/fixed/);
 for(const name of Object.keys(db.masters).filter(name=>name!=='Query Statuses'))assert.doesNotThrow(()=>assertMasterEditable(name));
 assert.equal(JSON.stringify(db.masters['Query Statuses']),before);assert(db.tickets.filter(ticket=>ticket.status==='Open').length>0);assert(db.masters['Query Statuses'].some(status=>status.name==='Open'));
});
