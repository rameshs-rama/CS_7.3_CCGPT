import assert from 'node:assert/strict';
import {boot,run} from './desk-fixture.mjs';
const ticket='V7-RESOLVED';
function open(f){
 f.role('U2');f.nav('reviews');f.act('ticket',ticket);assert.match(f.content(),/Setup question/);
}
function linkOld(f){
 open(f);f.act('v7-shopify',ticket);f.input('#v7-shop-query','#0900');f.click('#v7-shop-search button[type=submit]');f.dlg('v7-shop-order','shopify-demo-uk-0900');
 f.submit({identityConfirmed:true,productConfirmed:true});
 assert.match(f.content(),/Order linked/);
}
function queue(f,type='store'){
 f.act('v7-review',ticket);if(type==='product')f.input('#v7-review-type','product');f.submit({});assert.match(f.content('dialog'),/Queued locally/);
}
function pref(f){
 f.dlg('v7-review-preference',ticket);
 f.submit({preference:'Do not request reviews',reason:'The customer wants us to stop review requests.'});
 assert.match(f.content('dialog'),/Do not request reviews/);f.dlg('close');
}
await run('review-journeys',{
 'BR09 local invitation on hold until full history access returns':f=>{
  linkOld(f);queue(f,'product');f.dlg('close');
  f.role('U1');f.nav('connections');f.act('v7-shop-limited','uk');f.nav('reviews');assert.match(f.content(),/On hold/);
  f.act('v7-review-record','REVIEW-V7-1');assert.match(f.content('dialog'),/Historical purchase/);
  assert(!f.d.querySelector('dialog [data-act="v7-review-outcome"]'));f.dlg('close');
  f.nav('connections');f.act('v7-shop-all','uk');f.role('U2');f.nav('reviews');f.act('v7-review-record','REVIEW-V7-1');
  f.dlg('v7-review-outcome','REVIEW-V7-1|submitted');assert.match(f.content('dialog'),/Submitted to Judge.me/);f.dlg('close');
  const ds=f.data();assert.equal(ds.reviews.length,1);assert.match(ds.reviews[0].status,/Submitted/);return {state:ds.reviews[0].status};
 },
 'BR09 skip unverified product with reason and retain order':f=>{
  linkOld(f);queue(f,'product');f.dlg('close');f.role('U1');f.nav('connections');f.act('v7-shop-limited','uk');f.nav('reviews');
  f.act('v7-review-record','REVIEW-V7-1');f.dlg('v7-review-skip','REVIEW-V7-1');assert.match(f.content(),/1 skipped/);assert.match(f.content(),/Historical purchase/);
  const ds=f.data();assert.equal(ds.reviews[0].status,'Skipped');assert.equal(ds.reviews[0].orderId,'shopify-demo-uk-0900');assert.match(ds.reviews[0].reviewHold,/history/);return {status:ds.reviews[0].status};
 },
 'BR10 unknown, opt-out, late provider acceptance, closure, follow-up and proof':f=>{
  open(f);queue(f);f.dlg('v7-review-outcome','REVIEW-V7-1|unknown');pref(f);f.nav('reviews');f.act('v7-review-record','REVIEW-V7-1');
  f.dlg('v7-review-outcome','REVIEW-V7-1|submitted');assert.match(f.content('dialog'),/Review opt-out · Open/);f.dlg('close');
  f.act('ticket',ticket);if(f.d.querySelector('[data-act=claim]'))f.act('claim');
  f.act('status');f.submit({status:'Closed',note:'Customer accepted the answer',confirmed:true,takeClosure:true});
  const ds=f.data(),task=ds.followups.find(x=>x.sourceType==='review');assert.equal(ds.tickets.find(x=>x.ticket_id===ticket).status,'Closed');assert.equal(task.status,'open');assert(ds.reviews[0].vendorCheckRequired);
  f.role('U2');f.nav('tasks');f.input('#task-search',task.id,'input');f.act('task-open',task.id);f.dlg('task-source',task.id);f.dlg('v7-review-stop','REVIEW-V7-1');
  f.submit({outcome:'Stopped or nothing pending',evidence:'Demo provider queue clear',confirmed:true});
  assert.match(f.content('dialog'),/Review opt-out · Confirmed/);f.dlg('close');
  const closing=f.data(),r=closing.reviews[0];assert(!r.vendorCheckRequired);assert.equal(r.stopCheck.status,'Confirmed');assert.equal(r.stopCheck.taskId,task.id);assert.equal(r.stopCheck.evidence,'Demo provider queue clear');
  assert.equal(closing.followups.find(x=>x.id===task.id).status,'completed');return {ticket:'Closed',followUp:'completed',review:r.status,check:r.stopCheck.status};
 },
 'BR10 unresolved product reminder to Head of CS, verified as already sent':f=>{
  linkOld(f);queue(f,'product');f.dlg('v7-review-outcome','REVIEW-V7-1|submitted');pref(f);f.nav('reviews');f.act('v7-review-record','REVIEW-V7-1');f.dlg('v7-review-stop','REVIEW-V7-1');
  f.submit({outcome:'Escalate to review lead',evidence:'No provider response'});assert.match(f.content('dialog'),/Escalated/);f.dlg('close');
  f.role('U5');f.nav('reviews');f.act('v7-review-record','REVIEW-V7-1');f.dlg('v7-review-stop','REVIEW-V7-1');
  f.submit({outcome:'Already sent, future requests stopped',evidence:'No scheduled reminders',confirmed:true});assert.match(f.content('dialog'),/Already sent/);f.dlg('close');
  const ds=f.data();assert.equal(ds.reviews[0].stopCheck.actorId,'U5');assert.equal(ds.customers.find(c=>c.id==='CUS-104').reviewOptOut,true);
  return {outcome:ds.reviews[0].stopCheck.outcome};
 }
});process.exit();
