import {boot} from '../replay/evidence/desk-fixture.mjs';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const tests=[], results=[];
const add=(section,scenario,fn)=>tests.push({section,scenario,fn});
const ua='User Management',pf='Profile & Security',rp='User Profile Requests',ct='Category Management',pd='Product Management',ma='Master data';
const menu=f=>f.all('[data-nav]').map(a=>a.dataset.nav);
const su=(f,where='users')=>{f.role('U1');f.nav(where)};
const master=(f,m)=>{su(f,'masters');f.input('#master-select',m)};
const ok=f=>assert(!f.d.querySelector('dialog[open]'),f.d.querySelector('#form-error')?.textContent||'Dialog still open');
const channel=(f,label)=>{master(f,'Query Channels');f.act('master-edit','QUE-1');f.submit({name:label});ok(f)};
const roleOnly=(f,grants)=>{
 su(f);f.act('role-add');f.submit({name:'QA Specialist',...Object.fromEntries(grants.map(g=>['grant-'+g,true]))});ok(f);
 const role=f.data().roles.at(-1);assert.deepEqual(role.grants.sort(),[...grants].sort());
 const user=newUser(f,role.id);f.role(user);return [role,user];
};
function newUser(f,role='cs',overrides={}){
 su(f);f.act('user-add');f.submit({name:'QA Temp',email:'fresh@example.com',status:'Active',['role-'+role]:true,...overrides});ok(f);
 return f.data().users.at(-1).id;
}
function sample(f){
 f.role('U2');f.nav('inbox');f.act('v7-sample');f.submit({scenario:'Four product questions'});f.act('claim');f.act('questions-open');
}
function compare(ok,actual,expected,impact,source,classification='defect'){
 return {result:ok?'pass':classification,expected,actual,impact:ok?'':impact,source};
}
add(ua,'A01 Invited user cannot operate until activated. Open work blocks deactivation',f=>{
 const id=newUser(f,'cs',{status:'Invited'});assert(!f.roleIds().includes(id));f.nav('users');f.act('user-edit',id);f.submit({status:'Active'});ok(f);
 f.role(id);f.start();f.qtopic(0);const ticket=f.save();su(f);f.act('user-edit',id);f.submit({status:'Inactive'});
 assert.match(f.content('#form-error'),new RegExp(ticket));return {ticket,error:f.content('#form-error')};
});
add(ua,'A02 Mixed-case duplicate email and last active Super Admin',f=>{
 su(f);f.act('user-add');f.submit({name:'Duplicate',email:'RITHIKA.DEMO@example.com',status:'Active','role-cs':true});
 assert.match(f.content('#form-error'),/already/);f.dlg('close');f.act('user-edit','U1');f.submit({status:'Inactive'});assert.match(f.content('#form-error'),/Keep at least one/);
});
add(ua,'A03 UK manager handles UK but cannot enter a USA enquiry',f=>{
 f.role('U4');f.start();f.qtopic(0);const ticket=f.save();assert.match(ticket,/DEMO-/);
 f.start('zara.demo@example.com');f.qtopic(1);f.save();assert.match(f.content('#new-error'),/scope/);return {ticket,error:f.content('#new-error')};
});
add(ua,'A04 A newly scoped UK Head of CS handles a US ticket',f=>{
 su(f);f.act('user-add');f.input('#scope','United Kingdom');f.input('[name=role-head]',true);
 assert(f.get('#scope').disabled);assert.equal(f.get('#scope').value,'All markets');
 f.input('[name=role-head]',false);assert(!f.get('#scope').disabled);assert.equal(f.get('#scope').value,'United Kingdom');
 f.submit({name:'QA Head',email:'head@example.com',status:'Active','role-head':true});ok(f);const user=f.data().users.at(-1);assert.equal(user.scope,'All markets');
 f.role(user.id);f.nav('profile');assert.match(f.content(),/Access scopeAll markets/);
 f.start('zara.demo@example.com');f.qtopic(1);const ticket=f.save(),t=f.data().tickets.find(t=>t.ticket_id===ticket);
 assert.equal(t.country,'United States');return {displayedScope:user.scope,savedTicket:ticket,country:t.country};
});
add(ua,'A05 Delegated user assignment and self-approval authority',f=>{
 const [r,u]=roleOnly(f,['users']);f.nav('users');f.act('user-edit',u);f.submit({'role-super':true});
 assert.match(f.content('#form-error'),/another Super Admin/);f.dlg('close');
 assert(!menu(f).includes('tickets'));f.nav('profile');f.act('my-permissions');assert.match(f.content('dialog'),/Not granted/);f.dlg('close');
 f.nav('users');f.act('user-add');f.submit({name:'Deputy',email:'deputy@example.com',status:'Active','role-head':true});
 assert.match(f.content('#form-error'),/separate Super Admin/);f.dlg('close');
 f.act('user-add');f.submit({name:'QA CS',email:'newcs@example.com',status:'Active','role-cs':true});assert.match(f.content('#form-error'),/beyond your own/);f.dlg('close');
 const ds=f.data();assert(!ds.users.some(x=>x.email==='newcs@example.com'));assert(!ds.users.some(x=>x.email==='deputy@example.com'));assert.deepEqual(ds.users.find(x=>x.id===u).roles,[r.id]);
 const blocked=ds.audit.filter(x=>x.actorId===u&&x.text?.includes('Blocked user'));assert.equal(blocked.length,3);
 su(f);f.act('user-edit',u);f.submit({'role-super':true});ok(f);f.role(u);f.nav('requests');f.act('approval','AR-208');assert(f.d.querySelector('dialog[open] [data-act=approval-next]'));
 return {account:u,blocked,approvedBy:'U1',eligibleAfterSeparateAppointment:true};
});
add(ua,'A06 Role editor changes their own grant set',f=>{
 const [r,u]=roleOnly(f,['roles']);assert(!menu(f).includes('tickets'));f.nav('users');f.act('role-edit',r.id);f.submit({'grant-read':true,'grant-export':true});
 assert.match(f.content('#form-error'),/another Super Admin/);f.dlg('close');assert(!menu(f).includes('exports'));
 f.act('role-add');f.submit({name:'Basic team reader','grant-read':true});assert.match(f.content('#form-error'),/beyond your own/);f.dlg('close');
 const ds=f.data(),after=ds.roles.find(x=>x.id===r.id);assert.deepEqual(after.grants,['roles']);assert(!ds.roles.some(x=>x.name==='Basic team reader'));
 const blocked=ds.audit.find(x=>x.actorId===u&&x.text?.includes('Blocked role'));assert(blocked);
 return {before:r.grants,after:after.grants,blocked};
});
add(ua,'A07 Renaming a namesake of the warehouse owner',f=>{
 const id=newUser(f,'cs',{name:'Demo logistics'});f.nav('users');f.act('user-edit',id);f.submit({name:'QA Novice'});ok(f);f.nav('requests');
 assert(!f.content().includes('QA Novice'));assert.match(f.content(),/Demo logistics/);
 const ds=f.data(),warehouse=[...ds.serviceRequests,...ds.returns].filter(row=>['AR-104','AR-611','RET-104','RET-611'].includes(row.id));assert.equal(warehouse.length,4);
 for(const row of warehouse){assert.equal(row.owner,'Demo logistics');assert.equal(row.ownerId,'U6')}
 const task=ds.followups.find(t=>t.ticketId==='DEMO-104'&&t.status==='open');assert.equal(task.ownerId,'U6');
 f.nav('users');f.act('user-edit','U6');f.submit({name:'Warehouse owner'});ok(f);const final=f.data();
 for(const original of warehouse){const row=[...final.serviceRequests,...final.returns].find(x=>x.id===original.id);assert.equal(row.ownerId,'U6');assert.equal(row.owner,'Warehouse owner')}
 return {editedCS:id,warehouse:warehouse.map(x=>[x.id,x.ownerId,x.owner]),taskOwnerId:task.ownerId,correctRename:'Warehouse owner'};
});
add(ua,'A08 Master-only staff see the promised menu without customer access',f=>{
 roleOnly(f,['masters']);const nav=menu(f);assert(nav.includes('masters')&&nav.includes('category-shortcut')&&nav.includes('product-shortcut'));assert(!nav.some(x=>['customers','requests','tickets','inbox','exports','new'].includes(x)));assert(f.get('#global-search').disabled);
 f.nav('profile');f.act('my-permissions');const stated=f.content('dialog');assert.match(stated,/Edit master data/);f.dlg('close');
 f.nav('masters');assert.equal(f.all('#master-select option').length,9);f.input('#master-select','Query Channels');f.act('master-add');f.submit({name:'Specialist team'});ok(f);assert.match(f.content(),/Specialist team/);
 f.nav('category-shortcut');f.act('category-add-main');f.submit({name:'Technical parts',queryTypeId:'QUE-2'});ok(f);assert.match(f.content(),/Technical parts/);
 f.nav('product-shortcut');f.act('product-add');f.submit({name:'QA Basic',sku:'TANK-888'});ok(f);assert.match(f.content(),/QA Basic/);
 return {nav,stated};
});
add(pf,'A09 Developer profile, no service authority, one reset queue entry',f=>{
 f.role('U-DEVELOPER');f.nav('profile');assert.match(f.content(),/Test environment/);f.act('my-permissions');assert.match(f.content('dialog'),/Not granted/);f.dlg('close');f.act('my-reset');su(f,'resets');assert.match(f.content(),/developer.demo@example.comPending verification/);
});
add(rp,'A10 Reassigning staff email invalidates original pending request',f=>{
 f.nav('profile');f.act('my-reset');su(f);f.act('user-edit','U2');f.submit({email:'agent.changed@example.com'});ok(f);newUser(f,'cs',{email:'rithika.demo@example.com'});
 su(f,'resets');f.act('reset-account','RESET-1001');f.dlg('reset-record');assert.match(f.content(),/fresh request required/);
});
add(rp,'A11 Account reviewer verifies their own request',f=>{
 const [r,u]=roleOnly(f,['accounts']);f.nav('profile');f.act('my-reset');f.nav('resets');const ref=f.all('[data-act=reset-account]').at(-1).dataset.arg;f.act('reset-account',ref);
 assert.match(f.content('dialog'),/different reviewer/);assert(!f.d.querySelector('dialog[open] [data-act=reset-record]'));f.dlg('close');assert.match(f.content(),/Pending verification/);
 f.nav('profile');f.act('my-reset');su(f,'resets');const latest=f.all('[data-act=reset-account]').at(-1).dataset.arg;assert.notEqual(ref,latest);
 f.act('reset-account',ref);f.dlg('reset-record');assert.match(f.content(),/fresh request required/);assert(!f.content().includes('Verified'));
 f.act('reset-account',latest);f.dlg('reset-record');assert.match(f.content(),/Verified/);const ds=f.data();
 const refused=ds.audit.find(x=>x.actorId===u&&x.text?.includes('Self-review refused'));assert(refused);
 return {ref,refused,latest,verifiedBy:'U1'};
});
add('Developer tools','A12 Default developer diagnostics and limits',f=>{
 f.role('U-DEVELOPER');assert.deepEqual(menu(f),['knowledge','developer-tools','v7-plan','profile']);f.nav('developer-tools');assert.match(f.content(),/Live provider callsDisabled/);assert(!f.content().includes('maya.demo@example.com'));assert(f.get('#global-search').disabled);
});
add('Version 7.4 plan','A13 Plan visible, developer email shortcut still denied',f=>{
 f.role('U-DEVELOPER');f.nav('v7-plan');assert.match(f.content(),/approved controls/i);f.act('v7-go');assert.match(f.content(),/Permission needed/);
});
add(ct,'A14 Parent and child creation, duplicate sibling rejection, unused subtree deletion',f=>{
 su(f,'category-shortcut');f.act('category-add-main');f.submit({name:'Custom tanks',queryTypeId:'QUE-2'});ok(f);
 const id=f.all('[data-act=category-edit]').at(-1).dataset.arg;f.act('category-add-child',id);f.submit({name:'Spare stand'});ok(f);
 f.act('category-add-child',id);f.submit({name:'spare   stand'});assert.match(f.content('#form-error'),/already exists/);f.dlg('close');
 f.act('category-delete',id);f.dlg('category-delete-confirm',id);assert(!f.content().includes('Custom tanks')&&!f.content().includes('Spare stand'));
});
add(ct,'A15 Move a used child, retain historical path, accept a new four-part email under the moved child',f=>{
 f.start();f.qtopic(0);const first=f.save();su(f,'category-shortcut');f.act('category-edit','QCAT-1');f.submit({parentId:'MAIN-8'});ok(f);
 sample(f);assert.equal(f.all('#modal [data-q-row]').length,4);f.submit({});ok(f);const ds=f.data(),q=ds.questions.filter(q=>q.category_id==='QCAT-1');
 assert.equal(q.length,2);assert(q.every(x=>x.current_category_path==='Enquiry > Order > Available sizes'));assert.equal(q.find(x=>x.ticket_id===first).recorded_category_path,'Enquiry > Product > Available sizes');assert.equal(q.find(x=>x.ticket_id!==first).recorded_category_path,'Enquiry > Order > Available sizes');
 return q.map(x=>[x.ticket_id,x.recorded_category_path,x.current_category_path]);
});
add(ct,'A16 Archive a used parent, hide shortcuts, restore, prevent deletion of referenced categories',f=>{
 su(f,'category-shortcut');f.act('category-delete','MAIN-1');assert(!f.d.querySelector('#modal [data-act=category-delete-confirm]'));f.dlg('close');
 f.act('category-toggle','MAIN-7');f.role('U2');f.start();assert.equal(f.all('[data-topic-index]').length,0);su(f,'category-shortcut');f.act('category-toggle','MAIN-7');f.role('U2');f.start();assert.equal(f.all('[data-topic-index]').length,4);
});
add(pd,'A17 Duplicate SKU, create product, select capacity, archive and restore',f=>{
 su(f,'product-shortcut');f.act('product-add');f.submit({name:'Test gravity',sku:'sku-1'});assert.match(f.content('#form-error'),/already/);f.submit({name:'Test gravity',sku:'qa-987',capacity:'12 litres'});ok(f);
 const id=f.all('[data-act=product-delete]').at(-1).dataset.arg;f.role('U2');f.start();f.input('#productId',id);assert.equal(f.get('#capacity').value,'12 litres');assert(f.get('#capacity').disabled);
 su(f,'product-shortcut');f.act('product-toggle',id);f.role('U2');f.start();assert(!f.all('#productId option').some(o=>o.value===id));su(f,'product-shortcut');f.act('product-toggle',id);f.role('U2');f.start();assert(f.all('#productId option').some(o=>o.value===id));
});
add(pd,'A18 Delete unused product and preserve linked product',f=>{
 su(f,'product-shortcut');f.act('product-add');f.submit({name:'Air cleaner',sku:'QA-987'});ok(f);const id=f.all('[data-act=product-delete]').at(-1).dataset.arg;
 f.act('product-delete',id);f.dlg('product-delete-confirm',id);assert(!f.content().includes('Air cleaner'));f.act('product-delete','SKU-1');assert(!f.d.querySelector('#modal [data-act=product-delete-confirm]'));assert(f.d.querySelector('#modal [data-act=product-archive]'));
});
add(ma,'A19 Countries require separate cover and block deactivation during market pause',f=>{
 const id=newUser(f,'head');master(f,'Countries');f.act('master-toggle','COUNTRY-V7-0');f.submit({leadId:'U5',backupId:'U5'});assert.match(f.content('#form-error'),/different/);f.submit({leadId:'U5',backupId:id});ok(f);f.nav('users');f.act('user-edit',id);f.submit({status:'Inactive'});assert.match(f.content('#form-error'),/backup/);
});
add(ma,'A20 Query Statuses are fixed and read-only',f=>{
 master(f,'Query Statuses');assert.equal(f.all('#main [data-act]').length,0);assert.match(f.content(),/Closed/);
});
add(ma,'A21 Query Filters rename propagates to approved product',f=>{
 master(f,'Query Filters');f.act('master-edit','QUE-2');f.submit({name:'8-Litre tank'});ok(f);f.role('U2');f.start();f.input('#productId','SKU-1');assert.equal(f.get('#capacity').value,'8-Litre tank');
});
add(ma,'A22 Query Channels rename followed by fresh Gmail enquiry and four questions',f=>{
 channel(f,'Support Mail');sample(f);f.submit({});ok(f);const ds=f.data(),t=ds.tickets.find(t=>t.ticket_id==='EMAIL-9'),q=ds.questions.filter(q=>q.ticket_id===t.ticket_id);assert.equal(q.length,4);
 return compare(q.every(x=>t.channel_id===x.channel_id&&x.channel_id==='QUE-1'),{ticket:t.ticket_id,ticketChannel:t.channel,ticketChannelId:t.channel_id,questions:q.map(x=>[x.channel,x.channel_id])},'The ticket and its four questions must retain the same channel ID after renaming.','The ticket cannot be joined to its questions by the channel ID. The manual path and the mail path diverge.','dist/email-v7.js incoming ticket and dist/cs-records.js ticketExportRows vs dist/question-analytics.js');
});
add(ma,'A23 Query Types archive controls all shortcuts and preserves available alternatives',f=>{
 master(f,'Query Types');f.act('master-toggle','QUE-2');f.role('U2');f.start();assert(!f.all('#queryTypeId option').find(o=>o.value==='QUE-2'));assert.equal(f.all('[data-topic-index]').length,0);assert(f.all('#queryTypeId option').find(o=>o.value==='QUE-1'));
});
for(const [i,m] of ['Query Types','Query Channels','Query Filters','Customer Outreach','Purchase Stores','Countries'].entries()){
 add(ma,'A'+(24+i)+' '+m+' create, duplicate prevention, edit and archive',f=>{
  master(f,m);const label='QA fixture '+(24+i);f.act('master-add');f.submit({name:label});ok(f);let id=f.all('[data-act=master-edit]').at(-1).dataset.arg;
  f.act('master-add');f.submit({name:' '+label.toLowerCase()+' '});assert.match(f.content('#form-error'),/already/);f.dlg('close');
  f.act('master-edit',id);f.submit({name:label+' revised'});ok(f);f.act('master-toggle',id);if(m==='Countries'){f.submit({leadId:'U5',backupId:'U1'});ok(f)}
  const row=f.data().masterData.find(x=>x.name===m).rows.find(r=>r.id===id);assert.equal(row.active,false);assert.equal(row.name,label+' revised');return {master:m,id,archived:true};
 });
}
add(ma,'A30 CS cannot edit the nine master sections',f=>{
 f.role('U2');f.nav('masters');const masters=f.all('#master-select option').map(o=>o.value);assert.equal(masters.length,9);
 for(const section of masters){f.input('#master-select',section);assert.equal(f.all('#main [data-act]').length,0,section)}
 return masters;
});
add(ma,'A31 Before any rename, a Gmail enquiry should carry its channel ID',f=>{
 sample(f);f.submit({});ok(f);const ds=f.data(),t=ds.tickets.find(t=>t.ticket_id==='EMAIL-9'),q=ds.questions.filter(q=>q.ticket_id===t.ticket_id);assert.equal(q.length,4);
 return compare(t.channel_id==='QUE-1',{ticket:t.ticket_id,ticketChannel:t.channel,ticketChannelId:t.channel_id,questions:q.map(x=>[x.channel,x.channel_id])},'Channel ID should be QUE-1 even before any change of label.','Same defect as A22. Ordinary email intake also omits the channel ID.','dist/email-v7.js incoming ticket, dist/cs-records.js ticketExportRows');
});
add(ma,'A32 Reuse the old channel name, then export each ticket cohort separately',f=>{
 channel(f,'Support Mail');f.act('master-add');f.submit({name:'Email'});ok(f);const ds=f.data();
 const ids=ds.masterData.find(m=>m.name==='Query Channels').rows.filter(c=>['Support Mail','Email'].includes(c.name)).map(c=>[c.id,c.name]);
 f.nav('insights');const cohorts={};
 for(const name of ['Support Mail','Email']){
  f.input('#category-insight-channel',name);f.act('insight-export');
  if(name==='Email'){
   assert.equal(f.content('.stat strong'),'0');assert(!f.d.querySelector('dialog[open]'));assert.match(f.content('#toast'),/no matching rows/i);cohorts[name]=[];continue;
  }
  assert.equal(f.content('.stat strong'),'15');
  const csv=decodeURIComponent(f.get('dialog[open] a[download]').href.split(',').slice(1).join(','));
  cohorts[name]=csv.split(/\r?\n/).slice(1).filter(Boolean).map(row=>row.split(',')[0].replaceAll('"',''));f.dlg('close');
 }
 assert.equal(cohorts['Support Mail'].length,15);assert.equal(cohorts.Email.length,0);
 const overlap=cohorts.Email.filter(id=>cohorts['Support Mail'].includes(id));
 return compare(!overlap.length,{ids,counts:[cohorts['Support Mail'].length,cohorts.Email.length],overlap},'Separate channels must not return the same single-channel ticket rows. Block alias reuse or filter by immutable ID.','Both distinct channel filters exported identical tickets despite the new channel having no activity.','dist/admin.js renameMaster and dist/category-analytics.js lines 38-39 resolve the alias before the distinct current name');
});
for(const {section,scenario,fn} of tests){
 let f;
 try{f=await boot();const details=await fn(f);f.check();results.push({section,scenario,result:details?.result||'pass',details});}
 catch(err){results.push({section,scenario,result:'investigate',error:err.message,where:err.stack.split('\n').slice(0,3).join('\n')});}
 finally{f?.w.close()}
}
writeFileSync(new URL('../evidence/admin-independent.json',import.meta.url),JSON.stringify(results,null,2));
console.log(results.reduce((acc,r)=>({...acc,[r.result]:(acc[r.result]||0)+1}),{}));
for(const r of results.filter(x=>x.result!=='pass'))console.log(r.result,r.scenario,r.error||JSON.stringify(r.details.actual));
process.exit(results.some(r=>r.result!=='pass')?1:0);

