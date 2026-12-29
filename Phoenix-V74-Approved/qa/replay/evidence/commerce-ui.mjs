import {boot} from './service-dom.mjs';
import assert from 'node:assert/strict';
const close=h=>{if(h.$('dialog[open]'))h.act('close','','dialog ')};
function data(h){
 close(h); h.role('U1');h.nav('exports');h.act('export-demo-package');
 const d=JSON.parse(decodeURIComponent(h.el('dialog[open] a[download]').getAttribute('href').split(',').slice(1).join(','))).datasets;
 close(h);return d;
}
function make(h,order='#1001',sku='SKU-1'){
 h.role('U2');h.nav('new');h.input('#intake-contact','maya.demo@example.com');h.act('intake-proceed');h.input('#order',order);
 h.click('[data-topic-index="0"]');h.click('[data-q-action="productToggle"]');h.input('[data-q-field="product"][value="'+sku+'"]',true);
 h.click('[data-q-action="answer"]');h.input('#answerRef','MAIL-TEST-CASE');h.click('[name="mode"][value="open"]');let id=h.text('h1').split(' ')[0];assert.match(id,/^DEMO-/);h.act('claim',id);return id;
}
const shop=(h,id,idx)=>{
 h.act('v7-shopify',id);h.submit({},'#v7-shop-search');h.act('v7-shop-order','shopify-demo-uk-1001');
 return h.submit({lineId:'line-uk-1001-'+idx,identityConfirmed:true,productConfirmed:true},'#edit-form',true);
};
const finance=(h,user)=>{close(h);h.role(user);h.nav('logistics');h.act('tab','Refunds')};
const open=(h,id,user='U4')=>{finance(h,user);h.act('refund',id)};
const allocation=(h,id,requestId='',goods=5)=>{
 finance(h,'U2');h.act('refund-new');h.submit({ticketId:id});
 h.submit({requestId,goods,shipping:0,reason:'Request A',evidence:'Invoice A',approverId:'U4',checkedOrder:true});
 return h.text('#modal-title').split(' ').at(-1);
};
const decide=(h,id,decision='Approve',user='U4')=>{open(h,id,'U7');if(h.$('[data-act=refund-source]')){h.act('refund-source');h.submit({goods:100,shipping:10,proof:'Invoice checked by Finance'})}open(h,id,user);h.act('refund-decide');h.submit({note:decision+' after review',decision,...(h.$('[name=checkedBalance]')?{checkedBalance:true}:{})})};
const payment=(h,id,amount=5)=>{open(h,id,'U7');h.act('refund-attempt-new');h.submit({result:'Succeeded',amount,reference:'PAY-'+id,proof:'Confirmed bank receipt',ownerId:'U7'})};
const tests={
 'SD11':async h=>{
  const id=make(h);
  const wrong=shop(h,id,2);assert.match(wrong,/does not match the affected product/);
  assert.equal(h.submit({lineId:'line-uk-1001-1',identityConfirmed:true,productConfirmed:true},'#edit-form',true),'');
  assert.match(h.text('main'),/Order linked/);h.act('service');assert.equal(h.el('#items-product-0').value,'SKU-1');
  return 'Rejected tap against an 8L unit, then verified the correct Shopify item and opened the matching service selection.'
 },
 'SD19':async h=>{
  const id=make(h),a=allocation(h,id);decide(h,a);open(h,a,'U2');h.act('refund-revise',a);
  h.submit({goods:8,shipping:0,reason:'Revised B',evidence:'Invoice B',approverId:'U5',checkedOrder:true});
  decide(h,a,'Reject','U5');const ds=data(h),r=ds.refunds.find(v=>v.id===a);
  assert.deepEqual([r.goods,r.reason,r.evidence,r.approverId,r.decisionNote,r.revision],[5,'Request A','Invoice A','U4','Approve after review',1]);
  assert.equal(r.history.at(-1).proposal.evidence,'Invoice B');
  return 'Approved GBP 5, rejected GBP 8, confirmed original amount, evidence, approver and revision in JSON and retained rejected proof.'
 },
 'SD25':async h=>{
  const id=make(h),a=allocation(h,id);decide(h,a);payment(h,a);h.note(id,null,'Confirm refund update');
  const second=make(h,'1001');assert.equal(shop(h,second,1),'');
  const requestId=h.request('Return');h.decide(requestId);
  const b=allocation(h,second,requestId,3);decide(h,b,'Reject');
  const ds=data(h);const original=ds.refunds.find(r=>r.id===a);assert.equal(original.paid,5);assert.equal(original.orderLedger.cap,5);assert(!original.orderLedger.sourceOrder);
  h.role('U2');h.ticket(id);h.close(id);return 'The original manual ticket remained paid and closed after rejecting the second Shopify allocation.'
 },
 'SD10':async h=>{
  const id=make(h,'UK-DISPUTE');h.role('U7');h.nav('logistics');h.act('tab','Disputes');h.act('dispute-new');
  h.submit({ticketId:id,providerDeadline:new Date(Date.now()+6*86400000).toISOString().slice(0,16),externalReference:'DIS-72-01',ownerId:'U7',proof:'External notice',notes:'Customer denies package received'});
  const ds=data(h),d=ds.disputes.find(d=>d.externalReference==='DIS-72-01'),task=ds.followups.find(t=>t.sourceType==='dispute'&&t.sourceId===d.id);
  h.role('U7');h.nav('tasks');h.input('#task-search',task.id);h.act('task-open',task.id);h.act('task-edit',task.id);
  h.submit({ownerId:'U1',reason:'Shift handover to Ramesh'});const after=data(h),changed=after.disputes.find(x=>x.id===d.id),next=after.followups.find(t=>t.id===task.id);
  assert.equal(changed.ownerId,'U1');assert.equal(changed.owner,'Ramesh');assert.equal(changed.nextCheck,d.nextCheck);assert.equal(next.remindAt,task.remindAt);
  h.nav('logistics');h.act('tab','Disputes');h.act('dispute',d.id);
  h.submit({result:'Evidence actually submitted',proof:'Dispute evidence acknowledgement',notes:'Submitted to provider'});
  const submitted=data(h),active=submitted.followups.find(t=>t.sourceId===d.id&&t.status==='open');
  assert.equal(active.ownerId,'U1');assert.equal(active.step,'provider-result');
  return 'The dispute owner, reminder and downstream provider task passed through handover without a silent reassignment.'
 }
};
let failed=0;
for(const [id,run] of Object.entries(tests)){try{console.log('PASS',id,await run(await boot()))}catch(error){console.log('FAIL',id,String(error.stack).slice(0,780));failed++}}
process.exit(failed?1:0);
