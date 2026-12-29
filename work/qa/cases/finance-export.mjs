// Run from the QA root with SUPPORT_DESK_SOURCE set to the absolute ../app path.
import {boot,api} from '../replay/evidence/service-dom.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {REPLACEMENT_PATHS:paths}=await api('replacements');
const rows=[];
async function check(id,customer,expected,test){
 const h=await boot();try{const [ok,detail]=await test(h);assert(ok,JSON.stringify(detail).slice(0,130));extra(h,id)}
 catch(e){rows.push({id,customer,expected,result:'INCONCLUSIVE',detail:e.stack.slice(0,580)})}
 if(rows.length)console.log(rows.at(-1).detail);
}
const close=h=>{if(h.$('dialog[open]'))h.act('close','','dialog ')};
const data=h=>{close(h);h.role('U1');h.nav('exports');h.act('export-demo-package');const x=JSON.parse(decodeURIComponent(h.el('dialog[open] a[download]').getAttribute('href').split(',').slice(1).join(','))).datasets;close(h);return x};
const tab=(h,u,view)=>{close(h);h.role(u);h.nav('logistics');h.act('tab',view)};
const open=(h,id,user='U7')=>{tab(h,user,'Refunds');h.act('refund',id)};
const dispute=(h,id,credit)=>{tab(h,'U7','Disputes');h.act('dispute-new');h.submit({ticketId:id,providerDeadline:new Date(Date.now()+6*86400000).toISOString().slice(0,16),externalReference:'MONEY-TEST',ownerId:'U7',proof:'Provider notification',notes:'Bank closed by credit'});
 if(credit){h.submit({result:'Provider confirmed closed',settlement:'Customer credited',bankCredit:credit,currency:'GBP',capturedAmount:credit===20?162:100,proof:'Bank letter',notes:'Credit recorded'})}
 return data(h).disputes.find(d=>d.externalReference==='MONEY-TEST')};
const create=(h,t,options={})=>{tab(h,'U2','Refunds');h.act('refund-new');h.submit({ticketId:t});h.submit({requestId:'',reason:'Partial refund',goods:25,shipping:0,evidence:'Invoice A',checkedOrder:true,approverId:'U4',...options});return h.text('#modal-title').split(' ').at(-1)};
const approve=(h,r,g=100,s=10)=>{open(h,r);if(h.$('[data-act=refund-source]')){h.act('refund-source');h.submit({goods:g,shipping:s,proof:'Invoice A'})}open(h,r,'U4');h.act('refund-decide');return h.submit({note:'Payment checked',decision:'Approve',...(h.$('[name=checkedBalance]')?{checkedBalance:true}:{})},'#edit-form',true)};
const pay=(h,r,amount,reference='BANK-1',result='Succeeded')=>{open(h,r);h.act('refund-attempt-new');h.submit({reference,amount,result,ownerId:'U7',proof:'Bank statement'})};
function linked(h){let t=h.make('#1001');h.act('v7-shopify',t);h.submit({},'#v7-shop-search');h.act('v7-shop-order','shopify-demo-uk-1001');h.submit({lineId:'line-uk-1001-1',identityConfirmed:true,productConfirmed:true});close(h);h.ticket(t);return t}
function waive(h,ret){h.role('U2');h.nav('logistics');h.act('return',ret);h.act('waiver-request',ret);h.submit({reason:'Cracked product',evidence:'Photos received',ownerId:'U4'});h.role('U4');h.nav('requests');h.act('tab','Return waivers');const w=h.all('main [data-act="waiver"]').at(-1).dataset.arg;h.act('waiver',w);h.submit({note:'Approved based on photos',confirmed:true});h.click('#waiver-save');assert.ok(!h.text('#waiver-save-error'));return w}
const changeOrder=(h,t,value)=>{close(h);h.role('U2');h.ticket(t);h.act('ticket-correction',t);h.submit({order:value,reason:'Customer corrected order'});const cr=h.all('main [data-act="correction-review"]').at(-1).dataset.arg;h.role('U1');h.act('correction-review',cr);return h.submit({note:'Confirmed new purchase'},'#edit-form',true)};

import fs from 'node:fs';
function extra(h,id){
 const f='evidence/finance-export/'+id+'/';fs.mkdirSync(f,{recursive:true});
 close(h);h.role('U1');h.nav('exports');h.act('export-demo-package');
 const raw=decodeURIComponent(h.el('dialog[open] a[download]').getAttribute('href').split(',').slice(1).join(','));
 fs.writeFileSync(f+'whole.json',raw);close(h);
 for(const dataset of ['Tickets','Activities','Service requests','Returns','Refunds','Disputes','Return waivers','Follow-ups']){
   h.submit({dataset},'#export-form');if(!h.$('dialog[open]'))continue;
   let link=h.el('dialog[open] a[download]');let raw=decodeURIComponent(link.getAttribute('href').split(',').slice(1).join(','));fs.writeFileSync(f+dataset+'.csv',raw);close(h)
 }
}
await check('MF02','I have a pending refund, can you record a confirmation dated next month?','Future provider event rejected. Current date and event date remain separate.',h=>{
 const t=h.make(),r=create(h,t);assert.equal(approve(h,r),'');pay(h,r,25,'WAIT','Pending');open(h,r);h.act('refund-attempt-result');const msg=h.submit({result:'Succeeded',occurredAt:'2099-01-03T16:00',reference:'WAIT',proof:'Email dated in the future',ownerId:'U7'},'#edit-form',true);const row=data(h).refunds.find(x=>x.id===r);return [!!msg&&row.paid===0,{msg,paid:row.paid,entry:row.attempt.history.at(-1)}]
});
await check('MF03','The original order was £162. Finance entered a valid £20 bank credit.','Reconcile the valid bank credit to the original order.',h=>{
 const t=linked(h),r=create(h,t);assert.equal(approve(h,r),'');const d=dispute(h,t,20);open(h,r);
 assert(h.$('[data-act=refund-credit]'),'Eligible verified credit required');h.act('refund-credit');h.submit({proof:'Credit confirmed on bank receipt'});const x=data(h).refunds.find(x=>x.id===r);return [x.paid===20,{bankCredit:d.bankCredit,sourceTotal:x.authorization.sourceEvidence.source.remaining,paid:x.paid,record:d.id}]
});
await check('MF07','I have not returned the filter. I only sent back the replacement tap.','An inspected-item refund is capped to the selected received line, not the main ticket product.',h=>{
 const t=linked(h);h.act('service');h.input('#kind','Return');h.input('#items-product-0','SKU-4');h.submit({reason:'Returning only the tap',orderVerified:true});const q=h.all('main [data-act="approval"]').at(-1).dataset.arg;
 h.decide(q);const ret=h.register(q);h.receive(ret,1);tab(h,'U2','Refunds');h.act('refund-new');h.submit({ticketId:t});h.input('#refund-scope',q);h.input('#route','Inspected items only');
 h.submit({lineId:h.el('#lineId option:nth-child(2)').value,quantity:1,reason:'Tap refund',goods:25,shipping:0,evidence:'Tap received',checkedOrder:true,approverId:'U4'});const r=h.text('#modal-title').split(' ').at(-1);const msg=approve(h,r);assert.equal(msg,'');pay(h,r,25);
 const x=data(h).refunds.find(x=>x.id===r);return [x.paid===25,{t,q,ret,r,paid:x.paid,scope:x.release,verifiedLimits:x.authorization.sourceEvidence.source.lineLimits}];
});
await check('MF13','My old bank claim was for UK-111. The tap on UK-222 still needs a separate refund.','A prior credit cannot settle a different payment after order correction.',h=>{
 const t=h.make('UK-111'),d=dispute(h,t,25),warning=changeOrder(h,t,'UK-222');assert.match(warning,/linked to a dispute/);close(h);assert.equal(data(h).tickets.find(k=>k.ticket_id===t).order_number,'UK-111');const other=h.make('UK-222');const r=create(h,other);assert.equal(approve(h,r),'');open(h,r);if(!h.$('[data-act=refund-credit]'))return [true,{record:d.id}];
 h.act('refund-credit');h.submit({proof:'Checked provider response for original order'});const x=data(h).refunds.find(x=>x.id===r);return [!(x.order!==d.orderReference&&x.attempt?.creditDisputeId===d.id),{t,d:d.id,r,creditedOrder:d.orderReference,appliedOrder:x.order,paid:x.paid,creditDisputeId:x.attempt?.creditDisputeId}]
});
await check('MF15','A second parcel was waived. Is my total refund now clear?','A remaining-item waiver alone must not release unreceived quantities.',h=>{
 const t=h.make('UK-WAIVER'),q=h.request('Return',null,2);h.decide(q);const ret=h.register(q);h.receive(ret,1);waive(h,ret);const r=create(h,t,{requestId:q});assert.equal(approve(h,r),'');open(h,r);const msg=h.text('dialog');return [/Physical quantities still missing/.test(msg)&&!h.$('[data-act=refund-attempt-new]'),{t,q,ret,r,hold:msg.match(/Physical quantities[^.]*\./)?.[0]}]
});
await check('MF17','My first parcel arrived before RMA creation. I have the tracking number and proof of purchase.','Hold the early receipt for independent approval. Retain the original scan and actor.',h=>{
 const t=h.make(),q=h.request('Return',null,2);h.decide(q);const ret=h.register(q);h.nav('logistics');h.act('return',ret);h.act('receipt',ret);
 const when=new Date(Date.now()+19800000-86400000*2).toISOString().slice(0,16),orderDate=new Date(Date.now()+19800000-86400000*5).toISOString().slice(0,16);
 h.submit({qty0:1,receivedAt:when,proof:'Warehouse scan',reference:'PARCEL-1',reviewEarly:true,ownerId:'U4'});const before=data(h).returns.find(r=>r.id===ret);
 h.role('U4');h.nav('logistics');h.act('return',ret);h.act('date-check',ret);h.submit({orderDate,note:'Verified against parcel photo'});const after=data(h).returns.find(r=>r.id===ret),record=after.dateChecks[0];return [before.items[0].received===0&&after.items[0].received===1&&record.decidedById==='U4'&&record.actorId==='U6'&&record.warehouseTimeZone==='Europe/London',{t,q,ret,before:before.items[0].received,after:after.items[0].received,record}]
});
await check('MF20','The verification says stopped. Did a later acceptance mean the email was sent?','If acceptance arrives after a stop decision, reopen verification or request evidence that the stop covers the later result.',h=>{
 const t='V7-RESOLVED',id='REVIEW-V7-1';h.role('U2');h.nav('reviews');h.act('ticket',t);h.act('v7-review',t);h.submit({});h.act('v7-review-outcome',id+'|unknown','dialog ');h.act('v7-review-preference',t,'dialog ');h.submit({preference:'Do not request reviews',reason:'Customer asks to stop invitations'});close(h);h.nav('reviews');h.act('v7-review-record',id);h.act('v7-review-stop',id,'dialog ');h.submit({outcome:'Stopped or nothing pending',evidence:'Queue was clear',confirmed:true});h.act('v7-review-outcome',id+'|submitted','dialog ');const ds=data(h),r=ds.reviews[0],task=ds.followups.find(t=>t.sourceType==='review');return [r.vendorCheckRequired||task.status==='open',{status:r.status,stop:r.stopCheck.status,checkedAt:r.stopCheck.checkedAt,resultAt:r.resultAt,vendorCheckRequired:r.vendorCheckRequired,followUp:task.status,optOut:ds.customers.find(x=>x.id==='CUS-104').reviewOptOut}]
});
process.exit(rows.length?1:0)