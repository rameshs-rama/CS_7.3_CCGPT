import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {seed} from '../../app/dist/data.js';
import {initialiseCatalog} from '../../app/dist/catalog.js';
import {initialiseOperations} from '../../app/dist/operations.js';
import {prepareV7} from '../../app/dist/v7-bootstrap.js';
import {initAIAccess} from '../../app/dist/access-v7.js';
import {initEmail} from '../../app/dist/email-v7.js';
import {initialiseQuestions} from '../../app/dist/questions.js';
import * as fin from '../../app/dist/finance-ledger.js';
import * as dis from '../../app/dist/disputes.js';
import * as shop from '../../app/dist/shopify-v7.js';
import * as rev from '../../app/dist/reviews-v7.js';
import * as waiver from '../../app/dist/rma-waivers.js';
const at='2026-12-24T09:00:00.000Z',clock=ms=>new Date(Date.parse(at)+ms).toISOString(),h=n=>clock(3600000*n),DAY=86400000;
const rows=[];
function init(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initialiseQuestions(db);fin.initialiseFinance(db);dis.initialiseDisputes(db);initAIAccess(db);shop.initShopify(db,at);rev.initReviews(db,at);initEmail(db,at);
 const [root,cs,brinda,cm,head,warehouse,finance]=['U1','U2','U3','U4','U5','U6','U7'].map(id=>db.users.find(u=>u.id===id));
 const t={...db.tickets.find(x=>x.id==='DEMO-104'),id:'M-501',version:1,status:'Resolved',resolvedAt:at,productId:'SKU-1',order:'#1001',worker:'Rithika',workerId:cs.id,events:[],shopifyLink:null,shopifyHistory:[],email:undefined,categoryId:'CAT-1'};db.tickets.push(t);
 const c=db.customers.find(x=>x.id===t.customerId),o=db.v7.orders.find(x=>x.id==='shopify-demo-uk-1001');
 function link(){return shop.linkShopifyOrder(db,t.id,cs,{storeId:'uk',orderId:o.id,lineId:o.lines[0].id,customerId:c.id,sourceVersion:o.version,confirmed:true,identityConfirmed:true,productConfirmed:true,baseVersion:t.version},at)}
 const queue=(type='product',when=at)=>rev.queueReview(db,t.id,cs,{type,storeId:'uk',baseVersion:t.version},when);
 const send=(r,result='submitted',when=h(2))=>rev.simulateReviewResult(db,r.id,cs,result,when);
 const opt=(flag=true,when=h(3))=>rev.recordReviewPreference(db,t.id,cs,{baseVersion:c.reviewPreferenceVersion||0,customerVersion:c.version||0,reviewOptOut:flag,reason:'Client request'},when);
 const confirm=(r,when=h(4))=>rev.recordStopCheck(db,r.id,cs,{taskId:r.stopCheck.taskId,ownerId:r.stopCheck.ownerId,outcome:rev.STOP_RESULTS[0],confirmed:true,evidence:'Provider confirms block'},when);
 return {db,cs,root,brinda,cm,head,warehouse,finance,t,c,o,link,queue,send,opt,confirm};
}
const denied=f=>{try{f();return ''}catch(e){return e.message}};
function check(id,customer,expected,fn){
 try{const [ok,detail]=fn(init());rows.push({id,customer,expected,result:ok?'PASS':'FAIL',detail})}
 catch(e){rows.push({id,customer,expected,result:'INCONCLUSIVE',detail:e.stack.slice(0,420)})}
 console.log(id,rows.at(-1).result,JSON.stringify(rows.at(-1).detail).slice(0,170))
}
check('MC01','I only know order #1001. Which store?','Show three markets distinctly after France recovers. Retain appropriate manager scope.',f=>{
 const initial=shop.searchShopify(f.db,f.cs,'#1001');shop.refreshShopify(f.db,f.root,'fr','ready',h(1));
 const every=shop.searchShopify(f.db,f.cs,'#1001'),uk=shop.searchShopify(f.db,f.cm,'#1001');return [initial.errors.length===1&&initial.rows.length===2&&every.rows.length===3&&uk.rows.length===1&&uk.rows[0].storeId==='uk',{before:initial.errors.map(x=>x.code),stores:every.rows.map(x=>x.storeId),managerStores:uk.rows.map(x=>x.storeId)}]
});
check('MC02','I have an international phone number and no order ID.','Accept formatting equivalents but not an unqualified number or an unrelated last-six match.',f=>{
 const nums=['+44 7700 900001','0044 7700 900001','+44 (7700) 900001','+44 (0) 7700 900001','++44 7700 900001','7700900001','900001'];
 const n=nums.map(x=>shop.searchShopify(f.db,f.cs,x,'uk').rows.length);return [n.join(',')==='2,2,2,2,0,0,0',{nums,counts:n}]
});
check('MC03','Please find my domestic product in the UK service portal.','Domestic items are excluded from Shopify lookup.',f=>{const count=shop.searchShopify(f.db,f.cs,'#1999').rows.length;return [count===0,{count}]});
check('MC04','Please resend the invitation on the last day.','Accept an eligible product request just before expiry.',f=>{f.link();const r=f.queue();f.send(r,'submitted',clock(DAY-1));return [r.status.includes('Submitted'),{state:r.status,submittedAt:r.submittedAt}]});
check('MC05','The invitation is exactly one day old.','Skip at the exact 24-hour cutoff.',f=>{f.link();const r=f.queue(),msg=denied(()=>f.send(r,'submitted',clock(DAY)));return [r.status==='Skipped'&&!!msg,{state:r.status,msg}]});
check('MC06','I still have a question on my resolved case.','Pause the review when a customer response is unread.',f=>{f.link();const r=f.queue();f.t.email={unread:true};rev.pauseReopenedReviews(f.db,h(1));const msg=denied(()=>f.send(r));return [r.status==='Paused for customer reply'&&!!msg,{state:r.status,msg}]});
check('MC07','I changed email since the review was queued.','Do not send to the old address using stale identity evidence.',f=>{f.link();const r=f.queue();f.c.email='fresh@example.com';const msg=denied(()=>f.send(r));return [!!msg&&!r.submittedAt,{state:r.status,msg}]});
check('MC08','The store is unavailable when the review should be sent.','Keep pending while offline, then resume before deadline with a verified order.',f=>{f.link();const r=f.queue();shop.refreshShopify(f.db,f.root,'uk','unavailable',h(1));const msg=denied(()=>f.send(r));shop.refreshShopify(f.db,f.root,'uk','ready',h(3));f.send(r,'submitted',h(4));return [!!msg&&!!r.submittedAt,{msg,state:r.status}]});
check('MC09','Please stop reminders at 23:59 IST.','Open a provider check by end of the same IST day.',f=>{f.link();const r=f.queue();f.send(r);f.opt(true,'2026-12-24T18:29:00.000Z');const due=r.stopCheck.dueAt;return [due==='2026-12-24T18:29:59.999Z',{due}]});
check('MC10','I opted out, but the previous invitation was accepted later.','The provider stop issue must stay open until proof, even after the invoice is reconciled.',f=>{f.link();const r=f.queue();f.send(r,'unknown');f.opt();f.send(r,'submitted',h(4));const held=r.vendorCheckRequired;f.confirm(r,h(5));const msg=denied(()=>f.queue('store',h(6)));return [held&&!r.vendorCheckRequired&&!!msg,{held,stop:r.stopCheck.status,msg}]});
check('MC11','The provider said the invitation was stopped, but it then sent a later acceptance.','A confirmation newer than the recorded stop evidence requires a further provider check.',f=>{f.link();const r=f.queue();f.send(r,'unknown');f.opt();f.confirm(r);assert.equal(r.vendorCheckRequired,true);f.send(r,'submitted',h(5));const tasks=f.db.tasks.filter(q=>q.sourceId===r.id&&q.status==='open'),held=r.vendorCheckRequired,record=r.previousStopChecks[0];f.confirm(r,h(6));return [held&&tasks.length===1&&record.checkedAt===h(4)&&!r.vendorCheckRequired&&tasks[0].status==='completed'&&f.c.reviewOptOut,{status:r.status,confirmation:record.checkedAt,laterUpdate:r.resultAt,verificationReopened:held,followupClosedAt:r.stopCheck.checkedAt,customerOptedOut:f.c.reviewOptOut}]});
check('MC12','We already requested feedback on this order yesterday.','Duplicate review requests are blocked.',f=>{f.link();const r=f.queue();f.send(r);const msg=denied(()=>f.queue('product',h(3)));return [!!msg&&f.db.v7.reviews.length===1,{msg}]});
check('MC13','My order is exactly 60 days old during restricted access.','Allow verification at day 60, hold after the boundary.',f=>{f.o.createdAt=clock(-60*DAY);f.link();shop.refreshShopify(f.db,f.root,'uk','history-limited',at);const r=f.queue(),msg=denied(()=>f.send(r,'submitted',clock(1)));return [!!msg&&!r.submittedAt,{msg}]});
check('MC14','I want to verify an 8 litre filter after returning a tap.','A refund explicitly for a different product on the same order should not suppress the unrelated verified product.',f=>{f.link();f.db.tickets.push({...f.t,id:'M-UNRELATED'});f.db.refunds.push({id:'R-LINK',ticketId:'M-UNRELATED',paid:25,affectedProduct:{productId:'SKU-4'},status:'Approved',attempts:[]});const ok=rev.reviewEligibility(f.db,f.t.id,f.cs,'product',at);return [ok.eligible,{reason:ok.reason}]});
check('MC15','I received a replacement but the two parcels and waiver quantities overlap.','Effective collection waiver cannot exceed original ordered remainder.',()=>{
 let checks=0;for(let expected=1;expected<=30;expected++)for(let received=0;received<=expected;received++)for(let approved=0;approved<=expected;approved++){
 const ret={id:'R',requestId:'Q',items:[{lineId:'L',productId:'P',expected,received}]};ret.waivers=[{actorId:'U4',status:'Approved',decidedAt:at,scope:waiver.returnScope(ret),lines:[{lineId:'L',quantity:approved}]}];
 const x=waiver.returnBalance(ret)[0];assert.equal(x.waived,Math.min(expected-received,approved));assert.equal(x.remaining,Math.max(expected-received-approved,0));checks++}
 return [true,{checks}]
});
check('MC16','Can you confirm my exact refund amount to the penny?','For 5,000 varied payments, balance always equals goods plus shipping less paid and pending. Failed payments have no effect.',()=>{
 let checks=0;for(let n=1;n<=5000;n++){const g=n*83,s=n*9,a=n*23,b=n*17;const r={goods:g/100,shipping:s/100,attempts:[{amount:a/100,result:'Succeeded'},{amount:b/100,result:n%2?'Pending':'Outcome unknown'},{amount:1,result:'Failed'}]};const x=fin.refundBalance(r);assert.equal(x.available,(g+s-a-b)/100);assert.equal(x.paid,a/100);assert.equal(x.reserved,b/100);checks++}
 return [true,{checks}]
});
check('MC17','I entered fractions of pennies, negative values and a large amount by mistake.','Reject malformed values and amounts above the demo limit. Retain exact cents at the maximum.',()=>{const bad=['','invalid','-0.01','1.005','1e-2','100000000.01','Infinity','1,000.00'];const rejected=bad.filter(x=>denied(()=>fin.cents(x))).length;return [rejected===bad.length&&fin.cents('100000000.00')===10000000000,{rejected}]});

writeFileSync(new URL('../evidence/money-logic.json',import.meta.url),JSON.stringify(rows,null,2));process.exit(rows.some(r=>r.result==='INCONCLUSIVE')?2:0);

