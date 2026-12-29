// Run from the QA root with SUPPORT_DESK_SOURCE set to the current V7.3 source root.
import {boot,api} from '../replay/evidence/service-dom.mjs';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {REPLACEMENT_PATHS:paths}=await api('replacements');
const rows=[];
async function check(id,customer,expected,test){
 const h=await boot();try{const [ok,detail]=await test(h);rows.push({id,customer,expected,result:ok?'PASS':'FAIL',detail})}
 catch(e){rows.push({id,customer,expected,result:'INCONCLUSIVE',detail:e.stack.slice(0,580)})}
 console.log(id,rows.at(-1).result,JSON.stringify(rows.at(-1).detail).slice(0,285));
}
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
await check('MF01','The provider declined the remaining USD 72. Please retry the same amount.','A failed pending payment can be retried after independent verification without altering the promised total.',h=>{
 open(h,'RF-410');h.act('refund-attempt-result','RF-410|ATT-021');h.submit({result:'Failed',reference:'BANK-FAIL',proof:'Declined for invalid details',ownerId:'U7'});open(h,'RF-410');
 assert(!h.$('[data-act=refund-attempt-new]'));h.act('refund-revise','RF-410');
 h.submit({goods:120,shipping:12,reason:'Retry same promise after confirmed failure',evidence:'Rechecked original receipt',approverId:'U5',checkedOrder:true});
 open(h,'RF-410');h.act('refund-source');h.submit({goods:120,shipping:12,proof:'Receipt and prior USD 60 verified'});open(h,'RF-410','U5');h.act('refund-decide');h.submit({note:'Reviewed original promise',decision:'Approve',checkedBalance:true});
 pay(h,'RF-410',72,'NEW-72');const r=data(h).refunds.find(x=>x.id==='RF-410');
 return [r.paid===132&&r.attempts.length===3&&r.attempts[0].amount===60&&r.attempts[1].result==='Failed'&&r.attempts[2].amount===72&&r.authorization.actorId==='U5',{total:r.paid,attempts:r.attempts.map(a=>[a.amount,a.result]),manager:r.authorization.actorId}]
});
await check('MF02','I have a pending refund, can you record a confirmation dated next month?','Future provider event rejected. Current date and event date remain separate.',h=>{
 const t=h.make(),r=create(h,t);assert.equal(approve(h,r),'');pay(h,r,25,'WAIT','Pending');open(h,r);h.act('refund-attempt-result');const msg=h.submit({result:'Succeeded',occurredAt:'2099-01-03T16:00',reference:'WAIT',proof:'Email dated in the future',ownerId:'U7'},'#edit-form',true);const row=data(h).refunds.find(x=>x.id===r);return [!!msg&&row.paid===0,{msg,paid:row.paid,entry:row.attempt.history.at(-1)}]
});
await check('MF03','The original order was £162. Finance entered a bank credit of £99,999 in error.','Credit greater than captured funds must stop for investigation before becoming usable credit.',h=>{
 const t=linked(h),r=create(h,t);assert.equal(approve(h,r),'');const d=dispute(h,t);tab(h,'U7','Disputes');h.act('dispute',d.id);
 const values={result:'Provider confirmed closed',settlement:'Customer credited',bankCredit:99999,proof:'Bank letter',notes:'Credit recorded'};
 const msg=h.submit(values,'#edit-form',true);const after=data(h).disputes.find(q=>q.id===d.id);open(h,r);const held=!h.$('[data-act=refund-credit]')&&!h.$('[data-act=refund-attempt-new]');
 return [/captured amount/.test(msg)&&held&&!after.bankCredit&&after.status===d.status,{msg,held,status:after.status}]
});
await check('MF04','The bank gave me £25, but the approved refund is 25 USD.','Credit settlement must be tied to original payment currency or held for conversion evidence.',h=>{
 const t=h.make('UK-GBP'),r=create(h,t,{currency:'USD'});assert.equal(approve(h,r),'');const d=dispute(h,t);tab(h,'U7','Disputes');h.act('dispute',d.id);
 const values={result:'Provider confirmed closed',settlement:'Customer credited',bankCredit:25,currency:'GBP',proof:'Bank letter in GBP',notes:'Original order in USD'};
 const msg=h.submit(values,'#edit-form',true),after=data(h).disputes.find(q=>q.id===d.id);open(h,r);
 return [/currency/i.test(msg)&&!after.bankCredit&&!h.$('[data-act=refund-credit]')&&!h.$('[data-act=refund-attempt-new]'),{msg,held:after.status}]
});
await check('MF05','The bank dispute is open for my order, held on a different ticket.','A dispute for the same payment blocks another refund, including a number without #.',h=>{
 const t=linked(h),r=create(h,t);assert.equal(approve(h,r),'');close(h);const t2=h.make('1001');const d=dispute(h,t2);open(h,r);const s=h.text('dialog');return [!h.$('[data-act=refund-attempt-new]')&&s.includes('Refund on hold'),{t,t2,order:d.orderReference,message:s.slice(0,245)}]
});
await check('MF06','My order has one 8 litre filter. I have only that one to return.','Flag the mismatch before approval or RMA creation if the agent asks for two of a one-unit verified line.',h=>{
 const t=linked(h);h.act('service');h.input('#kind','Return');h.input('#items-product-0','SKU-1');h.input('#items-qty-0',2);
 const msg=h.submit({reason:'Returning two filters',orderVerified:true},'#edit-form',true);
 h.input('#items-qty-0',1);h.submit({reason:'Returning one filter',orderVerified:true});const req=h.all('main [data-act="approval"]').at(-1).dataset.arg;
 h.decide(req);const ret=h.register(req);const ds=data(h),found=ds.returns.find(x=>x.id===ret);
 return [/exceeds the verified purchase/.test(msg)&&found.items[0].expected===1&&ds.serviceRequests.filter(x=>x.ticketId===t).length===1,{msg,t,req,quantity:found.items[0].expected,rma:found.rma}]
});
await check('MF07','I have not returned the filter. I only sent back the replacement tap.','An inspected-item refund is capped to the selected received line, not the main ticket product.',h=>{
 const t=linked(h);h.act('service');h.input('#kind','Return');h.input('#items-product-0','SKU-4');h.submit({reason:'Returning only the tap',orderVerified:true});const q=h.all('main [data-act="approval"]').at(-1).dataset.arg;
 h.decide(q);const ret=h.register(q);h.receive(ret,1);const results=[];
 for(const amount of [80,25.01,25]){
  tab(h,'U2','Refunds');h.act('refund-new');h.submit({ticketId:t});h.input('#refund-scope',q);h.input('#route','Inspected items only');
  h.submit({lineId:h.el('#lineId option:nth-child(2)').value,quantity:1,reason:'Tap refund',goods:amount,shipping:0,evidence:'Tap received',checkedOrder:true,approverId:'U4'});
  const r=h.text('#modal-title').split(' ').at(-1),msg=approve(h,r);results.push([amount,msg]);
  if(amount>25){assert.match(msg,/item exceeds/);h.submit({decision:'Reject',note:'Above verified ceiling'});continue}
  assert.equal(msg,'');pay(h,r,25);
 }
 h.role('U2');h.ticket(t);h.input('#note-kind','Remedy outcome confirmed');h.input('#remedy-request',q);h.input('#remedy-refund','Refund required');h.input('#sent-confirm',true);h.submit({'#note-text':'Tap returned and £25 paid'},'#note-form');
 h.note(t,null,'rejected');h.note(t,null,'rejected');h.note(t,null,'Confirm refund');h.close(t);
 const ds=data(h),refunds=ds.refunds.filter(x=>x.ticketId===t),x=refunds.find(x=>x.paid>0);
 assert.equal(ds.tickets.find(v=>v.ticket_id===t).status,'Closed');
 return [x?.paid===25&&x.release.lines[0].lineId==='line-uk-1001-2'&&refunds.filter(x=>x.status==='Rejected').length===2,{results,paid:x?.paid,scope:x?.release,status:'Closed'}];
});
await check('MF08','My no-return replacement is urgently needed. Do I have to wait for a parcel?','No-return replacement ships after explicit approval, with no RMA. Customer update permits normal closure.',h=>{
 const t=h.make(),q=h.request('Replacement',paths[2]);h.decide(q);h.ship(q,'REP-DIRECT');h.note(t,q);h.close(t);const x=data(h);return [!x.returns.some(r=>r.requestId===q),{ticket:t,request:q,closed:x.tickets.find(y=>y.ticket_id===t).status}]
});
for(const [id,n] of [['MF09',0],['MF10',1]])await check(id,'I cannot return the broken item. Please waive the remaining quantity.','Manager waiver preserves existing receipts, enables replacement and requires notice before closure.',h=>{
 const t=h.make(),q=h.request('Replacement',paths[0],2);h.decide(q);const ret=h.register(q);if(n)h.receive(ret,n);const before=data(h).returns.find(x=>x.id===ret);const w=waive(h,ret);h.ship(q,'SHIP-'+id);h.note(t,q);const msg=h.status(t,'Resolved',true);h.note(t,null,'quantities');h.close(t);const x=data(h),after=x.returns.find(x=>x.id===ret),wv=x.returnWaivers.find(z=>z.id===w);return [!!msg&&after.items[0].received===n&&wv.lines[0].quantity===2-n&&JSON.stringify(before.receiptHistory)===JSON.stringify(after.receiptHistory),{received:n,waived:wv.lines[0].quantity,closureHold:msg,status:x.tickets.find(y=>y.ticket_id===t).status}]
});
await check('MF11','I selected a replacement before collection. I will return the original tomorrow.','Shipping first does not clear the return obligation. After receipt the case can close.',h=>{
 const t=h.make(),q=h.request('Replacement',paths[1]);h.decide(q);const ret=h.register(q);h.ship(q,'REP-WAIT');h.note(t,q);const msg=h.status(t,'Resolved',true);h.receive(ret);h.close(t);return [!!msg,{t,ret,msg,closed:true}]
});
await check('MF12','I returned a filter and Finance is waiting on the parcel. I now need a refund instead of another product.','An identical request for a second payment on the same ticket is refused.',h=>{
 const t=linked(h),r=create(h,t);assert.equal(approve(h,r),'');pay(h,r,25);tab(h,'U2','Refunds');h.act('refund-new');h.submit({ticketId:t});const lookup=h.text('#modal-title');const x=data(h);return [x.refunds.filter(q=>q.ticketId===t).length===1&&lookup.includes(r),{lookup}]
});
const changeOrder=(h,t,value)=>{close(h);h.role('U2');h.ticket(t);h.act('ticket-correction',t);h.submit({order:value,reason:'Customer corrected order'});const cr=h.all('main [data-act="correction-review"]').at(-1).dataset.arg;h.role('U1');h.act('correction-review',cr);return h.submit({note:'Confirmed new purchase'},'#edit-form',true)};
await check('MF13','My old bank claim was for UK-111. The tap on UK-222 still needs a separate refund.','A prior credit cannot settle a different payment after order correction.',h=>{
 const t=h.make('UK-111'),d=dispute(h,t,25),warning=changeOrder(h,t,'UK-222');assert.match(warning,/linked to a dispute/);close(h);assert.equal(data(h).tickets.find(k=>k.ticket_id===t).order_number,'UK-111');const other=h.make('UK-222');const r=create(h,other);assert.equal(approve(h,r),'');open(h,r);
 const noCredit=!h.$('[data-act=refund-credit]'),x=data(h).refunds.find(x=>x.id===r);
 return [noCredit&&x.paid===0&&d.bankCredit===25&&d.orderReference==='UK-111'&&x.order==='UK-222'&&d.currency==='GBP',{t,d:d.id,r,original:d.orderReference,credit:d.bankCredit,corrected:x.order,paid:x.paid,noCredit}]
});
await check('MF14','The seller confirms my payment failed. I supplied the wrong order number earlier.','Hold a correction during pending payment or keep reconciliation available.',h=>{
 const t=h.make('UK-A'),r=create(h,t);assert.equal(approve(h,r),'');pay(h,r,25,'ORDER-A','Pending');const warning=changeOrder(h,t,'UK-B');open(h,r);h.act('refund-attempt-result');
 h.submit({result:'Failed',proof:'Bank declined',reference:'ORDER-A',ownerId:'U7'});const x=data(h).refunds.find(q=>q.id===r);
 return [/original refund/.test(warning)&&x.order==='UK-A'&&x.attempt.result==='Failed'&&x.sharedOrderBalance.reserved===0,{t,r,warning,order:x.order,result:x.attempt.result,stillReserved:x.sharedOrderBalance.reserved}]
});
await check('MF15','A second parcel was waived. Is my total refund now clear?','A remaining-item waiver alone must not release unreceived quantities.',h=>{
 const t=h.make('UK-WAIVER'),q=h.request('Return',null,2);h.decide(q);const ret=h.register(q);h.receive(ret,1);waive(h,ret);const r=create(h,t,{requestId:q});assert.equal(approve(h,r),'');open(h,r);const msg=h.text('dialog');return [/Physical quantities still missing/.test(msg)&&!h.$('[data-act=refund-attempt-new]'),{t,q,ret,r,hold:msg.match(/Physical quantities[^.]*\./)?.[0]}]
});
await check('MF16','I called again. My first return parcel is still outstanding. Can you refund the same filter?','An outstanding return for the same product and payment must not be bypassed by opening a second ticket.',h=>{
 const t=linked(h),q=h.request('Return');h.decide(q);const ret=h.register(q);const t2=linked(h),r=create(h,t2),msg=approve(h,r);open(h,r);
 const cannotPay=!h.$('[data-act=refund-attempt-new]'),ds=data(h),x=ds.refunds.find(x=>x.id===r),a=ds.returns.find(x=>x.id===ret);
 return [msg.includes(q)&&cannotPay&&!x.paid&&x.status==='Pending decision'&&a.items[0].received===0,{t,t2,q,r,ret,msg,paid:x.paid,status:x.status,received:a.items[0].received}]
});
await check('MF17','My first parcel arrived before RMA creation. I have the tracking number and proof of purchase.','Hold the early receipt for independent approval. Retain the original scan and actor.',h=>{
 const t=h.make(),q=h.request('Return',null,2);h.decide(q);const ret=h.register(q);h.nav('logistics');h.act('return',ret);h.act('receipt',ret);
 const when=new Date(Date.now()+19800000-86400000*2).toISOString().slice(0,16),orderDate=new Date(Date.now()+19800000-86400000*5).toISOString().slice(0,16);
 h.submit({qty0:1,receivedAt:when,proof:'Warehouse scan',reference:'PARCEL-1',reviewEarly:true,ownerId:'U4'});const before=data(h).returns.find(r=>r.id===ret);
 h.role('U4');h.nav('logistics');h.act('return',ret);h.act('date-check',ret);h.submit({orderDate,note:'Verified against parcel photo'});const after=data(h).returns.find(r=>r.id===ret),record=after.dateChecks[0];return [before.items[0].received===0&&after.items[0].received===1&&record.decidedById==='U4'&&record.actorId==='U6'&&record.warehouseTimeZone==='Europe/London',{t,q,ret,before:before.items[0].received,after:after.items[0].received,record}]
});
await check('MF18','My card was charged £125 for the filter, not £125.01.','The verified filter limit rejects a penny over its limit.',h=>{
 const t=linked(h),r=create(h,t,{goods:125.01});const msg=approve(h,r);return [/item exceeds/.test(msg),{t,r,msg}]
});
await check('MF19','The first refund was sent. Please check whether the original order can be corrected now.','Keep a paid record resolvable after correction, or require reconciliation first.',h=>{
 const t=h.make('UK-C'),r=create(h,t);assert.equal(approve(h,r),'');pay(h,r,25);const warning=changeOrder(h,t,'UK-D');open(h,r);h.act('refund-revise',r);
 h.submit({goods:30,shipping:0,reason:'Additional five on original order',evidence:'Bank statement',approverId:'U4',checkedOrder:true});assert.equal(approve(h,r),'');pay(h,r,5,'SUPPLEMENT');const x=data(h).refunds.find(q=>q.id===r);
 return [/original refund/.test(warning)&&x.paid===30&&x.order==='UK-C'&&x.attempts[0].amount===25,{t,r,warning,order:x.order,paid:x.paid}]
});
await check('MF20','The verification says stopped. Did a later acceptance mean the email was sent?','If acceptance arrives after a stop decision, reopen verification or request evidence that the stop covers the later result.',h=>{
 const t='V7-RESOLVED',id='REVIEW-V7-1';h.role('U2');h.nav('reviews');h.act('ticket',t);h.act('v7-review',t);h.submit({});h.act('v7-review-outcome',id+'|unknown','dialog ');h.act('v7-review-preference',t,'dialog ');h.submit({preference:'Do not request reviews',reason:'Customer asks to stop invitations'});close(h);h.nav('reviews');h.act('v7-review-record',id);h.act('v7-review-stop',id,'dialog ');h.submit({outcome:'Stopped or nothing pending',evidence:'Queue was clear',confirmed:true});h.act('v7-review-outcome',id+'|submitted','dialog ');const ds=data(h),r=ds.reviews[0],task=ds.followups.find(t=>t.sourceType==='review');return [r.vendorCheckRequired&&r.stopCheck.status==='Open'&&task.status==='completed'&&ds.followups.filter(f=>f.sourceType==='review'&&f.status==='open'&&f.id===r.stopCheck.taskId).length===1&&ds.customers.find(x=>x.id==='CUS-104').reviewOptOut,{status:r.status,stop:r.stopCheck.status,checkedAt:r.stopCheck.checkedAt,resultAt:r.resultAt,vendorCheckRequired:r.vendorCheckRequired,firstFollowUp:task.status,activeFollowUp:r.stopCheck.taskId,optOut:ds.customers.find(x=>x.id==='CUS-104').reviewOptOut}]
});
writeFileSync(new URL('../evidence/money-ui.json',import.meta.url),JSON.stringify(rows,null,2));process.exit(rows.some(r=>r.result==='INCONCLUSIVE')?2:0);

