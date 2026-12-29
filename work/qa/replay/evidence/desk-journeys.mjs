import assert from 'node:assert/strict';
import {run} from './desk-fixture.mjs';
const answered=f=>{f.start();f.qtopic(0);f.click('[data-q-action="answer"]');return (f.input('#answerRef','TEST-REPLY-21','input'),f.save())};
const admin=f=>{f.role('U1');f.nav('users')};
const choose=f=>{f.nav('customers');f.act('customer','CUS-104')};
const roleOpts=['U1','U2','U3','U4','U5','U6','U7','U-DEVELOPER'];
const tests={
 '01 Open every visible module for each built-in identity':f=>{
 const counts=[],unique=new Set();
 for(const user of roleOpts){f.role(user);const list=f.all('[data-nav]').map(o=>o.dataset.nav),limited=[];
 for(const k of list){unique.add(k);f.nav(k);assert(f.content('h1'));if(f.content().includes('Permission needed'))limited.push(k)}
 counts.push({user,menus:list.length,limited});if(user==='U-DEVELOPER')assert(!list.includes('tickets')&&!list.includes('exports'))}
 return {unique:unique.size,counts}},
 '02 Dashboard 5 cards equal recomputation from all tickets and tasks for each reader':f=>{
 const ds=f.data(),tickets=ds.tickets.filter(t=>!['Resolved','Closed'].includes(t.status)),tasks=ds.followups.filter(t=>t.status==='open');
 for(const id of roleOpts.slice(0,-1)){
 f.role(id);f.nav('dashboard');const got=f.all('.work-stats strong').map(e=>+e.textContent);
 const expected=[tickets.length,tasks.filter(t=>t.ownerId===id).length,tasks.filter(t=>Date.parse(t.dueAt)<Date.now()).length,tasks.filter(t=>t.step==='decision').length,tasks.filter(t=>t.step==='rejection').length];
 assert.deepEqual(got,expected);
 f.act('work-tab','Tickets assigned to me');assert(f.content().includes(tickets.filter(t=>t.owner_id===id).length+' matching tickets'))}
 return {tickets:tickets.length,openTasks:tasks.length,users:7}},
 '03 Every open ticket has an active, addressable owner in people directory':f=>{
 const ds=f.data();const missing=ds.tickets.filter(t=>!['Closed','Resolved'].includes(t.status)&&!ds.users.some(u=>u.id===t.owner_id&&u.status==='Active')).map(t=>[t.ticket_id,t.owner,t.owner_id]);assert.deepEqual(missing,[])},
 '04 Case-insensitive email, UK local number, international number, shared family and explicit selection':f=>{
 f.nav('new');for(const key of [' MAYA.DEMO@example.com ','+44 7700 900001','00447700900001']){f.input('#intake-contact',key,'input');assert.match(f.content(),/Maya Rao/)}
 f.input('#intake-contact','07700900001','input');f.input('#intake-phone-code','44');assert.match(f.content(),/Maya Rao/);
 f.input('#intake-contact','household.demo@example.com','input');assert.equal(f.all('[data-act=intake-select]').length,3);assert.equal(f.all('[data-act=intake-proceed]').length,0);
 f.act('intake-select','CUS-521');assert.match(f.content(),/Noah/);f.act('intake-proceed','CUS-521');assert.match(f.content(),/Noah/)},
 '05 Empty email or phone does not make two unrelated contacts duplicate candidates':f=>{
 f.role('U1');f.nav('customers');f.act('customer','CUS-EMAIL-1');f.act('merge');const t=f.content('dialog');assert.ok(!t.includes('CUS-EMAIL-4'),t)},
 '06 New shared email requires explicit different-person confirmation':f=>{
 f.nav('customers');f.act('customer-add');let form={name:'Maya B',email:'maya.demo@example.com',country:'United Kingdom'};f.submit(form);assert.match(f.content('#form-error'),/Existing customer/);f.submit({...form,differentPerson:true});f.nav('new');f.input('#intake-contact','maya.demo@example.com','input');assert.equal(f.all('[data-act=intake-select]').length,2)},
 '07 Protected customer email correction retains old alias while enabling new lookup':f=>{
 choose(f);f.act('correction');f.submit({email:'newmaya@example.com',reason:'Customer confirmed identity change'});f.role('U1');f.act('correction-review');f.submit({result:'Approve',note:'Confirmation reviewed'});
 for(const mail of ['newmaya@example.com','maya.demo@example.com']){f.nav('new');f.input('#intake-contact',mail,'input');assert.match(f.content(),/Maya Rao/);assert.match(f.content(),/newmaya@example.com/)}},
 '08 No duplicate imports or false questions after publishing twice':f=>{
 f.role('U1');for(let i=0;i<2;i++){f.nav('customers');f.act('import');f.dlg('import-publish');if(f.d.querySelector('dialog[open]'))f.dlg('close')}
 const d=f.data();assert.equal(d.importBatches.length,1);const records=d.tickets.filter(t=>t.ticket_id==='LEGACY-901');assert.equal(records.length,1);assert.equal(records[0].question_count,null);return [records[0].customer_id,records[0].status]},
 '09 Reopen seeded history, add question, import safe row without copying mutable source state':f=>{
 f.role('U1');choose(f);f.act('ticket','DEMO-086');f.act('status');f.submit({status:'Open',note:'Customer replied about cartridges'});f.act('claim');f.act('questions-open');f.qtopic(2);f.click('#modal [data-q-action="answer"]');f.submit();
 f.nav('customers');f.act('import');f.dlg('import-publish');let ds=f.data(),legacy=ds.tickets.find(t=>t.ticket_id==='LEGACY-901'),dups=ds.questions.map(q=>q.question_id);
 assert.ok(legacy.question_count===null&&new Set(dups).size===dups.length&&legacy.status==='Resolved',JSON.stringify({legacy:legacy.status,count:legacy.question_count,questionIDs:dups}))},
 '10 Ticket owner and task owner are separate and reassignment is audited':f=>{
 f.start();f.qtopic(0);const id=f.save();f.act('claim',id);f.act('assign',id);f.submit({ownerId:'U3'});const ds=f.data();const t=ds.tickets.find(t=>t.ticket_id===id),q=ds.questions[0];assert.deepEqual([t.owner_id,t.working_now_id,q.owner_id],['U3','U2','U2']);assert(ds.activities.some(e=>e.ticketId===id&&e.type==='Assignment'))},
 '11 Another executive cannot answer without recorded takeover, owner stays unchanged':f=>{
 f.start();f.qtopic(2);const id=f.save();f.act('claim');f.role('U3');assert(!f.d.querySelector('[data-act=task-complete]'));f.act('claim');assert.match(f.content('dialog'),/Take over/);f.dlg('claim-confirm');assert.match(f.content('main'),/Working now: Rithika/);f.role('U2');f.act('handover-accept');f.role('U3');f.act('task-complete');f.submit({actual:true,reference:'TAKEOVER-EMAIL-11',note:'Answer confirmed with customer'});assert.ok(!f.d.querySelector('dialog[open]'));const ds=f.data(),t=ds.tickets.find(t=>t.ticket_id===id);assert.deepEqual([t.owner_id,t.working_now_id,ds.questions[0].answered_by_id],['U2','U3','U3'])},
 '12 Active worker is not shown as working on a confirmed closed ticket':f=>{
 const id=answered(f);f.act('claim');f.finish(id);const t=f.data().tickets.find(t=>t.ticket_id===id);assert.equal(t.status,'Closed');assert.equal(t.working_now_id,'')},
 '13 Cannot create unresolved questions on a closed ticket; deliberate reopen creates follow-up':f=>{
 const id=answered(f);f.finish(id);assert(!f.d.querySelector('[data-act=questions-open]'));f.act('status');f.submit({status:'Open',note:'Customer now needs a new cartridge'});const ds=f.data(),t=ds.tickets.find(t=>t.ticket_id===id);
 assert.equal(t.status,'Open');assert.equal(t.previous_resolutions.length,1);assert.equal(ds.followups.filter(x=>x.ticketId===id&&x.status==='open').length,1)},
 '14 Linked independent order retains both directions, independent tasks and conversation ID':f=>{
 const id=answered(f);f.act('claim',id);f.act('questions-link');f.input('#order','NEW-123','input');f.qtopic(3);const id2=f.save();let ds=f.data();const [child,parent]=ds.tickets.filter(t=>[id,id2].includes(t.ticket_id));assert.deepEqual([child.order_number,child.contact_id,parent.contact_id],['NEW-123',id,id]);assert.deepEqual(parent.related_ticket_ids,[id2]);assert.deepEqual(child.related_ticket_ids,[id]);assert.equal(ds.followups.filter(x=>x.ticketId===id2).length,1)},
 '15 Partial answer, per-question ownership, completion and customer-confirmed closure':f=>{
 f.start();for(let k=0;k<4;k++)f.qtopic(k);f.click('[data-q-action=answerAll]');f.click('[data-q-row="3"] [data-q-action=follow]');let id=(f.input('#answerRef','TEST-REPLY-21','input'),f.save());f.act('claim');f.act('status');f.submit({status:'Resolved',note:'Try closing early'});assert.match(f.content('#form-error'),/outstanding question/);f.dlg('close');f.act('task-complete');f.submit({actual:true,reference:'LAST-REPLY-11',note:'Answered the last question'});f.finish(id);let ds=f.data();assert.equal(ds.questions.length,4);assert.equal(ds.questions.filter(q=>q.immediate).length,3);assert.equal(ds.followups.filter(x=>x.ticketId===id).length,1);assert.equal(ds.tickets.find(t=>t.ticket_id===id).status,'Closed')},
 '16 Task handoff and deadline change reflected on ticket, export and history':f=>{
 f.start();f.qtopic(2);const id=f.save();f.act('task-open');f.dlg('task-edit');f.submit({ownerId:'U3',reason:'Second shift',dueAt:new Date(Date.now()+28*86400000).toISOString().slice(0,16)});const ds=f.data();const [q]=ds.questions;const t=ds.followups.find(x=>x.ticketId===id);assert.equal(q.owner_id,'U3');assert.equal(q.due_at,t.dueAt);assert.notEqual(q.due_at,t.originalDueAt);assert.equal(q.history.at(-1).before.ownerId,'U2')},
 '17 Search by ticket, customer, question incl whitespace-normalised phone, exact task':f=>{
 f.start();f.qtopic(0);f.qtopic(1);let id=f.save();f.nav('tasks');f.input('#task-search',id+'-Q2','input');assert(f.content().includes(id+'-Q2'));assert(!f.content().includes(id+'-Q1'));f.nav('tickets');for(const term of ['maya.demo@example.com',id+'-Q2','447700900001',id]){f.input('#ticket-search',term,'input');assert.ok(f.content().includes(id),term)}},
 '18 Same email cannot be entered as two work accounts':f=>{
 admin(f);f.act('user-add');f.submit({name:'Rithika B',email:'RITHIKA.DEMO@example.com','role-cs':true});assert.match(f.content('#form-error'),/belongs/)},
 '19 A custom role supplies selected grants and removal revokes demo access':f=>{
 admin(f);f.act('role-add');f.submit({name:'Support reader','grant-read':true});f.act('user-add');const role=f.all('input[name^=role-role]',f.get('dialog'))[0].name;f.submit({name:'Quality Reader',email:'reader@example.com',status:'Active',[role]:true});const id=f.roleIds().at(-1);f.role(id);f.nav('new');assert.match(f.content(),/Permission needed/);admin(f);f.act('user-edit',id);f.submit({status:'Inactive'});assert(!f.roleIds().includes(id))},
 '20 Last active Super Admin protected':f=>{admin(f);f.act('user-edit','U1');f.submit({status:'Inactive'});assert.match(f.content('#form-error'),/one active Super Admin/)},
 '21 Developer has diagnostics without operational records or question exports':f=>{f.role('U-DEVELOPER');assert.equal(f.all('[data-nav]').length,4);f.nav('developer-tools');assert(!/maya.demo|DEMO-104|Rithika · Follow-up/.test(f.content()));assert(f.get('#global-search').disabled)},
 '22 Profile reset reaches admin; verified request records no real link':f=>{f.nav('profile');f.act('my-reset');f.role('U1');f.nav('resets');f.act('reset-account','RESET-1001');f.dlg('reset-record');assert.match(f.content(),/Verified .*link not sent/)},
 '23 Parent and child creation, duplicate rejection, archive, restore and unused tree deletion':f=>{
 f.role('U1');f.nav('category-shortcut');f.act('category-add-main');f.submit({name:'QA approval'});f.act('category-add-child','CAT-1001');f.submit({name:'QA service'});f.act('category-add-child','CAT-1001');f.submit({name:'qa  service'});assert.match(f.content('#form-error'),/already exists/);f.dlg('close');f.act('category-toggle','CAT-1001');assert.match(f.content(),/Parent archived/);f.act('category-toggle','CAT-1001');f.act('category-delete','CAT-1001');f.dlg('category-delete-confirm');assert(!f.content().includes('QA service'))},
 '24 Product creation, SKU duplicate, archive and delete unused product':f=>{
 f.role('U1');f.nav('product-shortcut');f.act('product-add');f.submit({name:'QA model',sku:'qa-1'});f.act('product-add');f.submit({name:'QA model two',sku:'QA-1'});assert.match(f.content('#form-error'),/already exists/);f.dlg('close');f.act('product-toggle','PROD-1001');f.act('product-delete','PROD-1001');f.dlg('product-delete-confirm');assert(!f.content().includes('QA model'))},
 '25 Query types, channels, filters, outreach, countries and stores support validated add, edit and archive, statuses fixed':f=>{
 f.role('U1');f.nav('masters');const results=[];for(const option of f.all('#master-select option').slice(2)){const name=option.value;f.input('#master-select',name);if(name==='Query Statuses'){assert.equal(f.all('[data-act=master-add]').length,0);continue}
 f.act('master-add');f.submit({name:'QA '+name});assert(!f.d.querySelector('dialog[open]'),name);const id=f.all('[data-act=master-edit]').at(-1).dataset.arg;f.act('master-edit',id);f.submit({name:'Updated '+name});f.act('master-toggle',id);if(name==='Countries')f.submit({});assert.match(f.content(),/Archived/);results.push(name)}return results},
 '26 Old email alias changes to new email without corrupting history or activity on a second request':f=>{
 choose(f);for(const email of ['approved1@example.com','pending2@example.com']){choose(f);f.act('correction');f.submit({email,reason:'Identity confirmed'})}f.role('U1');f.act('correction-review','CR-1001');f.submit({note:'Approved'});f.act('correction-review','CR-1002');f.submit({note:'Check latest'});assert.match(f.content('#form-error'),/changed/)},
 '27 Contact marked different person cannot accidentally reuse another draft on shared number':f=>{
 f.nav('new');f.input('#intake-contact','household.demo@example.com','input');f.act('intake-select','CUS-520');f.act('intake-proceed','CUS-520');f.qtopic(0);f.input('#order','EMMA-SECRET','input');f.input('#description','Emma only details','input');f.act('intake-change');f.act('intake-choose');f.act('intake-select','CUS-521');f.act('intake-proceed','CUS-521');assert.equal(f.get('#description').value,'');assert.equal(f.get('#order').value,'');assert.equal(f.get('#queryTypeId').value,'');f.qtopic(2);const tid=f.save();const ds=f.data(),row=ds.tickets.find(t=>t.ticket_id===tid);assert.equal(row.customer_id,'CUS-521');assert.equal(row.order_number,'');assert.equal(row.customer_message,'');assert(!JSON.stringify(ds).includes('EMMA-SECRET'))},
 '28 Return to ticket after changing role should keep the correct permission set':f=>{f.start();f.qtopic(0);const id=f.save();f.act('claim');for(const user of ['U6','U7']){f.role(user);assert(!f.d.querySelector('[data-act=questions-open]'));assert(!f.d.querySelector('[data-act=task-complete]'));assert.equal(f.all('[data-act=status]').length,0)}f.role('U2');assert(f.d.querySelector('[data-act=questions-open]'));assert(f.content().includes(id))},
};
await run('desk-journeys',tests);process.exit()
