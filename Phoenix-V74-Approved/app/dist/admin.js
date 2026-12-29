import {hasGrant,eligibleUser,taskOwnerEligible} from './workflow-access.js?v=v74-20261229-md1';
// Administration checks operate on proposed values before any account or role mutation.

const globalRoles = ['super','head'];
const decisionRoles = [...globalRoles,'cm'];
const sensitive = new Set(['users','roles','accounts','masters','correction','merge','importPublish','finance','dispute','export','kbPublish','automationManage','integrationsManage','developerTools']);
const advanced = (db,roles=[]) => roles.some(id=>decisionRoles.includes(id)||db.roles.find(r=>r.id===id)?.grants.some(g=>sensitive.has(g)));
export const effectiveScope=u=>u.roles.some(id=>globalRoles.includes(id))?'All markets':u.scope;
export const scopeIsGlobal=roles=>roles.some(id=>globalRoles.includes(id));
const sameIds=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id));

// Do not trust the role menu. Re-read the active account on every save.
export function assertDelegation(db,actor,kind,current,proposed,at){
 const u=db.users.find(x=>x.id===actor?.id);
 const refuse=reason=>{
  const subject=kind+' '+(current?.id||'(new)');
  (db.adminLog??=[]).unshift({at,actorId:u?.id,actor:u?.name,text:'Blocked '+subject+' change. '+reason});
  throw Error(reason);
 };
 if(u?.status!=='Active'||!hasGrant(db,u,kind==='user'?'users':'roles'))refuse('Current administration permission is required.');
 const superAdmin=u.roles.includes('super');
 const outsidePermission=grants=>grants.some(g=>!hasGrant(db,u,g));
 const beyondAccount=roles=>roles.some(id=>{const role=db.roles.find(x=>x.id===id);return !role||outsidePermission(role.grants);});
 if(kind==='user'){
  if(current?.id===u.id&&(!sameIds(u.roles,proposed.roles)||u.scope!==proposed.scope||u.status!==proposed.status||u.email!==proposed.email))
   refuse('Ask another Super Admin to change your own access or login email.');
  if(!superAdmin&&(advanced(db,current?.roles)||advanced(db,proposed.roles)))
   refuse('Only a separate Super Admin can assign or change privileged accounts.');
  if(!superAdmin&&(beyondAccount(current?.roles||[])||beyondAccount(proposed.roles)))
   refuse('A Super Admin must assign or change access beyond your own permissions.');
  if(!superAdmin&&!['All markets','All warehouses'].includes(u.scope)&&[current,proposed].filter(Boolean).some(target=>target.scope!==u.scope))
   refuse('Choose an account within your market scope.');
 }else{
  if(u.roles.includes(current?.id)&&!sameIds(current.grants,proposed.grants))
   refuse('Ask another Super Admin to change permissions for a role you hold.');
  if(!superAdmin&&(current?.builtin||advanced(db,[current?.id])||proposed.grants.some(g=>sensitive.has(g))||
   db.users.some(member=>member.roles.includes(current?.id)&&(advanced(db,member.roles)||(!['All markets','All warehouses'].includes(u.scope)&&member.scope!==u.scope)))))
   refuse('Only a separate Super Admin may change protected roles, privileged users or assignments outside your market.');
  if(!superAdmin&&(outsidePermission(proposed.grants)||outsidePermission(current?.grants||[])))
   refuse('A Super Admin must grant or change access beyond your own permissions.');
 }
}

export function assertUserAccessChange(db, current, proposed, roles = db.roles) {
 if (!current) return;
 const tasks = (db.tasks || []).filter(task => task.status === 'open' && task.ownerId === current.id);
 const tickets = db.tickets.filter(ticket => !['Resolved','Closed'].includes(ticket.status) && ([ticket.ownerId,ticket.workerId].includes(current.id)||ticket.ownerId===undefined&&ticket.workerId===undefined&&db.users.filter(x=>x.name===current.name).length===1&&[ticket.owner,ticket.worker].includes(current.name)));
 const losesWorkspace = current.status === 'Active' && proposed.status !== 'Active' || hasGrant(db,current,'read') && !hasGrant(db,proposed,'read',roles);
 const blockedTasks = tasks.filter(task => losesWorkspace || taskOwnerEligible(db,current,task) && !taskOwnerEligible(db,proposed,task,roles));
 const canWork = (user,ticket,definitions) => eligibleUser(db,user,'work',ticket,definitions);
 const blockedTickets = tickets.filter(ticket => losesWorkspace || canWork(current,ticket,db.roles) && !canWork(proposed,ticket,roles));
 if (blockedTasks.length || blockedTickets.length) {
  const references = [...blockedTasks.map(task => task.id),...blockedTickets.map(ticket => ticket.id)].slice(0,4).join(', ');
  throw Error('Hand over '+current.name+'’s open work before removing access ('+references+'). Keep the existing deadlines and history.');
 }
}

export function assertRoleAccessChange(db, current, proposed) {
 if(current){
  const roles = db.roles.map(role => role.id === current.id ? proposed : role);
  for (const user of db.users.filter(user => user.roles.includes(current.id))) assertUserAccessChange(db,user,user,roles);
 }
 if (proposed.grants.includes('work') && !proposed.grants.includes('read')) {
  throw Error('To create or update tickets, also select Read shared customers and tickets. No permissions were added automatically.');
 }
}

export function roleChangeLog(previous, role, actor, at, labels){
 const before = previous ? {id:previous.id,name:previous.name,grants:[...previous.grants]} : null;
 const after = {id:role.id,name:role.name,grants:[...role.grants]};
 const diff = (a,b) => a.filter(key=>!b.includes(key)).map(key=>labels[key]||key).join(', ') || 'None';
 const action=before?'Updated':'Created';
 const name=before&&before.name!==after.name ? before.name+' → '+after.name : after.name;
 const text=action+' role '+name+' ('+role.id+'). Added permissions: '+diff(after.grants,before?.grants||[])+'. Removed permissions: '+diff(before?.grants||[],after.grants)+'.';
 return {at,actorId:actor.id,actor:actor.name,type:'Role permissions',text,before,after};
}

export function staffMatches(db,member,query){
 const normal=value=>String(value??'').trim().toLowerCase().replace(/\s+/g,' ');
 const assigned=member.roles.map(id=>db.roles.find(r=>r.id===id)?.name).filter(Boolean).join(' + ');
 const needle=normal(query);
 return [member.name,member.email,member.id,member.scope,member.status,...member.roles,assigned].some(value=>normal(value).includes(needle));
}

export const resetComplete=request=>/^(Verified|Reviewed)(?:\s|$)/.test(request?.status||'');
export function resetIdentity(db, request) {
 if(resetComplete(request))return {eligible:false,final:true,state:request.status,accountId:request.accountId??null,message:'Review complete. This decision is read-only. A new reset needs a fresh request and independent verification.'};
 const email = String(request?.email || '').trim().toLowerCase();
 const matches = db.users.filter(user => String(user.email || '').trim().toLowerCase() === email);
 if (matches.length !== 1) return {eligible:false,state:matches.length ? 'Reviewed — ambiguous account' : 'Reviewed — no account',accountId:null,message:matches.length ? 'More than one staff account matches. Resolve the account identity before recording a verified reset.' : 'No matching staff account. Verify the requester before creating or changing an account.'};
 const account = matches[0];
 if(request.invalidatedAt||!request.requesterId||account.id!==request.requesterId||request.status==='Expired'||request.status==='Reviewed — fresh request required')
  return {eligible:false,state:'Reviewed — fresh request required',accountId:null,message:'This request has expired or its original account changed. Ask the staff member to submit a fresh request.'};
 if (account.status !== 'Active') return {eligible:false,state:'Reviewed — account not active',accountId:account.id,message:'This staff account is '+account.status+'. Review its account state before recording a verified reset.'};
 return {eligible:true,state:'Verified — link not sent (demo)',accountId:account.id,message:'Matched active staff account: '+account.name+'. Record a verified reset only after checking the requester’s identity. No link is sent by this prototype.'};
}

export function recordResetReview(db, request, reviewer, at) {
 reviewer=db.users.find(u=>u.id===reviewer?.id);
 if (reviewer?.status !== 'Active' || !hasGrant(db,reviewer,'accounts')) throw Error('Account reset permission is required.');
 if (!request || !db.resets.includes(request)) throw Error('Reset request not found.');
 if (resetComplete(request)) return resetIdentity(db,request);
 if(request.requesterId===reviewer.id||request.accountId===reviewer.id){
  const reason='A different reviewer must verify this request.';
  (request.reviewHistory??=[]).push({at,actorId:reviewer.id,action:'Self-review refused',previousStatus:request.status,status:request.status});
  (db.adminLog??=[]).unshift({at,actor:reviewer.name,actorId:reviewer.id,text:request.id+' · Self-review refused. '+reason});
  throw Error(reason);
 }
 const identity = resetIdentity(db,request);
 if (request.status !== identity.state || (request.accountId || null) !== identity.accountId) {
  request.reviewHistory = [...(request.reviewHistory || []),{at,actorId:reviewer.id,previousStatus:request.status,status:identity.state,accountId:identity.accountId}];
 }
 request.status = identity.state;
 request.accountId = identity.accountId;
 return identity;
}

export const masterEditable = master => master !== 'Query Statuses';
export function assertMasterEditable(master) {
 if (!masterEditable(master)) throw Error('Ticket lifecycle states are fixed. They cannot be added, renamed or archived.');
}

// Keep labels portable without silently rewriting historical ticket snapshots.
export function renameMaster(db,master,record,name){
 if(record.name===name)return;
 const before=record.name;
 if(master==='Countries'){
  const referenced=['United Kingdom','United States','France'].includes(before)||
   db.users.some(u=>u.scope===before)||db.customers.some(c=>c.country===before)||
   db.tickets.some(t=>t.country===before)||db.returns.some(r=>r.warehouse===before)||
   (db.unmatched||[]).some(p=>p.warehouse===before);
  if(referenced)throw Error('This country is linked to store routing, people or warehouse records. Its name cannot be changed here. Keep the existing country and review a controlled migration with Super Admin.');
 }
 if(master==='Query Channels'){
  for(const t of db.tickets)if(t.channel===before&&!t.channelId)t.channelId=record.id;
  record.aliases=[...new Set([...(record.aliases||[]),before])].filter(x=>x!==name);
 }
 if(master==='Query Filters'){
  for(const p of db.masters.Products)if(p.capacity===before){p.capacity=name;p.capacityId=record.id;}
 }
 record.name=name;
}

export function capacityChoices(db,current=''){
 return [...new Set(['Not applicable',...db.masters['Query Filters'].filter(x=>x.active).map(x=>x.name),...(current?[current]:[])])];
}
