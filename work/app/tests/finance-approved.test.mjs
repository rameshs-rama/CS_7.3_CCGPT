import assert from 'node:assert/strict';


import test from 'node:test';
const base=new URL('../dist/',import.meta.url).href;
const dep=name=>import(base+name+'.js');
const {seed}=await dep('data'),{initialiseCatalog}=await dep('catalog'),{TaskBook,initialiseOperations}=await dep('operations'),{prepareV7}=await dep('v7-bootstrap'),{initAIAccess}=await dep('access-v7'),{initEmail}=await dep('email-v7'),{initialiseQuestions,recordQuestions,prepareQuestions}=await dep('questions');
const fin=await dep('finance-ledger'),dis=await dep('disputes'),shop=await dep('shopify-v7'),rev=await dep('reviews-v7'),{resolutionIssue}=await dep('replacements'),{taskOwnerEligible}=await dep('workflow-access');
const at='2026-12-23T10:00:00.000Z',time=h=>new Date(Date.parse(at)+h*3600000).toISOString();
function fixture(){
 const db=seed(); initialiseCatalog(db); initialiseOperations(db,at); prepareV7(db,at);initialiseQuestions(db);fin.initialiseFinance(db);dis.initialiseDisputes(db);initAIAccess(db);shop.initShopify(db,at);rev.initReviews(db,at);initEmail(db,at);
 const u=id=>db.users.find(x=>x.id===id),admin=u('U1'),cs=u('U2'),cm=u('U4'),head=u('U5'),logistics=u('U6'),finance=u('U7'),dev=db.users.find(x=>x.roles.includes('developer'));
 const t={...db.tickets.find(t=>t.id==='DEMO-104'),id:'UAT-41',order:'#1001',productId:'SKU-1',status:'In progress',version:1,events:[],shopifyLink:null,shopifyHistory:[],workerId:'U2',worker:'Rithika',categoryId:'CAT-1',resolvedAt:null,email:undefined}; db.tickets.push(t);
 const customer=db.customers.find(c=>c.id===t.customerId);
 const order=db.v7.orders.find(x=>x.id==='shopify-demo-uk-1001'),options={storeId:'uk',orderId:order.id,lineId:order.lines[0].id,customerId:t.customerId,sourceVersion:order.version,confirmed:true,identityConfirmed:true,productConfirmed:true};
 const link=(extra={},user=cs)=>shop.linkShopifyOrder(db,t.id,user,{baseVersion:t.version,...options,...extra},at);
 const request=(extra={},user=cs)=>fin.requestRefund(db,user,{ticketId:t.id,currency:'GBP',goods:'27.39',shipping:'1.41',reason:'Customer returned loose tap',evidence:'Receipt A. Warehouse inspected.',approverId:cm.id,at,...extra});
 const decide=(r,decision='Approve',user=cm,extra={})=>{if(!fin.refundLimit(db,r)&&r.status==='Pending decision')fin.verifyRefundSource(db,r,finance,{goods:100,shipping:10,proof:'Independent evidence',at});return fin.decideRefund(db,r,user,{decision,checkedBalance:true,note:'Reviewed order, invoice and return',decisionToken:fin.refundDecisionToken(r),at,...extra})};
 const pay=(r,amount='28.80',reference='PROV1',result='Succeeded',user=finance)=>fin.recordRefundAttempt(db,r,user,{amount,reference,result,proof:'Provider dashboard',at});
 const revise=(r,extra={})=>fin.reviseRefund(db,r,cs,{goods:'29.39',shipping:'1.41',baseVersion:r.version,approverId:head.id,reason:'Additional item',evidence:'Invoice B',at,...extra});
 const create=(extra={},user=finance)=>dis.createDispute(db,user,{ticketId:t.id,externalReference:'UK-2201',provider:'Shopify Payments',providerDeadline:time(60),ownerId:finance.id,nextCheck:time(12),notes:'Customer claims shipment not received despite signed POD',proof:'Carrier receipt',at,...extra});
 const update=(d,result='Evidence actually submitted',extra={},user=finance)=>dis.updateDispute(db,d.id,user,{expectedVersion:d.version,result,proof:'Merchant confirmation',notes:'Shopify message',nextCheck:time(28),at:time(4),...extra});
 const resolveTicket=()=>{t.status='Resolved';t.resolvedAt=at;};
 const queue=(type='store',user=cs,extra={})=>rev.queueReview(db,t.id,user,{baseVersion:t.version,type,storeId:'uk',...extra},at);
 const optOut=(flag=true)=>rev.recordReviewPreference(db,t.id,cs,{baseVersion:customer.reviewPreferenceVersion||0,customerVersion:customer.version||0,reviewOptOut:flag,reason:'Customer asked to stop invitations'},time(1));
 const outcome=(r,s,h=2)=>rev.simulateReviewResult(db,r.id,cs,s,time(h));
 const taskBook=(actor=finance,h=0)=>new TaskBook(db,{clock:()=>time(h),actor:()=>actor});
 return {db,t,cs,cm,finance,head,logistics,dev,admin,customer,order,link,request,decide,pay,revise,create,update,resolveTicket,queue,optOut,outcome,taskBook};
}

function check(name,fn){test('V7.2 approved '+name,()=>fn(fixture()));}
const throws=assert.throws,eq=assert.equal;
check('BR03 outage stores proof and protects the original identity, then reconciles once',f=>{
 f.link();const r=f.request();f.decide(r);const a=f.pay(r,10,'UK-P','Pending');shop.refreshShopify(f.db,f.admin,'uk','unavailable',time(1));
 const update=(opts={},u=f.finance)=>fin.updateRefundAttempt(f.db,r,a,u,{proof:'Original receipt',at:time(2),result:'Succeeded',...opts});
 throws(()=>update({amount:40}));throws(()=>update({reference:'OTHER'}));throws(()=>update({},f.cs));throws(()=>update({occurredAt:time(3)}));update();
 eq(a.reconciliationEvidence[0].reference,'UK-P');eq(a.reconciliationEvidence[0].amount,10);eq(fin.refundBalance(r).reserved,10);eq(r.paid,0);
 shop.refreshShopify(f.db,f.admin,'uk','ready',time(3));throws(()=>update({result:'Failed',at:time(4)}),/contradictory/);update({at:time(5)});eq(r.paid,10);throws(()=>update());eq(r.paid,10);
});
function ret(f){const q=f.db.requests.find(q=>q.id==='AR-104'),t=f.db.tickets.find(x=>x.id===q.ticketId),parcel=f.db.returns.find(x=>x.requestId===q.id);return {t,q,parcel,args:{ticketId:t.id,requestId:q.id}}}
check('BR04 label alone cannot qualify as proof. Entitlement requires due date and independent approval',f=>{
 const {args,parcel}=ret(f),route={...args,route:'Earlier entitlement',basis:'Verified dispatch proof',routeProof:'Tap x1 and filter x1. Acceptance scan from carrier.'};
 throws(()=>f.request(route));throws(()=>f.request({...route,dueBy:time(3),basis:'Label created'}));
 const r=f.request({...route,dueBy:time(3)});throws(()=>f.decide(r),/Explicit/);f.decide(r,'Approve',f.cm,{earlyApproved:true});f.pay(r);eq(r.paid,28.8);eq(r.release.dueBy,time(3));eq(parcel.items[0].received,0);
});
check('BR04 partial payment checks physical quantity and leaves unrelated items outstanding',f=>{
 const {args,parcel}=ret(f);parcel.items.forEach((x,i)=>x.lineId='L'+i);parcel.items[0].received=1;parcel.condition='Inspected — acceptable';
 const route={...args,route:'Inspected items only',lineId:'L0',quantity:1};throws(()=>f.request({...route,quantity:2}));throws(()=>f.request({...route,lineId:'L1'}));
 const r=f.request(route);f.decide(r);parcel.hold=true;throws(()=>f.pay(r));parcel.hold=false;f.pay(r);eq(parcel.items[1].received,0);eq(r.release.quantity,1);
});
check('BR04 collection waiver cannot settle an allocation. Independent early payment authorisation is separate',f=>{
 const {args,parcel}=ret(f);parcel.waivers=[{status:'Approved'}];const r=f.request(args);f.decide(r);throws(()=>f.pay(r));f.revise(r,{goods:r.goods,shipping:r.shipping,route:'Discretionary early refund',routeProof:'Broken tap and damaged body, one of each. Photos checked.'});throws(()=>f.decide(r));f.decide(r,'Approve',f.head,{earlyApproved:true});f.pay(r);eq(r.paid,28.8);eq(parcel.items[0].received,0);
});
check('BR05 cross-ticket payment hold and partial bank reimbursement settle without a second payment',f=>{
 f.link();const r=f.request();f.decide(r);const t={...f.t,id:'OTHER',order:'1001'};f.db.tickets.push(t);const d=f.create({ticketId:t.id});throws(()=>f.pay(r),/hold/);
 f.update(d,'Provider confirmed closed',{settlement:'Customer credited',bankCredit:20});throws(()=>f.pay(r),/credit/);
 const apply=(amt=20)=>fin.applyBankCredit(f.db,r,f.finance,{amount:amt,disputeId:d.id,proof:'Bank settlement',at:time(8)});
 throws(()=>apply(25));apply();throws(()=>apply());eq(fin.refundBalance(r).available,8.8);f.pay(r,8.8);eq(r.paid,28.8);eq(fin.refundLimit(f.db,r).remaining,133.2);
});
check('BR05 bank inquiry blocks new money but never suppresses prior settlement evidence',f=>{
 const r=f.request();f.decide(r);const a=f.pay(r,10,'PAID','Pending');const d=f.create({kind:'Inquiry'});fin.updateRefundAttempt(f.db,r,a,f.finance,{proof:'External settlement',result:'Succeeded',at:time(1)});eq(r.paid,10);throws(()=>f.pay(r,2,'OTHER'),/hold/);f.update(d,'Provider confirmed closed',{settlement:'No bank credit'});f.pay(r,2,'OTHER');eq(r.paid,12);
});
check('BR06 Super Admin and manager cannot self-approve requests or revisions',f=>{
 const r=f.request({},f.admin);throws(()=>f.decide(r,'Approve',f.admin),/Self-approval/);f.decide(r);
 fin.reviseRefund(f.db,r,f.cm,{goods:27,shipping:0,reason:'Actuals',evidence:'Corrected invoice',approverId:f.head.id,at});throws(()=>f.decide(r),/Self-approval/);f.decide(r,'Approve',f.head);
});
check('BR07 one pending amount deducted once, item limits and changed provider balance respected',f=>{
 f.link();const s=f.order.paymentBalance;Object.assign(s,{goods:100,shipping:0,remaining:80});const r=f.request({goods:75,shipping:0});f.decide(r);f.pay(r,15,'P-15','Pending');eq(fin.refundLimit(f.db,r).remaining,65);s.remaining=65;s.reflectedReferences=['P-15'];eq(fin.refundLimit(f.db,r).remaining,65);
 fin.updateRefundAttempt(f.db,r,r.attempt,f.finance,{result:'Succeeded',proof:'Verified',at:time(1)});s.remaining=50;throws(()=>f.pay(r,60,'EXTRA'),/balance/);s.remaining=65;s.lineLimits[0].amount=70;throws(()=>f.pay(r,60,'EXTRA'),/item/);
});
check('BR07 missing source requires an independently checked ceiling and cannot approve excess',f=>{
 const r=f.request();const decide=(u=f.cm,checkedBalance=true)=>fin.decideRefund(f.db,r,u,{decision:'Approve',checkedBalance,note:'Checked',at,decisionToken:fin.refundDecisionToken(r)});throws(()=>decide(),/Finance must/);
 fin.verifyRefundSource(f.db,r,f.finance,{goods:100,shipping:10,proof:'Verified invoice and prior credits',at});throws(()=>decide(f.cm,false));decide();
});
check('BR08 lock Shopify after confirmation and preserve deadline and first submission on duplicate event',f=>{
 const d=f.create();f.update(d,'Evidence actually submitted',{eventId:'E1'});const first=d.submittedAt;f.update(d,'Evidence actually submitted',{eventId:'E1',at:time(5)});throws(()=>f.update(d,'Evidence actually submitted',{eventId:'E2',at:time(6),allowRevision:true}));eq(d.submittedAt,first);eq(d.providerDeadline,time(60));eq(d.submissionIds.length,1);
});
check('BR08 external bank revisions preserve first submission and last accepted version',f=>{
 const d=f.create({provider:'Other'});f.update(d,'Evidence actually submitted',{eventId:'E1'});const first=d.submittedAt;f.update(d,'Evidence actually submitted',{eventId:'E2',at:time(6),allowRevision:true});eq(first,d.submittedAt);eq(Date.parse(d.latestSubmissionAt),Date.parse(time(6)));eq(d.submissionIds.length,2);
});

const service=await dep('service-identity');
function verifiedReturn(f,{key='Q-73',ticket=f.t,sku='SKU-4',qty=1,received=qty}={}){
 const item={lineId:key+'-A',name:sku,expected:qty,productId:sku};
 const q={kind:'Return',id:key,status:'Approved',ticketId:ticket.id,revision:1,final:true,itemLines:[item],orderSnapshot:service.serviceIdentity(f.db,ticket)};
 const parcel={requestId:q.id,ticketId:q.ticketId,id:'R-'+q.id,items:[{...item,received}],condition:received?'Inspected — acceptable':''};
 f.db.requests.push(q);f.db.returns.push(parcel);
 return {q,parcel,route:{requestId:q.id,route:'Inspected items only',lineId:item.lineId,quantity:1,shipping:0,goods:25}};
}
test('V73 inspected quantity ceiling tracks the tap and never borrows from the filter',()=>{
 for(const [amount,blocked] of [[12.50,false],[12.51,true],[25,true]]){
  const f=fixture();f.order.lines[1].quantity=2;f.link();
  const {route}=verifiedReturn(f,{qty:2,received:1}),r=f.request({...route,goods:amount});
  eq(r.release.lines.length,1);eq(r.release.lines[0].lineId,f.order.lines[1].id);
  if(blocked){throws(()=>f.decide(r),/selected item/);eq(r.status,'Pending decision')}
  else{f.decide(r);f.pay(r,amount);eq(r.paid,12.5)}
 }
});
test('V73 standard and early linked return amounts stay within purchased lines',()=>{
 for(const route of ['Standard','Earlier entitlement','Discretionary early refund']){
  const f=fixture();f.link();const {q}=verifiedReturn(f);
  const r=f.request({requestId:q.id,route,basis:'Verified receipt',routeProof:'Original tap',dueBy:time(5),goods:25.01});
  throws(()=>f.decide(r,'Approve',f.cm,{earlyApproved:true}),/selected item/);eq(r.final,false);
 }
});
test('V73 missing, ambiguous or stale payment line holds both approval and payment',()=>{
 const f=fixture();f.link();const {route}=verifiedReturn(f);
 f.order.lines.push({...f.order.lines[1],id:'TAP-OTHER'});throws(()=>f.request(route),/verified purchase line/);
 f.order.lines.pop();const r=f.request(route);f.decide(r);f.order.paymentBalance.lineLimits.pop();
 throws(()=>f.pay(r,25),/selected item/);eq(r.attempts.length,0);
});
test('V73 previous quantities count across aliases, pending revisions retain the approved obligation',()=>{
 const f=fixture();f.link();const q=verifiedReturn(f).q;
 const next={...q,id:'NEXT',status:'Pending decision',previousId:q.id};
 const extra={...q,id:'OTHER',status:'Pending decision'};
 eq(service.returnQuantityIssue(f.db,next),'');
 assert.match(service.returnQuantityIssue(f.db,extra),/already authorised 1/);
 q.supersededBy=next.id;f.db.requests.push(next);assert.match(service.returnQuantityIssue(f.db,extra),/already authorised 1/);
 next.status='Approved';assert.match(service.returnQuantityIssue(f.db,extra),/already authorised 1/);
 const manual={...f.t,id:'MANUAL',order:'1001',shopifyLink:null};f.db.tickets.push(manual);
 assert.match(service.returnQuantityIssue(f.db,{...extra,ticketId:manual.id}),/Verify the Shopify/);
});
test('V73 finance rechecks the original RMA if it opens after approval on another ticket',()=>{
 const f=fixture();f.link();const r=f.request();f.decide(r);
 const other={...f.t,id:'SHARED',order:'1001'};f.db.tickets.push(other);
 const {parcel}=verifiedReturn(f,{ticket:other,sku:'SKU-1',received:0});
 throws(()=>f.pay(r),/outstanding return/);eq(r.paid,0);
 parcel.items[0].received=1;parcel.condition='Inspected — acceptable';f.pay(r);eq(r.paid,28.8);
});
test('V73 an unrelated shipping-only adjustment does not waive the outstanding goods',()=>{
 const f=fixture();f.link();
 const other={...f.t,id:'SHARED',order:'1001'};f.db.tickets.push(other);
 const {parcel}=verifiedReturn(f,{ticket:other,sku:'SKU-1',received:0});
 const r=f.request({goods:0,shipping:5,reason:'Late delivery fee',evidence:'Delivery invoice'});f.decide(r);f.pay(r,5);
 eq(r.paid,5);eq(parcel.items[0].received,0);
});
test('V73 cumulative credits cannot exceed captures, earlier credits are never counted twice',()=>{
 const f=fixture();f.link();const r=f.request();f.decide(r);const d=f.create();
 const close=(d,n,cur='GBP')=>f.update(d,'Provider confirmed closed',{settlement:'Customer credited',bankCredit:n,currency:cur});
 throws(()=>close(d,21,'USD'),/Currency/);throws(()=>close(d,162.01),/captured amount/);
 close(d,20);eq(d.currency,'GBP');eq(d.capturedAmount,162);
 fin.applyBankCredit(f.db,r,f.finance,{amount:20,disputeId:d.id,proof:'Provider receipt',at:time(5)});
 const next=f.create({externalReference:'UK-2202'});throws(()=>close(next,142.01),/captured amount/);
 close(next,142);eq(next.bankCredit,142);eq(d.providerPaymentId,next.providerPaymentId);
});
test('V73 a manual credit requires capture amount plus currency and cannot settle after an order change',()=>{
 const f=fixture(),d=f.create(),close=extra=>f.update(d,'Provider confirmed closed',{settlement:'Customer credited',bankCredit:25,...extra});
 throws(()=>close({}),/Currency/);throws(()=>close({currency:'GBP'}),/captured amount/);
 close({currency:'GBP',capturedAmount:112});eq(d.capturedAmount,112);
 throws(()=>f.request({currency:'USD'}),/currency/);
 f.t.order='OTHER';const r=f.request();f.decide(r);eq(fin.openBankCredits(f.db,r).length,0);
 throws(()=>fin.applyBankCredit(f.db,r,f.finance,{amount:25,disputeId:d.id,proof:'Prior order',at:time(8)}),/outstanding credit/);eq(r.paid,0);
});
test('V73 repeated customer and payment alias preserve market and provider identity',()=>{
 const f=fixture();f.link();const d=f.create(),r=f.request();
 const expected={...r,order:'1001'};
 assert(fin.samePayment(f.db,d,expected));
 assert(!fin.samePayment(f.db,d,{...expected,country:'United States'}));
 assert(!fin.samePayment(f.db,d,{...expected,sourceOrder:{...r.sourceOrder,orderId:'FOREIGN'}}));
 assert(!fin.samePayment(f.db,d,{...expected,sourceOrder:{...r.sourceOrder,storeId:'us'}}));
});
test('V73 future and pre-attempt events are rejected atomically, records preserve IST event and entry times',()=>{
 const f=fixture();f.link();const r=f.request();f.decide(r);
 const first=()=>fin.recordRefundAttempt(f.db,r,f.finance,{amount:5,reference:'BAD',proof:'Future',result:'Succeeded',occurredAt:time(1),at});
 throws(first,/event|actual confirmation/);eq(r.attempts.length,0);
 const a=f.pay(r,5,'PENDING','Pending'),before=structuredClone(a);
 const update=occurredAt=>fin.updateRefundAttempt(f.db,r,a,f.finance,{occurredAt,result:'Succeeded',proof:'Receipt',at:time(2)});
 for(const invalid of [time(3),time(-.00001),'wrong time'])throws(()=>update(invalid),/actual confirmation/);
 assert.deepEqual(a,before);eq(r.paid,0);
 update('2026-12-23T16:30');eq(Date.parse(a.occurredAt),Date.parse(time(1)));eq(a.recordedAt,time(2));eq(a.history.at(-1).occurredAt,a.occurredAt);eq(r.paid,5);
});
test('V73 same amount retry requires independent original evidence for imported refunds and history survives rejection',()=>{
 const f=fixture(),r=f.db.refunds.find(x=>x.id==='RF-410');
 fin.updateRefundAttempt(f.db,r,r.attempt,f.finance,{proof:'Provider failed',result:'Failed',at});
 const prior=structuredClone(r.attempts);f.revise(r,{goods:r.goods,shipping:r.shipping});
 const decide=decision=>fin.decideRefund(f.db,r,f.head,{decision,note:'Original promise',decisionToken:fin.refundDecisionToken(r),at});
 throws(()=>decide('Approve'),/Finance must/);
 fin.verifyRefundSource(f.db,r,f.finance,{goods:120,shipping:12,proof:'Receipt',at});
 throws(()=>decide('Approve'),/manager must/);decide('Reject');
 assert.deepEqual(r.attempts,prior);eq(r.paid,60);eq(r.final,true);eq(fin.refundSource(f.db,r),null);
});
