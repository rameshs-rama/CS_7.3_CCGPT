import {boot} from '../replay/evidence/desk-fixture.mjs';
import {staffedDue} from '../../app/dist/market-routing.js';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const rows=[], user='User Management', profile='Profile & Security', reset='User Profile Requests', developer='Developer tools', master='Master data', products='Product Management', categories='Category Management';
const record=(id,module,scenario,expected,observed,pass=true,priority='P2')=>rows.push({id,module,scenario,expected,observed,result:pass?'Pass':'Fail',priority:pass?'':priority});
const trial=async (name,fn)=>{const f=await boot();try{
 const admin=p=>{f.role('U1');f.nav(p)};
 const section=m=>{admin('masters');f.input('#master-select',m)};
 const good=()=>assert(!f.d.querySelector('dialog[open]'),f.d.querySelector('#form-error')?.textContent||'Dialog still open');
 const staff=(role,props={})=>{admin('users');f.act('user-add');f.submit({name:'Test New',email:'new.staff@example.com',status:'Active',['role-'+role]:true,...props});good();return f.data().users.at(-1).id};
 const custom=grants=>{admin('users');f.act('role-add');f.submit({name:'Limited',...Object.fromEntries(grants.map(g=>['grant-'+g,true]))});good();return f.data().roles.at(-1).id};
 const publish=id=>{f.dlg('ai-kb-publish',id);f.click('dialog input[type=checkbox]');f.submit({});assert(f.content('dialog').includes('Published version'));f.dlg('close')};
 fn({f,admin,section,good,staff,custom,publish});f.check()
}catch(e){console.error(name,e.stack.slice(0,560));process.exitCode=1}finally{f.w.close()}};
await trial('developer',({f,admin})=>{
 f.role('U-DEVELOPER');f.nav('developer-tools');const body=f.content(),actions=f.all('main [data-act]').length;
 record('A01',developer,'Developer investigates ticket volume.','Only demo aggregates and connection state, no direct service controls.','Diagnostics displayed counts and '+actions+' action controls.',/Live provider callsDisabled/.test(body)&&!body.includes('Maya Rao')&&!actions);
 f.nav('v7-plan');f.act('v7-go');record('A02','Version 7.4 plan','Developer follows the plan shortcut to the inbox.','The shortcut must honour the developer role.',f.content().slice(0,105),f.content().includes('Permission needed'));
 admin('users');f.act('user-edit','U-DEVELOPER');f.submit({'role-cs':true,scope:'France'});f.role('U-DEVELOPER');f.nav('profile');f.act('my-permissions');const p=f.content('dialog');
 record('A03',profile,'A developer is additionally assigned France CS duties.','Show combined grants without service approvals.','Profile lists CS editing, diagnostics and no final decision.',p.includes('Create and update tickets')&&p.includes('developer diagnostics')&&p.includes('Not granted'));
});
await trial('custom',({f,admin,staff,good})=>{
 admin('users');f.act('role-add');f.submit({name:'Limited','grant-work':true});
 const error=f.content('#form-error');assert.match(error,/Read shared customers and tickets/);
 f.submit({'grant-read':true});good();const role=f.data().roles.at(-1),id=staff(role.id);
 f.role(id);f.nav('profile');f.act('my-permissions');const p=f.content('dialog'),links=f.all('[data-nav]').map(x=>x.dataset.nav);
 record('A04',profile,'Assign a work-only role without shared read access, then add the prerequisite.','Block incomplete role and show effective access after correction.',error+' Corrected profile can reach new query: '+links.includes('new'),role.grants.includes('work')&&role.grants.includes('read')&&p.includes('Create and update tickets')&&links.includes('new'));
});
await trial('search',({f,admin})=>{
 admin('users');const before=f.all('main tr').filter(x=>x.textContent.includes('CS Executive')).length;
 f.input('#admin-search','CS Executive');const after=f.all('main tr').filter(x=>x.textContent.includes('CS Executive')).length;
 record('A05',user,'Find staff by the assigned role displayed in Users.','Searching CS Executive should match the displayed assignments.',before+' rows showed CS Executive. The exact label returned '+after+'.',before>0&&before===after);
 f.input('#admin-search','rithika.demo@example.com');
 record('A06',user,'Look up one staff member by full email.','Only the matching user should appear.',f.all('main [data-act=user-edit]').length+' user rows.',f.all('main [data-act=user-edit]').length===1);
});
await trial('delegate',({f,staff,custom})=>{
 const id=staff(custom(['users','read','work']),{scope:'France'});f.role(id);f.nav('users');f.act('user-add');f.submit({name:'Privileged peer',email:'peer@example.com',scope:'France',status:'Active','role-finance':true});
 record('A07',user,'A French delegated administrator assigns Finance to a new peer.','Decline the privileged appointment.',f.content('#form-error'),/Super Admin/.test(f.content('#form-error')));
});
await trial('reset',({f,staff,admin,good})=>{
 const id=staff('cs');f.role(id);f.nav('profile');f.act('my-reset');admin('resets');f.act('reset-account','RESET-1002');f.dlg('reset-record');
 const stored=()=>f.get('[data-arg="RESET-1002"]').closest('tr').textContent;
 const initial=stored();
 for(const status of ['Inactive','Active']){
  admin('users');f.act('user-edit',id);f.submit({status});good();admin('resets');assert.equal(stored(),initial);
  f.act('reset-account','RESET-1002');assert.match(f.content('dialog'),/read-only/);assert(!f.d.querySelector('#modal [data-act=reset-record]'));f.dlg('close');
 }
 f.role(id);f.nav('profile');f.act('my-reset');admin('resets');const ref=f.all('[data-act=reset-account]').at(-1).dataset.arg;
 assert.notEqual(ref,'RESET-1002');f.act('reset-account',ref);f.dlg('reset-record');
 const count=f.data().audit.filter(row=>row.text?.startsWith('RESET-1002: Verified')).length;
 record('A08',reset,'Revisit verified demo reset after deactivation and reactivation. Then submit a new request.','Completed decision stays read-only. A fresh request can be independently verified.','Old verified decisions recorded '+count+'. Fresh verification recorded for '+ref+'.',initial.includes('Verified')&&count===1,'P1');
});
await trial('pending',({f,staff,admin,good})=>{
 const id=staff('cs');f.role(id);f.nav('profile');f.act('my-reset');admin('users');
 for(const status of ['Inactive','Active']){f.act('user-edit',id);f.submit({status});good()}
 admin('resets');f.act('reset-account','RESET-1002');f.dlg('reset-record');
 record('A09',reset,'Leave a password reset pending through an inactive period.','Require fresh verification after the state change.',f.get('[data-arg="RESET-1002"]').closest('tr').textContent,f.content().includes('fresh request required'));
});
await trial('role audit',({f,custom,admin,good})=>{
 const id=custom(['read','work']);admin('users');f.act('tab','Roles & permissions');f.act('role-edit',id);f.submit({'grant-work':false,'grant-export':true});good();
 const records=f.data().audit.filter(a=>a.text?.includes('Limited')),change=records.find(x=>x.before?.id===id);
 record('A10',user,'Swap ticket work for data export on a role with two permissions.','Audit must record actor, role ID and grant differences.',change?.text||'No matching audit',!!change?.at&&change.actorId==='U1'&&change.after.id===id&&change.before.grants.includes('work')&&!change.after.grants.includes('work')&&change.after.grants.includes('export')&&!change.before.grants.includes('export'));
});
await trial('parent',({f,admin,good})=>{
 admin('category-shortcut');f.act('category-toggle','MAIN-7');
 assert(!f.d.querySelector('[data-act="category-add-child"][data-arg="MAIN-7"]'));
 f.act('category-add-child','');f.input('#catalog-query-type','QUE-2');
 assert.equal(f.get('#catalog-parent').value,'');assert(!f.d.querySelector('#catalog-parent option[value="MAIN-7"]'));f.dlg('close');
 f.act('category-toggle','MAIN-7');f.act('category-add-child','MAIN-7');const label=f.get('#catalog-parent').selectedOptions[0].textContent;
 f.submit({name:'Widget'});good();const newCat=f.data().categories.find(x=>x.name==='Widget');
 record('A11',categories,'Archive Product and inspect both child entry points. Restore, then add Widget.','Block inactive parent and show correct restored path.','Archived row has no shortcut. Generic parent unselected. Restored '+label+' created Widget under '+newCat.parentId+'.',newCat.parentId==='MAIN-7'&&label==='Enquiry > Product','P1');
});
await trial('kb',({f,admin,good,publish})=>{
 admin('product-shortcut');f.act('product-add');f.submit({name:'Base limited',sku:'TEST-A3',capacity:'12 litres'});good();const prod=f.all('[data-act=product-delete]').at(-1).dataset.arg;
 f.nav('category-shortcut');f.act('category-add-main');f.submit({name:'Base specific',queryTypeId:'QUE-2'});good();const cat=f.all('[data-act=category-edit]').at(-1).dataset.arg;
 f.nav('knowledge');f.act('ai-kb-edit','');f.submit({title:'Base option only',body:'Synthetic test article for the single demo model only.',productId:prod,categoryId:cat});publish('KB-V7-NEW-1');
 for(const [section,type,key] of [['product-shortcut','product',prod],['category-shortcut','category',cat]]){
  f.nav(section);f.act(type+'-delete',key);assert.match(f.content('dialog'),/Knowledge Base reference/);assert(!f.d.querySelector('dialog [data-act="'+type+'-delete-confirm"]'));f.dlg('close');
 }
 f.nav('knowledge');f.act('ai-kb-edit','KB-V7-NEW-1');assert.equal(f.get('dialog #categoryId').value,cat);assert.equal(f.get('dialog #productId').value,prod);f.submit({title:'Updated title only'});publish('KB-V7-NEW-1');const k=f.data().knowledge.at(-1);
 record('A12',products,'Publish a scoped article. Try deleting both references. Edit the article title and republish.','Deletion blocked, both exact scope IDs retained.','Both deletions blocked. Published category and product IDs: '+JSON.stringify([k.categoryId,k.productId])+'.',k.categoryId===cat&&k.productId===prod,'P1');
 f.role('U2');f.nav('inbox');f.act('v7-sample');f.submit({scenario:'8 L filter dimensions',mailboxId:'uk'});const id=f.content('h1').split(' ')[0];f.act('claim');f.act('questions-open');f.submit();f.act('v7-conversation',id);f.dlg('v7-email-reviewed');if(f.d.querySelector('#modal[open]'))f.dlg('close');f.act('ai-draft',id);f.submit({});const a=f.data().aiDrafts.at(-1);
 console.log('KB evidence',a.sources?.map(s=>s.id),a.requiresHandoff);
 const cited=a.sources.some(s=>s.id==='KB-V7-NEW-1');
 record('A13','Knowledge Base','After A12, ask about 8 L dimensions on an unrelated email ticket and generate a demo draft.','The unrelated article must not qualify as an AI source.','New draft '+a.id+' includes KB-V7-NEW-1: '+cited+'. No message sent.',!cited,'P1');
});
await trial('product',({f,admin,good})=>{
 admin('product-shortcut');f.act('product-add');f.submit({name:'Super capacity',sku:'TEST-A3',capacity:'12 litres'});good();const prod=f.all('[data-act=product-delete]').at(-1).dataset.arg;
 f.role('U2');f.start();f.input('#channel','Call');f.input('#productId',prod);f.qtopic(0);const id=f.save();
 admin('product-shortcut');f.act('product-edit',prod);f.submit({name:'Different name',sku:'TEST-Z3',capacity:'8 litres'});good();const ds=f.data();const t=ds.tickets.find(x=>x.ticket_id===id),q=ds.questions.find(x=>x.ticket_id===id);
 record('A14',products,'Change the name, capacity and SKU of a product after taking a customer call.','Retain recorded product values and separate current labels.',[t.product,t.capacity,t.sku,q.recorded_product_names,q.product_names].join(' / '),t.sku==='TEST-A3'&&t.capacity==='12 litres'&&q.recorded_product_names[0]==='Super capacity'&&q.product_names[0]==='Different name');
});
await trial('country',({f,section,good})=>{
 section('Countries');f.act('master-toggle','COUNTRY-V7-0');f.submit({leadId:'U5',backupId:'U1'});good();
 f.role('U2');f.start();f.input('#channel','Call');f.qtopic(0);const id=f.save();const visible=f.content().includes('Archived market - review');const x=f.data().tickets.find(v=>v.ticket_id===id);
 record('A15',master,'A repeat UK customer calls during a monitored pause.','Retain the ticket and assign the referral to the designated lead.',id+' owner '+x.owner_id+', referral shown '+visible,visible&&x.owner_id==='U5');
});
await trial('filter',({f,section})=>{
 section('Query Filters');f.act('master-toggle','QUE-2');f.role('U2');f.start();const removed=!f.all('#capacity option').some(x=>x.value==='8 litres');f.input('#productId','SKU-1');const fixed=f.get('#capacity').value;f.qtopic(0);const id=f.save();const x=f.data().tickets.find(v=>v.ticket_id===id);
 record('A16',master,'Archive 8 litres while an approved 8-litre product remains active.','Remove free selection while preserving a fixed catalogue capacity.','Absent as a free choice: '+removed+'. Fixed product: '+fixed+'. Saved: '+x.capacity+'.',removed&&fixed==='8 litres'&&x.capacity===fixed);
});
const config='Weekdays 09:00 to 18:00 IST';
const target=staffedDue('2026-12-25T17:55:00+05:30',config);
record('A17',master,'Logic check for 30 staffed minutes from Friday 17:55 IST.','Monday 09:25 IST after the weekend.',target+' in UTC.',target==='2026-12-28T03:55:00.000Z');
const safetyCases=[
 ['A18','Call','My child swallowed fragments from the filter and is vomiting.',false],
 ['A19','Chat','I became sick after using this cartridge.',false],
 ['A20','Call','My child swallowed fragments from the filter and is vomiting.',true],
 ['A21','Call','I became sick after using this cartridge.',true],
 ['A22','Chat','Je vomis depuis ce matin et mon enfant a de la fièvre.',true]
];
for(const [test,channel,text,pause] of safetyCases) await trial(test,({f,section,good})=>{
 if(pause){section('Countries');f.act('master-toggle','COUNTRY-V7-0');f.submit({leadId:'U5',backupId:'U1'});good();}
 f.role('U2');f.start();f.input('#channel',channel);f.qtopic(2);f.input('#description',text,'input');f.click('[data-q-action=answer]');
 const id=f.save();assert(f.content().includes(text));
 if(!pause){f.act('claim');f.act('status');f.submit({status:'Resolved',note:'Size question answered by phone'});assert.match(f.content('#form-error'),/review|manager|escalat/i);f.dlg('close')}
 const ds=f.data(),t=ds.tickets.find(x=>x.ticket_id===id),ref=t.market_referrals[0],tasks=ds.followups.filter(x=>x.ticketId===id);
 assert.equal(t.customer_message,text);
 const result=tasks.some(x=>x.step==='email-escalation'&&x.status==='open'&&x.ownerId)&&(pause?ref.urgent&&t.priority==='High':t.status==='Open');
 const outcome=pause?ref.status+' with '+((Date.parse(ref.dueAt)-Date.parse(ref.receivedAt))/60000)+' min to the deadline.':t.status+' with '+tasks.length+' tasks. Assigned manager review open. Immediate resolution held.';
 record(test,pause?master:'New Query',(pause?'Paused UK':'Active UK')+' / '+channel+' / cartridge compatibility answered immediately. Customer details: '+text,pause?'Route urgent safety issues immediately to the lead and backup.':'Require a manager safety decision before closure even if the product question was answered.',outcome,result,pause?'P1':'P0');
});
assert.equal(rows.length,22);writeFileSync('new/admin.json',JSON.stringify(rows,null,2));console.log(rows.length,rows.filter(r=>r.result==='Fail').map(r=>[r.id,r.observed]));process.exit(process.exitCode||0);
