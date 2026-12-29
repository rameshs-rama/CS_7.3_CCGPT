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
import fs from 'node:fs';
const results=[];
async function check(scenario,fn){try{const h=await boot();await fn(h);results.push({scenario,status:'pass'});}catch(e){results.push({scenario,status:'fail',error:e.stack.slice(0,460)})}}
const form=(h,t)=>{finance(h,'U2');h.act('refund-new');h.submit({ticketId:t})};
const info={goods:15,shipping:0,checkedOrder:true,approverId:'U4',reason:'Return refund',evidence:'Return record'};
const ref=h=>h.text('#modal-title').split(' ').at(-1);
const proof=(h,r)=>{open(h,r,'U7');h.act('refund-source');h.submit({goods:100,shipping:10,proof:'Independent source invoice and credits'})};
for(const route of ['Standard','Discretionary early refund','Earlier entitlement','Inspected items only']){
 await check('BR04 '+route,h=>{
  const t=h.make(),q=h.request('Return',null,2);h.decide(q);const ret=h.register(q);if(route==='Inspected items only')h.receive(ret,1);
  form(h,t);const v={requestId:q,route,...info};
  if(route==='Inspected items only'){h.input('#refund-scope',q);h.input('#route',route);v.lineId=h.el('#lineId option:nth-child(2)').value;v.quantity=1}
  const early=route==='Discretionary early refund'||route==='Earlier entitlement';
  if(early)v.routeProof='One damaged tap, customer photo and carrier acceptance';
  if(route==='Earlier entitlement'){v.basis='Verified dispatch proof';v.dueBy='2027-01-10T14:30'}
  h.submit(v);const r=ref(h);proof(h,r);open(h,r);h.act('refund-decide');
  const decision={decision:'Approve',note:'Balance approved',checkedBalance:true};
  if(early){assert.match(h.submit(decision,'#edit-form',true),/early payment/i);decision.earlyApproved=true}
  h.submit(decision);open(h,r,'U7');
  if(route==='Standard'){assert(!h.$('[data-act=refund-attempt-new]'));assert.match(h.text('dialog'),/Physical quantities|warehouse inspection/);h.receive(ret,2)}
  payment(h,r,15);const ds=data(h);assert.equal(ds.refunds.find(x=>x.id===r).paid,15);
  assert.equal(ds.returns.find(x=>x.id===ret).items[0].received,early?0:route==='Standard'?2:1);
 })
}
await check('BR05/08 active dispute hold, same receipt twice and existing bank credit',h=>{
 const id=make(h),r=allocation(h,id);decide(h,r);
 h.role('U7');h.nav('logistics');h.act('tab','Disputes');h.act('dispute-new');h.submit({ticketId:id,providerDeadline:new Date(Date.now()+6*86400000).toISOString().slice(0,16),externalReference:'BANK-REF',ownerId:'U7',proof:'Notification',notes:'Chargeback at bank'});
 const d=data(h).disputes.find(x=>x.externalReference==='BANK-REF');
 const update=values=>{h.role('U7');h.nav('logistics');h.act('tab','Disputes');h.act('dispute',d.id);h.submit({...values,proof:'Record',notes:'Verified'})};
 const event={result:'Evidence actually submitted',eventId:'E1'};update(event);const first=data(h).disputes.find(x=>x.id===d.id);update(event);
 const next=data(h).disputes.find(x=>x.id===d.id);assert.equal(first.submittedAt,next.submittedAt);assert.equal(next.submissionIds.length,1);
 open(h,r,'U7');assert(!h.$('[data-act=refund-attempt-new]'));assert.match(h.text('dialog'),/Refund on hold/);
 update({result:'Provider confirmed closed',settlement:'Customer credited',bankCredit:5});open(h,r,'U7');h.act('refund-credit');h.submit({proof:'Verified bank credit'});const rr=data(h).refunds.find(x=>x.id===r);assert.equal(rr.paid,5);assert.equal(rr.attempts[0].creditDisputeId,d.id)
});
await check('BR06/07 filtered requester, missing balance and independent manual proof',h=>{
 const id=h.make();finance(h,'U1');h.act('refund-new');h.submit({ticketId:id});assert(!h.$('#refund-manager option[value=U1]'));h.submit(info);const r=ref(h);
 open(h,r,'U1');assert(!h.$('[data-act=refund-decide]'));open(h,r);h.act('refund-decide');assert.match(h.submit({decision:'Approve',note:'Checked'},'#edit-form',true),/Finance must/);
 proof(h,r);open(h,r);h.act('refund-decide');assert.match(h.submit({decision:'Approve',note:'Checked'},'#edit-form',true),/confirm the Finance/);
 h.submit({checkedBalance:true});payment(h,r,15);assert.equal(data(h).refunds.find(x=>x.id===r).paid,15)
});
await check('BR03 Shopify outage preserves the pending attempt and accepts evidence, settlement follows recovery',h=>{
 const id=make(h);assert.equal(shop(h,id,1),'');const r=allocation(h,id);
 open(h,r);h.act('refund-decide');h.submit({decision:'Approve',note:'Verified source'});
 open(h,r,'U7');h.act('refund-attempt-new');h.submit({result:'Pending',amount:5,proof:'Awaiting provider',reference:'UK-A1',ownerId:'U7'});
 const row=()=>data(h).refunds.find(x=>x.id===r);
 const att=row().attempt.id;
 const change=kind=>{h.role('U1');h.nav('connections');h.act(kind,'uk')};
 const record=()=>{open(h,r,'U7');h.act('refund-attempt-result',r+'|'+att);h.submit({result:'Succeeded',reference:'UK-A1',proof:'Confirmed receipt',ownerId:'U7'})};
 change('v7-shop-outage');record();const before=row();assert.equal(before.paid,0);assert.equal(before.attempt.awaitingVerification,true);assert.equal(before.attempt.reconciliationEvidence[0].reportedResult,'Succeeded');change('v7-shop-restore');record();const after=row();assert.equal(after.paid,5);assert.equal(after.attempt.awaitingVerification,false);assert.equal(after.attempts.length,1)
});
fs.writeFileSync('finance-approved-results.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results));process.exit(results.some(x=>x.status==='fail')?1:0);
