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

const scenarios=[];
const report=(id,module,scenario,expected,test,risk='P1')=>scenarios.push({id,module,scenario,expected,test,risk});
const flag=(ok,msg)=>[ok?'Pass':'Fail',msg];
function charge(h,r,amount,reference,occurredAt=''){
 open(h,r);
 if(!h.$('[data-act=refund-attempt-new]')) return 'Attempt button blocked. '+h.text('dialog').slice(0,180);
 h.act('refund-attempt-new');
 return h.submit({reference,amount,result:'Succeeded',ownerId:'U7',proof:'Sample receipt only',occurredAt},'#edit-form',true);
}
const readRefund=(h,id)=>data(h).refunds.find(x=>x.id===id);
for(const [idx,kind] of [[0,'Return'],[1,'Replacement'],[2,'Cancellation']]){
 report('F0'+(idx+1),'Logistics','Customer asks for a standard refund linked to an approved '+kind+' before any warehouse confirmation.','Keep the funds on hold until required receipt, stop or approved early-release evidence.',h=>{
 const t=linked(h),q=h.request(kind,kind==='Replacement'?paths[0]:null);h.decide(q);
 const ret=kind==='Cancellation'?null:h.register(q);
 const r=create(h,t,{requestId:q,goods:125,reason:'The customer wants to be refunded for the item'});
 const msg=approve(h,r)||charge(h,r,125,'P-'+idx);const ds=data(h),a=ds.refunds.find(x=>x.id===r),service=ds.serviceRequests.find(x=>x.id===q);
 const recv=ds.returns.find(x=>x.id===ret)?.items[0]?.received;
 const blocked=!a.paid&&a.status==='Approved'&&a.release.type==='Standard'&&!a.attempts.length&&msg.includes('Attempt button blocked');
 return flag(blocked,'UI. '+kind+' '+q+', '+a.release.type+' refund '+r+' held at GBP '+a.paid+'. '+(ret?'Received '+recv+' of 1.':'Warehouse stop and cancellation both unconfirmed.')+' No payment action.');
 },'P1')
}
report('F04','Logistics','The agent logs a new successful refund with a provider event before the original purchase.','Prevent an impossible transaction chronology or route to historical payment reconciliation.',h=>{
 const t=linked(h),r=create(h,t);const msg=approve(h,r)||charge(h,r,25,'DATE-EARLY','1999-02-03T14:00');
 const a=readRefund(h,r);
 return flag(!a.paid&&a.status==='Approved'&&!a.attempts.length&&msg.includes('predate'),'UI. '+r+' paid GBP '+a.paid+'. '+msg);
});
report('F05','Ticket Requests','A UK manager covering the service desk requests a replacement without a return and approves it on the same profile.','Block self-approval and wait for an independent reviewer.',h=>{
 h.role('U4');h.nav('new');h.input('#intake-contact','maya.demo@example.com');h.act('intake-proceed');h.input('#channel','Call');h.input('#order','SELF77');h.click('[data-topic-index="0"]');h.click('[data-q-action="answer"]');h.click('[name="mode"][value="open"]');
 const t=h.text('h1').split(' ')[0];h.act('claim',t);const q=h.request('Replacement',paths[2]);h.nav('requests');h.act('approval',q);assert.match(h.text('#modal-title'),/Independent approval/);assert(!h.$('[data-act="approval-next"]'));close(h);
 const x=data(h).serviceRequests.find(s=>s.id===q);
 return [!x.shipment&&x.requesterId==='U4'?'Pass':'Fail','Refusal shown to '+x.requesterId+' and no shipment released.'];
},'P2')
report('F06','Logistics','Customer has a verified UK #1001 (£150 goods plus £12 shipping) on ticket one. Agent attempts the same order manually as 1001 for GBP 399.','Recognise the existing verified payment or hold the conflict.',h=>{
 const t1=linked(h),t=h.make('1001');
 tab(h,'U2','Refunds');h.act('refund-new');h.submit({ticketId:t});
 const msg=h.submit({requestId:'',reason:'Please refund this order in full',goods:399,shipping:0,evidence:'Invoice A',checkedOrder:true,approverId:'U4'},'#edit-form',true);
 const ds=data(h),source=ds.shopifyOrders.find(o=>o.id==='shopify-demo-uk-1001');
 const held=msg.includes('Verify the Shopify')&&!ds.refunds.some(x=>x.ticketId===t)&&source.paymentBalance.remaining===162;
 return flag(held,'UI. '+t1+' verified '+source.name+' / '+t+' manual. GBP 399 held before submission against GBP 162. '+msg)
},'P0')
report('F07','Logistics','One unit of the linked #1001 filter was returned. A new ticket requests the same return.','The second return must stop before creating another RMA.',h=>{
 const t=linked(h),q=h.request('Return');h.decide(q);const ret=h.register(q);h.receive(ret);
 const second=linked(h);h.act('service');h.input('#kind','Return');h.input('#items-product-0','SKU-1');
 const msg=h.submit({orderVerified:true,reason:'Sent the same filter again'},'#edit-form',true);const ds=data(h);
 return flag(!!msg&&!ds.serviceRequests.some(x=>x.ticketId===second),'UI. '+msg)
})
report('F08','Ticket Requests','One verified unit is damaged. The customer contacts support twice, both requesting no-return replacement for the same item.','Flag a repeated remedy on one order before second approval or dispatch.',h=>{
 linked(h);const original=h.request('Replacement',paths[2]);h.decide(original);h.ship(original,'DUP-1');
 linked(h);assert.throws(()=>h.request('Replacement',paths[2]),/Existing replacement/);
 const shipped=data(h).serviceRequests.filter(x=>x.shipment?.reference.startsWith('DUP-'));
 return [shipped.length===1?'Pass':'Fail','Duplicate blocked. Shipments against this single unit '+shipped.length];
},'P2')
report('F09','Logistics','Merchant receives a bank credit notice on a second complaint for a previously reserved refund.','Reject credit above the remaining payment after pending attempts.',h=>{
 const t=linked(h),r=create(h,t,{goods:125});assert.equal(approve(h,r),'');pay(h,r,125,'HOLD-125','Pending');const t2=h.make('1001');const d=dispute(h,t2);
 tab(h,'U7','Disputes');h.act('dispute',d.id);const msg=h.submit({result:'Provider confirmed closed',settlement:'Customer credited',bankCredit:38,proof:'Bank evidence',notes:'Bank credit'},'#edit-form',true);
 const ds=data(h),x=ds.disputes.find(y=>y.id===d.id),a=ds.refunds.find(x=>x.id===r);return flag(!x.bankCredit&&a.sharedOrderBalance.reserved===125,'UI. Reserved '+a.sharedOrderBalance.reserved+', credit '+(x.bankCredit||0)+'. '+msg);
})
report('F10','Logistics','A customer asks whether an attempted cancellation can be marked complete after a confirmed dispatch.','Prevent simultaneous incompatible outcomes.',h=>{
 const t=h.make(),q=h.request('Cancellation');h.decide(q);h.role('U6');h.nav('requests');h.act('approval',q);h.act('cancellation',q);const msg=h.submit({stop:'Already dispatched',cancel:'Confirmed cancelled',alternativeRequestId:'',refundTreatment:'No refund due',proof:'Warehouse reports shipped'},'#edit-form',true);
 return flag(!!msg,'UI. '+msg);
})
const results=[];
for (const {id,module,scenario,expected,test,risk} of scenarios){
 if(process.argv[2]&&!process.argv.slice(2).includes(id))continue;
 const h=await boot();try{
 const [result,observed]=await test(h);
 results.push({id,module,scenario,expected,observed,result,priority:result==='Pass'?'':risk});console.log(id,result,observed);
 }catch(e){console.log(id,'ERROR',e.stack.slice(0,440));}
}
if(results.length===scenarios.length)writeFileSync('new/finance.json',JSON.stringify(results,null,2));
process.exit(results.length!==(process.argv[2]?process.argv.slice(2).length:scenarios.length)||results.some(x=>x.result==='Fail')?1:0);
