import assert from 'node:assert/strict';
import {boot} from '../replay/evidence/desk-fixture.mjs';
import {writeFileSync} from 'node:fs';
const results=[];
function pending(f){
 f.start();f.qtopic(0);const id=f.save();f.act('claim');f.role('U3');f.act('claim');f.dlg('claim-confirm');return id;
}
function open(f,id,user){
 f.role(user);f.nav('tickets');f.input('#ticket-search',id,'input');f.act('ticket',id);
}
function attempt(f,id,change,expected){
 if(change==='status'){f.act('status');f.submit({status:'Waiting for finance',note:'Evidence is awaited'})}
 if(change==='assign'){f.act('assign');f.submit({ownerId:'U3'})}
 if(change==='task'){f.nav('tasks');f.input('#task-search',id,'input');f.act('task-open');f.dlg('task-edit');f.submit({ownerId:'U3',dueAt:new Date(Date.now()+8*3600000).toISOString().slice(0,16),reason:'New shift assigned'})}
 if(expected==='blocked'){assert.match(f.content('#form-error'),/takeover/);f.dlg('close')}
 else assert(!f.d.querySelector('dialog[open]'),f.d.querySelector('#form-error')?.textContent||'Dialog still open');
}
for(const method of ['Accept','Supervisor transfer']){
 const f=await boot();
 try{
  const id=pending(f);
  attempt(f,id,'status','blocked');attempt(f,id,'assign','blocked');attempt(f,id,'task','blocked');
  const before=f.data(),t=before.tickets.find(t=>t.ticket_id===id),q=before.questions.find(r=>r.ticket_id===id),task=before.followups.find(r=>r.ticketId===id);
  assert.equal(t.working_now_id,'U2');assert.equal(t.owner_id,'U2');assert.notEqual(t.status,'Waiting for finance');assert.equal(q.owner_id,'U2');assert.equal(q.due_at,task.originalDueAt);assert.equal(task.ownerId,'U2');
  open(f,id,method==='Accept'?'U2':'U5');
  if(method==='Accept')f.act('handover-accept');
  else{f.act('handover-override');f.submit({successorId:'U3',reason:'Shift handover'})}
  f.role('U3');attempt(f,id,'assign','allow');attempt(f,id,'status','allow');attempt(f,id,'task','allow');
  const after=f.data(),next=after.tickets.find(t=>t.ticket_id===id),newq=after.questions.find(r=>r.ticket_id===id),newTask=after.followups.find(r=>r.ticketId===id);
  assert.equal(next.working_now_id,'U3');assert.equal(next.owner_id,'U3');assert.equal(next.status,'Waiting for finance');assert(!next.handover);assert.equal(next.handover_history.at(-1).action,method);
  assert.equal(newq.owner_id,'U3');assert.equal(newTask.ownerId,'U3');assert.equal(newTask.originalDueAt,task.originalDueAt);assert.notEqual(newq.due_at,q.due_at);assert.equal(newTask.dueAt,newq.due_at);assert.equal(newTask.history.at(-1).actorId,'U3');
  results.push({method,result:'pass',id,initial:{status:t.status,assigned:t.owner_id,worker:t.working_now_id,questionOwner:q.owner_id,due:q.due_at},after:{status:next.status,assigned:next.owner_id,worker:next.working_now_id,questionOwner:newq.owner_id,due:newq.due_at},history:next.handover_history});
 }catch(e){console.error(e);results.push({method,result:'fail',error:e.message})}
 finally {f.w.close()}
}
// Exercise delegation through actual forms. Every rejected attempt must leave effective access unchanged.
{
 const f=await boot(),role=x=>f.role(x),users=()=>f.nav('users');
 try{
  role('U1');users();
  const good=()=>assert(!f.d.querySelector('dialog[open]'),f.d.querySelector('#form-error')?.textContent||'Expected successful save');
  const grantFields=perms=>Object.fromEntries(perms.map(p=>['grant-'+p,true]));
  const createRole=(name,perms)=>{f.act('role-add');f.submit({name,...grantFields(perms)});good();return f.data().roles.at(-1).id};
  const delegator=createRole('Shift delegate',['users','roles','read','work']);
  users();const peer=createRole('Basic support',['read']);
  users();const exportRole=createRole('Limited report access',['read','export']);
  users();f.act('user-add');f.submit({name:'Shift lead',email:'shift@example.com',scope:'United Kingdom',status:'Active',['role-'+delegator]:true});good();
  const initial=f.data(),uid=initial.users.at(-1).id;
  const refused=[];
  function reject(action,id,values,expected,why){
   f.act(action,id);f.submit(values);const message=f.content('#form-error');assert.match(message,expected,why+' — '+message);f.dlg('close');refused.push({why,message});
  }
  const base={name:'Test colleague',email:'colleague@example.com',scope:'United Kingdom',status:'Invited'};
  const forbidden=/separate Super Admin/i,own=/another Super Admin/i;
  role(uid);users();
  for(const r of ['super','head','cm',exportRole,delegator]){
   reject('user-add',null,{...base,['role-'+r]:true},forbidden,'New account · '+r);
  }
  reject('user-edit','U4',{'role-super':true},forbidden,'Add Super Admin to manager');
  reject('user-edit','U4',{status:'Inactive'},forbidden,'Deactivate existing manager');
  reject('user-edit','U4',{email:'replaced@example.com'},forbidden,'Replace manager email');
  reject('user-edit','U1',{name:'Assume manager name'},forbidden,'Rename standing Super Admin');
  reject('user-edit',uid,{scope:'France'},own,'Change own scope');
  reject('user-edit',uid,{'role-head':true},own,'Self-appoint Head of CS');
  reject('user-add',null,{...base,scope:'France',['role-'+peer]:true},/within your market/,'Out-of-scope account');
  reject('user-add',null,{...base,'role-cs':true},/beyond your own/,'CS receives powers not held by delegate');
  f.act('tab','Roles & permissions');
  reject('role-edit',delegator,{'grant-export':true},own,'Edit own assigned role');
  reject('role-edit',peer,{'grant-export':true},forbidden,'Edit peer to export');
  reject('role-edit','cs',{'grant-work':false},forbidden,'Change built-in CS role');
  reject('role-add',null,{name:'Power identity',...grantFields(['roles','accounts'])},forbidden,'New reset manager');
  reject('role-add',null,{name:'Extended identity',...grantFields(['read','emailSend'])},/beyond your own/,'Grant email send beyond own permissions');
  const denied=f.data();
  assert.deepEqual(denied.users,initial.users);assert.deepEqual(denied.roles,initial.roles);
  assert.equal(denied.audit.filter(x=>x.actorId===uid&&x.text?.startsWith('Blocked ')).length,refused.length);
  role(uid);users();f.act('tab','Roles & permissions');f.act('role-edit',peer);f.submit({'grant-work':true});good();
  f.act('role-add');f.submit({name:'Read-only shift role','grant-read':true});good();
  users();f.act('user-add');f.submit({...base,['role-'+peer]:true});good();
  const invited=f.data().users.at(-1);assert.equal(invited.status,'Invited');assert(!f.roleIds().includes(invited.id));
  role(uid);users();f.act('user-edit',invited.id);f.submit({status:'Active'});good();assert(f.roleIds().includes(invited.id));
  reject('user-edit',invited.id,{'role-super':true},forbidden,'Promote ordinary newly created colleague');
  f.act('user-edit',invited.id);f.submit({status:'Inactive'});good();assert(!f.roleIds().includes(invited.id));
  role('U1');users();f.act('user-edit',invited.id);f.submit({status:'Active','role-cm':true});good();
  const final=f.data(),appointed=final.users.find(x=>x.id===invited.id);
  assert.equal(appointed.scope,'United Kingdom');assert(appointed.roles.includes('cm'));
  assert.deepEqual(final.roles.find(x=>x.id==='super'),initial.roles.find(x=>x.id==='super'));
  assert.deepEqual(final.roles.find(x=>x.id===peer).grants.sort(),['read','work']);
  assert.equal(final.audit.filter(x=>x.actorId===uid&&x.text?.startsWith('Blocked ')).length,refused.length);
  assert.deepEqual(final.users.find(x=>x.id===uid),initial.users.find(x=>x.id===uid));
  results.push({method:'Independent and delegated user changes',result:'pass',refused,granted:['Edit ordinary role within own permissions','Create ordinary role within own permissions','Invite UK staff','Activate UK staff','Deactivate UK staff','Reactivation and Country Manager appointment by Super Admin'],subject:appointed.id,actor:uid});
 }catch(e){console.error(e);results.push({method:'Delegation',result:'fail',error:e.message})}
 finally{f.w.close()}
}
{
 const f=await boot();
 try{
  f.role('U1');f.nav('users');f.act('role-add');f.submit({name:'Credential reviewer','grant-accounts':true});const grant=f.data().roles.at(-1).id;
  f.nav('users');f.act('user-add');f.submit({name:'Identity desk',email:'identity@example.com',status:'Active',['role-'+grant]:true});const reviewer=f.data().users.at(-1).id;
  f.nav('profile');f.act('my-reset');f.nav('resets');const id=f.all('[data-act="reset-account"]').at(-1).dataset.arg;
  f.act('reset-account',id);assert.match(f.content('dialog'),/different reviewer/);f.dlg('close');assert.match(f.content(),/Pending verification/);
  f.role(reviewer);f.nav('resets');f.act('reset-account',id);f.dlg('reset-record');assert.match(f.content(),/Verified/);
  const ds=f.data();assert(ds.audit.find(e=>e.actorId==='U1'&&e.text?.includes(id)&&e.text?.includes('Self-review refused')));assert(ds.audit.find(e=>e.actorId===reviewer&&e.text?.includes(id)&&e.text?.includes('Verified')));
  results.push({method:'Super Admin self-review blocked, independent reviewer completed simulated verification',result:'pass',reviewer,id});
 }catch(e){console.error(e);results.push({method:'Super Admin reset review',result:'fail',error:e.message})}
 finally{f.w.close()}
}

writeFileSync(new URL('../evidence/admin-supplement.json',import.meta.url),JSON.stringify(results,null,2));
console.log(results.map(x=>[x.method,x.result]));
assert(results.every(x=>x.result==='pass'));
process.exit(0);
