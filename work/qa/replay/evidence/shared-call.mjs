import assert from 'node:assert/strict';
import {run} from './desk-fixture.mjs';
function startCall(f){
 f.role('U2');f.nav('calls');f.act('ct-incoming');f.submit({});f.dlg('ct-new');
}
function save(f,channel='Call'){
 f.act('intake-proceed');assert.equal(f.get('#channel').value,channel);
 f.qtopic(0);f.click('[data-q-action=answer]');const id=f.save();assert.match(id,/^DEMO-/);
 assert.match(f.content(),/Review call/);return id;
}
function blocked(f){
 f.act('status');f.submit({status:'Resolved',note:'Customer confirmed all answers'});
 assert.match(f.content('#form-error'),/Review and link the incoming call|active|disposition/);f.dlg('close');
}
function linkAndFinish(f,id){
 f.act('ct-detail');f.dlg('ct-link');assert.deepEqual(f.all('#ticketId option').map(o=>o.value).filter(Boolean),[id]);
 f.submit({identityConfirmed:true,ticketId:id});
 f.click('dialog[open] [data-act="ct-event"][data-arg*="Customer answered"]');
 f.click('dialog[open] [data-act="ct-event"][data-arg*="Completed"]');
 f.dlg('ct-disposition');f.submit({disposition:'Question answered'});f.dlg('close');
 f.finish(id);const ds=f.data();const t=ds.tickets.find(t=>t.ticket_id===id);assert.equal(t.status,'Closed');
 const call=ds.calls.find(c=>c.ticketId===id);assert.equal(call.customerId,'CUS-309');assert.equal(call.disposition,'Question answered');
 const question=ds.questions.find(q=>q.ticket_id===id);assert.equal(question.source_call_id,call.id);
 return {id,order:t.order_number,status:t.status,channel:t.channel,call:call.id,question:question.question_id};
}
await run('shared-call',{
 'SD13 Shopify lookup preserves renamed call, requires verification and permits closure after a real disposition':f=>{
  f.role('U1');f.nav('masters');f.input('#master-select','Query Channels');f.act('master-edit','QUE-3');f.submit({name:'Telephone'});
  startCall(f);f.act('v7-shopify');f.input('#v7-shop-query','zara.demo@example.com','input');f.submit({},'#v7-shop-search');f.dlg('v7-shop-order');f.submit({identityConfirmed:true,productConfirmed:true});
  const id=save(f,'Telephone');blocked(f);f.act('claim');const result=linkAndFinish(f,id);assert(result.order);return result;
 },
 'SD13 Opening another query for the same caller returns to the first pending ticket':f=>{
  startCall(f);const id=save(f);f.act('claim');f.act('ct-detail');assert.match(f.content('dialog[open]'),/Review pending ticket/);
  f.dlg('ct-new');assert(f.content('h1').startsWith(id));blocked(f);return linkAndFinish(f,id);
 },
 'SD13 Explicit separation preserves the live call for a different case':f=>{
  startCall(f);const first=save(f);f.act('claim');f.act('call-unrelated');f.submit({reason:'The call is for another issue'});f.finish(first);
  f.nav('calls');f.act('ct-detail');f.dlg('ct-new');const id=save(f);assert.notEqual(id,first);f.act('claim');return linkAndFinish(f,id);
 },
 'SD01 New identity clears draft details and SD13 wrong call market cannot be saved':f=>{
  startCall(f);f.act('intake-proceed');f.qtopic(0);f.qtopic(2);f.input('#description','Zara only','input');f.input('#order','ZARA-ITEM','input');f.act('intake-change');
  f.input('#intake-contact','household.demo@example.com','input');f.act('intake-select','CUS-520');f.act('intake-proceed');assert.equal(f.get('#description').value,'');assert.equal(f.get('#order').value,'');
  assert.equal(f.get('#queryTypeId').value,'');assert.equal(f.all('[data-q-row]').length,1);assert.equal(f.get('#channel').value,'Call');
  f.qtopic(0);f.click('[data-q-action=answer]');f.save();assert.match(f.content('#new-error'),/markets differ/);
 },
 'SD18 Team filters reset on user switch without navigating away':f=>{
  f.act('open-team');f.input('#ticket-status','Resolved');const count=()=>Number(f.content('.table-footer').match(/\d+/)[0]);assert.equal(count(),19);f.role('U3');assert.equal(count(),67);
 }
});
process.exit();
