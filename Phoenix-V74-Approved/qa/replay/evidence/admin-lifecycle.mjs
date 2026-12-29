import assert from 'node:assert/strict';
import fs from 'node:fs';
import {run} from './desk-fixture.mjs';
function superAdmin(f,nav='users'){f.role('U1');f.nav(nav)}
function rename(f,master,id,name){superAdmin(f,'masters');f.input('#master-select',master);f.act('master-edit',id);f.submit({name});assert.equal(f.d.querySelector('dialog[open]'),null)}
function four(f){f.role('U2');f.nav('inbox');f.act('v7-sample');f.submit({scenario:'Four product questions'});f.act('claim');f.act('questions-open')}
function callTicket(f){
 f.role('U2');f.nav('calls');f.act('ct-incoming');f.submit({});f.dlg('ct-new');f.act('intake-proceed');
 const channel=f.get('#channel').value;f.qtopic(0);f.click('[data-q-action=answer]');const id=f.save();
 const pending=f.content().includes('Review call');
 f.act('status');f.submit({status:'Resolved',note:'Customer confirmed'});
 const stopped=!!f.d.querySelector('dialog[open]');if(stopped)f.dlg('close');else{f.act('status');f.submit({status:'Closed',note:'Customer confirmed',confirmed:true})}
 const ds=f.data(),ticket=ds.tickets.find(t=>t.ticket_id===id),question=ds.questions.find(q=>q.ticket_id===id);
 return {channel,pending,stopped,ticket_status:ticket.status,call_status:ds.calls[0].status,question_channel:question.channel}
}
function namesakes(f){superAdmin(f);f.act('user-edit','U2');f.submit({name:'Brinda'});f.role('U3');f.start();f.qtopic(0)}
const cases={
 'ADM01 working CS executive cannot be deactivated without handover':f=>{superAdmin(f);f.act('user-edit','U2');f.submit({status:'Inactive'});assert.match(f.content('#form-error'),/Hand over/)},
 'ADM02 cannot change market while UK manager has open approvals':f=>{superAdmin(f);f.act('user-edit','U4');f.submit({scope:'France'});assert.match(f.content('#form-error'),/Hand over/)},
 'ADM03 cannot change CS work grant while CS have active casework':f=>{superAdmin(f);f.act('tab','Roles & permissions');f.act('role-edit','cs');f.submit({'grant-work':false});assert.match(f.content('#form-error'),/Hand over/)},
 'ADM04 normal duplicate display names distinguishable in assignment':f=>{namesakes(f);f.save();f.act('assign');const opts=f.all('#ticket-owner option').filter(o=>o.textContent.includes('Brinda'));assert.equal(opts.length,2);assert.notEqual(opts[0].textContent,opts[1].textContent)},
 'ADM05 same names distinguishable in new question owner list':f=>{namesakes(f);const opts=f.all('[data-q-field=ownerId] option').filter(o=>o.textContent.includes('Brinda'));assert.equal(opts.length,2);assert.notEqual(opts[0].textContent,opts[1].textContent)},
 'ADM06 profile reset follows the same staff ID after address reassignment':f=>{f.nav('profile');f.act('my-reset');superAdmin(f);f.act('user-edit','U2');f.submit({email:'rithika2.demo@example.com'});f.act('user-add');f.submit({name:'Trainee',email:'rithika.demo@example.com',status:'Active','role-cs':true});f.nav('resets');f.act('reset-account','RESET-1001');const review=f.content('dialog');f.dlg('reset-record');assert(!review.includes('Trainee')&&!f.content().includes('Verified')&&f.content().includes('fresh request required'),review)},
 'ADM07 unknown request stays unverified':f=>{superAdmin(f,'resets');f.act('reset-account','RESET-102');f.dlg('reset-record');assert.match(f.content(),/Reviewed .*no account/)},
 'ADM08 existing warehouse country cannot be renamed':f=>{superAdmin(f,'masters');f.input('#master-select','Countries');f.act('master-edit','COUNTRY-V7-0');f.submit({name:'New country'});assert.match(f.content('#form-error'),/store routing/)},
 'ADM09 stock call path holds unresolved disposition and preserves channel':f=>{const x=callTicket(f);assert(x.pending&&x.stopped&&x.channel==='Call',JSON.stringify(x));return x},
 'ADM10 rename Call to Phone call retains call linkage and blocks closure':f=>{rename(f,'Query Channels','QUE-3','Phone call');const x=callTicket(f);assert(x.pending&&x.stopped&&x.channel==='Phone call',JSON.stringify(x))},
 'ADM11 renamed Enquiry keeps the original four quick choices by stable ID':f=>{rename(f,'Query Types','QUE-2','Product enquiry');f.role('U2');f.start();assert.equal(f.all('[data-topic-index]').length,4)},
 'ADM12 renamed Enquiry keeps editable four-question suggestions':f=>{rename(f,'Query Types','QUE-2','Product enquiry');four(f);assert.equal(f.all('#modal [data-q-row]').length,4)},
 'ADM13 baseline email suggestions':f=>{four(f);assert.equal(f.all('#modal [data-q-row]').length,4)},
 'ADM14 approved master rename for capacity propagates to products avoiding new free text':f=>{rename(f,'Query Filters','QUE-2','8 L');f.role('U2');f.start();f.input('#productId','SKU-1');assert.equal(f.get('#capacity').value,'8 L');assert(f.get('#capacity').disabled)},
 'ADM15 Expired reset requires a fresh request':f=>{superAdmin(f,'resets');f.act('reset-account','RESET-101');const start=f.content('dialog');f.dlg('reset-record');assert.match(f.content(),/fresh request required/);return {start,after:f.content().slice(95,225)}},
 'ADM16 archive UK with a monitored lead and backup, route contacts and restore once':f=>{
 superAdmin(f,'masters');f.input('#master-select','Countries');f.act('master-toggle','COUNTRY-V7-0');
 f.submit({leadId:'U5',backupId:'U5'});assert.match(f.content('#form-error'),/different/);
 f.submit({leadId:'U5',backupId:'U1'});assert.match(f.content(),/Archived/);
 f.role('U2');f.start();f.qtopic(0);f.input('#channel','Chat');const manual=f.save();
 assert.match(f.content(),/Archived market - review/);
 f.nav('inbox');f.act('v7-sample');f.submit({scenario:'Four product questions'});assert.match(f.content(),/Awaiting acknowledgement/);
 f.act('v7-sample');f.submit({scenario:'Reply to existing thread'});
 const before=f.data(),routed=before.tickets.filter(t=>t.market_referrals.length);
 assert.equal(routed.length,3);assert.equal(routed.find(t=>t.ticket_id===manual).owner_id,'U5');
 assert(routed.find(t=>t.ticket_id==='DEMO-104'));
 assert.equal(before.communications.filter(m=>m.market_route).length,2);
 f.role('U5');f.nav('inbox');f.act('v7-referrals');f.act('v7-ref-ack',manual);
 superAdmin(f,'masters');f.input('#master-select','Countries');f.act('master-toggle','COUNTRY-V7-0');
 f.nav('inbox');f.act('v7-sample');f.submit({scenario:'Duplicate notification'});
 const after=f.data();assert.equal(after.tickets.length,before.tickets.length);assert.equal(after.communications.length,before.communications.length);
 assert.equal(after.tickets.filter(t=>t.market_referrals.some(i=>i.restoredAt)).length,2);
 assert.equal(after.tickets.find(t=>t.ticket_id===manual).market_referrals[0].acknowledgedBy,'U5');
 return {manual,contacts:routed.length,preserved:after.tickets.length,duplicate:false};
 }
};
await run('admin-lifecycle',cases);
let rows=JSON.parse(fs.readFileSync('admin-lifecycle-results.json','utf8'));

fs.writeFileSync('admin-lifecycle-results.json',JSON.stringify(rows,null,2));
console.log('Tests',rows.filter(r=>r.status==='pass').length,'PASS',rows.filter(r=>r.status==='check').length,'CHECK',rows.filter(r=>r.status==='observe').length,'OBSERVATIONS');
process.exit()
