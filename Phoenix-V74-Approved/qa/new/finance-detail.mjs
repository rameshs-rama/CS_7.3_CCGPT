// Run from the QA root with SUPPORT_DESK_SOURCE set to the current V7.4 source root.
import {boot,api} from '../replay/evidence/service-dom.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {REPLACEMENT_PATHS:paths}=await api('replacements');
const close=h=>{if(h.$('dialog[open]'))h.act('close','','dialog ')};
const data=h=>{close(h);h.role('U1');h.nav('exports');h.act('export-demo-package');const x=JSON.parse(decodeURIComponent(h.el('dialog[open] a[download]').getAttribute('href').split(',').slice(1).join(','))).datasets;close(h);return x};
const tab=(h,u,view)=>{close(h);h.role(u);h.nav('logistics');h.act('tab',view)};
const open=(h,id,user='U7')=>{tab(h,user,'Refunds');h.act('refund',id)};
const dispute=(h,id,credit)=>{tab(h,'U7','Disputes');h.act('dispute-new');h.submit({ticketId:id,providerDeadline:new Date(Date.now()+6*86400000).toISOString().slice(0,16),externalReference:'MONEY-TEST',ownerId:'U7',proof:'Provider notification',notes:'Bank closed by credit'});
 if(credit){h.submit({result:'Provider confirmed closed',settlement:'Customer credited',bankCredit:credit,currency:"GBP",capturedAmount:100,proof:'Bank letter',notes:'Credit recorded'})}
 return data(h).disputes.find(d=>d.externalReference==='MONEY-TEST')};
const create=(h,t,options={})=>{tab(h,'U2','Refunds');h.act('refund-new');h.submit({ticketId:t});h.submit({requestId:'',reason:'Partial refund',goods:25,shipping:0,evidence:'Invoice A',checkedOrder:true,approverId:'U4',...options});return h.text('#modal-title').split(' ').at(-1)};
const approve=(h,r,g=100,s=10)=>{open(h,r);if(h.$('[data-act=refund-source]')){h.act('refund-source');h.submit({goods:g,shipping:s,proof:'Invoice A'})}open(h,r,'U4');h.act('refund-decide');return h.submit({note:'Payment checked',decision:'Approve',...(h.$('[name=checkedBalance]')?{checkedBalance:true}:{})},'#edit-form',true)};
const pay=(h,r,amount,reference='BANK-1',result='Succeeded')=>{open(h,r);h.act('refund-attempt-new');h.submit({reference,amount,result,ownerId:'U7',proof:'Bank statement'})};
function linked(h){let t=h.make('#1001');h.act('v7-shopify',t);h.submit({},'#v7-shop-search');h.act('v7-shop-order','shopify-demo-uk-1001');h.submit({lineId:'line-uk-1001-1',identityConfirmed:true,productConfirmed:true});close(h);h.ticket(t);return t}
function waive(h,ret){h.role('U2');h.nav('logistics');h.act('return',ret);h.act('waiver-request',ret);h.submit({reason:'Cracked product',evidence:'Photos received',ownerId:'U4'});h.role('U4');h.nav('requests');h.act('tab','Return waivers');const w=h.all('main [data-act="waiver"]').at(-1).dataset.arg;h.act('waiver',w);h.submit({note:'Approved based on photos',confirmed:true});h.click('#waiver-save');assert.ok(!h.text('#waiver-save-error'));return w}

const {samePayment}=await api('finance-ledger');
const out=[];
for(const [kind,manual] of [['Replacement',null],['Cancellation',null],['Return',null],['Manual #1001','#1001'],['Manual 1001','1001']]){
 const h=await boot(),t1=linked(h),t=manual?h.make(manual):t1;
 const q=manual?'':h.request(kind,kind==='Replacement'?paths[0]:null);
 if(q)h.decide(q);const ret=q&&kind!=='Cancellation'?h.register(q):null;
 const wanted=manual?399:125,ref='SUCCESS-REF-'+out.length;
 tab(h,'U2','Refunds');h.act('refund-new');h.submit({ticketId:t});h.input('#refund-scope',q);
 const setup={routeControls:h.text('#finance-route'),routeHidden:h.el('#finance-route').hidden};
 const message=h.submit({reason:'Customer wants the full product price refunded on this order',goods:wanted,shipping:0,evidence:'Sample invoice',checkedOrder:true,approverId:'U4'},'#edit-form',true);
 if(manual){
  const ds=data(h),sale=ds.shopifyOrders.find(x=>x.id==='shopify-demo-uk-1001'),tickets=ds.tickets.filter(x=>[t,t1].includes(x.ticket_id));
  const same=samePayment({tickets:[]},{country:tickets[0].country,brand:tickets[0].brand,order:sale.name},{country:tickets[0].country,brand:tickets[0].brand,order:manual});
  const rejected=ds.refunds.filter(x=>x.ticketId===t);
  assert.match(message,/Verify the Shopify/);assert.ok(same);assert.equal(rejected.length,0);assert.equal(sale.paymentBalance.remaining,162);
  const summary={kind,same,t1,t,actual:tickets.map(x=>[x.ticket_id,x.customer_id,x.country,x.brand,x.order_number]),sale:sale.name,capture:sale.paymentBalance.remaining,created:sale.createdAt,requested:wanted,paid:0,allocations:rejected.length,hold:message};
  console.log(summary);out.push(summary);continue;
 }
 assert.equal(message,'');
 const r=h.text('#modal-title').split(' ').at(-1);open(h,r);if(h.$('[data-act=refund-source]')){h.act('refund-source');h.submit({goods:wanted,shipping:0,proof:'Sample manual evidence'})}
 open(h,r,'U4');h.act('refund-decide');const decision=h.text('dialog').slice(0,1000),early=!!h.$('[name=earlyApproved]');
 h.submit({note:'Reviewed order balance',decision:'Approve',...(h.$('[name=checkedBalance]')?{checkedBalance:true}:{})});
 open(h,r); const button=h.$('[data-act=refund-attempt-new]')?.textContent,hold=h.text('dialog').slice(0,730);
 if(button){h.act('refund-attempt-new');h.submit({reference:ref,amount:wanted,result:'Succeeded',ownerId:'U7',proof:'Mock provider receipt'})}
 const ds=data(h),rr=ds.refunds.find(x=>x.id===r),sale=ds.shopifyOrders.find(x=>x.id==='shopify-demo-uk-1001'),tickets=ds.tickets.filter(x=>[t,t1].includes(x.ticket_id));
 const qs=ds.serviceRequests.find(x=>x.id===q),rma=ds.returns.find(x=>x.id===ret);
 const same=samePayment({tickets:[]},{country:tickets[0].country,brand:tickets[0].brand,order:sale.name},rr);
 const summary={kind,same,t1,t,actual:tickets.map(x=>[x.ticket_id,x.customer_id,x.country,x.brand,x.order_number]),sale:sale.name,capture:sale.paymentBalance.remaining,created:sale.createdAt,q,arrangement:qs?.condition,received:rma?.items[0]?.received,stop:qs?.stop||null,cancel:qs?.cancel||null,setup,early,approved:rr.authorization?.actorId,earlyApproved:rr.authorization?.earlyApproved,reviewed:rr.authorization?.checkedBalance,attempt:rr.attempt?.result,paid:rr.paid,ref:rr.attempt?.reference,button};
 assert.equal(rr.status,'Approved');assert.equal(rr.paid,0);assert.equal(button,undefined);assert.equal(rr.attempts.length,0);
 assert.match(hold,kind==='Cancellation'?/warehouse stop/:/Physical quantities|inspection/);
 if(kind==='Cancellation'){
  h.role('U6');h.nav('requests');h.act('approval',q);h.act('cancellation',q);
  h.submit({stop:'Stopped before dispatch',cancel:'Confirmed cancelled',alternativeRequestId:'',refundTreatment:'Refund required',proof:'Verified reference C-42'});
 }else{
  h.receive(ret,1);
  if(kind==='Replacement')h.ship(q,'SHIP-V74-REPLACEMENT');
 }
 pay(h,r,125,'PAID-'+kind);
 if(kind==='Cancellation')h.note(t,null,'cancellation');
 else{
  h.role('U2');h.ticket(t);h.input('#note-kind','Remedy outcome confirmed');h.input('#remedy-request',q);h.input('#remedy-refund','Refund required');h.input('#sent-confirm',true);h.submit({'#note-text':'Customer confirmed replacement or return and refund.'},'#note-form');
 }
 h.note(t,null,'Confirm refund');h.close(t);
 const after=data(h),outcome=after.refunds.find(x=>x.id===r),finalStatus=after.tickets.find(x=>x.ticket_id===t).status;
 assert.equal(outcome.paid,125);assert.equal(outcome.attempts.length,1);assert.equal(finalStatus,'Closed');
 console.log(summary);out.push({...summary,decision,hold,finalPaid:outcome.paid,finalStatus,finalReference:outcome.attempt.reference});
}
writeFileSync('new/finance-detail.json',JSON.stringify(out,null,2));process.exit()
