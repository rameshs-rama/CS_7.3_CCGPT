import assert from 'node:assert/strict';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import fs from 'node:fs';
const base=pathToFileURL(resolve(process.argv[2] || process.cwd(),'dist')).href+'/';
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
const rows=[];
function check(id,description,body){try{const value=body(fixture());rows.push({id,description,result:'PASS',value})}catch(e){rows.push({id,description,result:'FAIL',detail:e.message,where:e.stack.split('\n').find(s=>s.includes('commerce-'))?.split('/').pop()})}}
const eq=assert.equal,throws=assert.throws;

function observe(id,description,body){try{const value=body(fixture());rows.push({id,description,result:'OBSERVE',value})}catch(e){rows.push({id,description,result:'OBSERVE',value:e.message})}}
check('S01','Mismatched UK SKU cannot silently validate and create unrelated product invitation',f=>{
 try{f.link({lineId:f.order.lines[1].id})}catch(e){assert.match(e.message,/product|line|item|SKU/i);return}f.resolveTicket();const ok=shop.verifiedShopifyContext(f.db,f.t).valid;
 const eligible=rev.reviewEligibility(f.db,f.t.id,f.cs,'product');
 if(ok&&eligible.eligible){const item=f.queue('product');throw Error('Ticket '+f.t.productId+' and Shopify '+f.t.shopifyLink.portalProductId+' verified and '+item.productHandle+' queued');}
});
check('D01','Dispute owner and next reminder survive reassignment and a subsequent evidence update',f=>{
 const d=f.create(),b=f.taskBook(),task=b.open(f.t.id)[0]; assert(taskOwnerEligible(f.db,f.admin,task));b.revise(task,{ownerId:f.admin.id,dueAt:task.dueAt,reason:'Vijaykumar away; handed over to Ramesh'});
 const owner=[d.owner,d.ownerId,task.ownerId,task.remindAt,d.nextCheck]; f.update(d,'Evidence actually submitted',{},f.admin);
 const next=b.open(f.t.id)[0];if(next.ownerId!==f.admin.id||owner[1]!==f.admin.id||Date.parse(owner[3])!==Date.parse(owner[4]))throw Error('Post-handoff name/ownerId/task owner/reminder/nextCheck='+JSON.stringify(owner)+'; provider-result reassigned to '+next.ownerId);
});
check('F01','Rejected amendment must show evidence and reason corresponding to original approved amount',f=>{
 const r=f.request();f.decide(r);const before=[r.goods,r.reason,r.evidence,r.approverId]; f.revise(r);f.decide(r,'Reject',f.head);
 assert.deepEqual([r.goods,r.reason,r.evidence,r.approverId],before);
});
check('R01','Provider opt-out check survives reconciliation and closes only with evidence',f=>{
 f.resolveTicket();const r=f.queue();f.outcome(r,'unknown',0.5);f.optOut();assert(r.vendorCheckRequired);f.outcome(r,'submitted');
 assert(r.vendorCheckRequired&&f.customer.reviewOptOut);eq(r.stopCheck.status,'Open');
 const task=f.db.tasks.find(t=>t.id===r.stopCheck.taskId);eq(task.status,'open');
 f.outcome(r,'submitted');eq(f.db.tasks.filter(t=>t.sourceId===r.id).length,1);
 rev.recordStopCheck(f.db,r.id,f.cs,{taskId:task.id,ownerId:task.ownerId,outcome:rev.STOP_RESULTS[0],evidence:'Demo queue empty and reminders disabled',confirmed:true},time(3));
 eq(r.vendorCheckRequired,false);eq(r.stopCheck.status,'Confirmed');eq(task.status,'completed');assert(f.customer.reviewOptOut);
 return {optedOut:f.customer.reviewOptOut,stopCheck:r.stopCheck.status,task:task.status};
});
check('F02','Approved amount for one unallocated refund must not independently clear two unrelated promised service refunds',f=>{
 const r=f.request();f.decide(r);f.pay(r);const a=[1,2].map(i=>({id:'R-'+i,ticketId:f.t.id,revision:1,kind:'Return',status:'Approved',final:true,refundTreatment:'Refund required'})); f.db.requests.push(...a);for(const q of a){q.confirmation={requestId:q.id,revision:1};f.db.returns.push({id:'RECEIVED-'+q.id,requestId:q.id,ticketId:f.t.id,condition:'Inspected \u2014 acceptable',items:[{expected:1,received:1,productId:q.id==='R-1'?'SKU-1':'SKU-4'}]});}
 assert(resolutionIssue(f.db,f.t.id,[])&&(a.some(q=>fin.refundRequirementIssue(f.db,q))||fin.refundResolutionIssue(f.db,f.t.id)),'Both independent refunds linked to same unallocated payment; no Finance block');
});
check('F03','A shared ledger acquiring its first Shopify ID from ticket B keeps fully paid manual allocation A valid',f=>{
 const a=f.request();f.decide(a);f.pay(a);eq(fin.refundScopeIssue(f.db,a),'');
 const next={...structuredClone(f.t),id:'UAT-42',order:'1001'};f.db.tickets.push(next);
 const service={id:'NEW-SERVICE',ticketId:next.id,kind:'Return',revision:1,status:'Approved',final:true};f.db.requests.push(service);
 shop.linkShopifyOrder(f.db,next.id,f.cs,{baseVersion:next.version,sourceVersion:1,storeId:'uk',orderId:f.order.id,lineId:f.order.lines[0].id,customerId:next.customerId,confirmed:true,identityConfirmed:true,productConfirmed:true},at);
 const b=f.request({ticketId:next.id,requestId:service.id,ledgerId:a.ledgerId,ledgerVersion:fin.refundOrderBalance(f.db,a).version,goods:'1.00',shipping:0});f.decide(b,'Reject');
 const issue=fin.refundScopeIssue(f.db,a);assert(!issue,'A becomes invalid after B request and rejection: '+issue);
});
check('F04','Reconciliation during a Shopify outage',f=>{
 f.link(); const a=f.request();f.decide(a); const attempt=f.pay(a,'28.80','A-PEND','Pending');shop.refreshShopify(f.db,f.admin,'uk','unavailable',time(1));
 throws(()=>f.pay(a,'1.00','A2'));fin.updateRefundAttempt(f.db,a,attempt,f.finance,{result:'Succeeded',proof:'Bank confirmed settlement',at:time(2)});eq(fin.refundBalance(a).paid,0);eq(fin.refundBalance(a).reserved,28.80);eq(attempt.reconciliationEvidence.length,1);eq(attempt.awaitingVerification,true);
 shop.refreshShopify(f.db,f.admin,'uk','ready',time(3));fin.updateRefundAttempt(f.db,a,attempt,f.finance,{result:'Succeeded',proof:'Provider matched original payment',at:time(4)});eq(fin.refundBalance(a).paid,28.80);eq(attempt.awaitingVerification,false);throws(()=>fin.updateRefundAttempt(f.db,a,attempt,f.finance,{result:'Succeeded',proof:'Duplicate',at:time(5)}));
});
check('S02','120-day UK order becomes history-only when store access is limited to 60 days',f=>{
 const order=f.db.v7.orders.find(o=>o.name==='#0900'); f.t.productId='SKU-2';f.t.order=order.name;f.link({lineId:order.lines[0].id,orderId:order.id}); f.resolveTicket();
 shop.refreshShopify(f.db,f.admin,'uk','history-limited',time(1));eq(shop.searchShopify(f.db,f.cs,'#0900','uk').rows.length,0);
 const eligible=rev.reviewEligibility(f.db,f.t.id,f.cs,'product');eq(eligible.eligible,false);assert.match(eligible.reason,/history/);assert.throws(()=>f.queue('product'),/history/);
 eq(f.t.shopifyLink.orderId,order.id);eq(f.t.status,'Resolved');
 shop.refreshShopify(f.db,f.admin,'uk','history-all',time(2));assert(rev.reviewEligibility(f.db,f.t.id,f.cs,'product').eligible);
 return {orderAgeDays:120,shopifyHistoryDays:60,eligibleForProductReview:eligible.eligible,eligibleAfterRestore:true};
});
check('F05','Custom cash amounts parse to exact minor units over 1,000 varied values including £0.01',f=>{
 for(let i=1;i<=1000;i++){const n=i*7417%1000000+1;eq(fin.cents((n/100).toFixed(2)),n);}
 eq(fin.cents('100000000.00'),10000000000);
 for(const bad of [null,'-0.01','1,00','1.005','100000000.01','1e2','0.123','NaN','Infinity','1p'])throws(()=>fin.cents(bad));
});
check('F06','Partial £11.59 + £17.21 pending; release after failure, retry once, exactly £28.80 paid',f=>{
 const a=f.request();f.decide(a);f.pay(a,11.59);const x=f.pay(a,17.21,'PROV2','Outcome unknown');
 assert.deepEqual(fin.refundBalance(a),{total:28.8,paid:11.59,reserved:17.21,available:0});
 throws(()=>f.pay(a,.01,'NEW'));throws(()=>f.revise(a));assert(fin.refundResolutionIssue(f.db,f.t.id));
 fin.updateRefundAttempt(f.db,a,x,f.finance,{result:'Failed',proof:'Payment rejected',at:time(1)});eq(fin.refundOrderBalance(f.db,a).available,17.21);
 throws(()=>f.pay(a,'17.22','NEW'));throws(()=>f.pay(a,'17.21','PROV2'));f.pay(a,'17.21','NEW');
 eq(fin.refundOrderBalance(f.db,a).paid,28.8);eq(fin.refundResolutionIssue(f.db,f.t.id),'');
});
check('F07','GBP binding, order currency lock, unsupported precision, zero and overflow',f=>{
 f.link();for(const currency of ['USD','EUR','INR','gb',''])throws(()=>f.request({currency}));
 for(const goods of ['-1.00','0.123','0','100000000.01'])throws(()=>f.request({goods,shipping:0}));
 const r=f.request({currency:'gbp',goods:0,shipping:0.01});f.decide(r);f.pay(r,'0.01');eq(fin.refundOrderBalance(f.db,r).paid,0.01);
});
check('F08','Manager requests information, stale decision blocked and Finance-only settlement',f=>{
 const r=f.request();const token=fin.refundDecisionToken(r);
 for(const u of [f.cs,f.finance,f.logistics,f.dev])throws(()=>f.decide(r,'Approve',u));
 f.decide(r,'Need information');throws(()=>f.pay(r));fin.answerRefund(f.db,r,f.cs,{note:'Customer sent invoice A',at});
 throws(()=>f.decide(r,'Approve',f.cm,{decisionToken:token}));f.decide(r);
 for(const u of [f.cs,f.cm,f.head,f.logistics,f.dev])throws(()=>f.pay(r,28.80,'TRY','Succeeded',u));
 f.pay(r);throws(()=>f.pay(r,0.01,'NEXT'));eq(fin.refundBalance(r).paid,28.80);
});
check('F09','Verified order reference variants share a single cap, attempts and customer IDs remain distinct',f=>{
 f.link();const a=f.request();f.decide(a);f.pay(a,10);
 const sibling={...structuredClone(f.t),id:'UAT-42',order:'1001'};f.db.tickets.push(sibling);
 const q={id:'SIBLING-RMA',revision:1,status:'Approved',final:true,kind:'Return',ticketId:sibling.id};f.db.requests.push(q);f.db.returns.push({id:'RMA-S',requestId:q.id,ticketId:sibling.id,items:[{expected:1,received:1}],condition:'Inspected — acceptable'});
 const inScope={ticketId:sibling.id,requestId:q.id,goods:4.25,shipping:0};
 throws(()=>f.request(inScope));const b=f.request({...inScope,ledgerId:a.ledgerId,ledgerVersion:fin.refundOrderBalance(f.db,a).version});
 eq(b.proposedOrderCap,33.05);throws(()=>f.pay(a,1,'EXTRA'));f.decide(b);f.pay(b,4.25,'SIBLING');f.pay(a,18.80,'BALANCE');
 const totals=fin.refundOrderBalance(f.db,b);eq(totals.allocations,2);eq(totals.paid,33.05);eq(totals.available,0);
});
check('F10','Completed attempt cannot be overwritten, duplicated or moved between unrelated records',f=>{
 const a=f.request();f.decide(a);const x=f.pay(a);throws(()=>fin.updateRefundAttempt(f.db,a,x,f.finance,{result:'Failed',at,proof:'New info'}));throws(()=>fin.updateRefundAttempt(f.db,a,{...x},f.finance,{result:'Failed',at,proof:'New info'}));
 const copy=fin.refundExportRows(f.db,[a])[0];copy.attempts[0].amount=1;eq(fin.refundBalance(a).paid,28.8);
});
check('F11','Partial already paid, proposed reduction below paid rejected; amended total cannot be paid before approval',f=>{
 const r=f.request();f.decide(r);f.pay(r,'9.85');throws(()=>f.revise(r,{goods:9.84,shipping:0}));f.revise(r,{goods:10.25,shipping:0});throws(()=>f.pay(r,.4,'X'));f.decide(r,'Approve',f.head);f.pay(r,.4,'X');eq(fin.refundOrderBalance(f.db,r).paid,10.25);
});
check('D02','Carrier dispute creation, draft, evidence, provider closure and customer notification',f=>{
 const d=f.create(),b=f.taskBook();const draft=f.update(d,'Evidence pack draft');
 eq(draft.submitted,false);assert(dis.disputeResolutionIssue(f.db,f.t.id));eq(b.open(f.t.id).length,1);
 f.update(d,'Evidence actually submitted',{at:time(5)});eq(d.submitted,true);eq(b.open(f.t.id)[0].step,'provider-result');assert(resolutionIssue(f.db,f.t.id,[]));
 f.update(d,'Provider confirmed closed',{settlement:'No bank credit',at:time(7)});assert(dis.disputeResolutionIssue(f.db,f.t.id));eq(b.open(f.t.id)[0].step,'customer-update');
 throws(()=>dis.recordDisputeCustomerNotice(f.db,d.id,f.finance,{at:time(9),evidence:'Refund notice'}));
 throws(()=>dis.recordDisputeCustomerNotice(f.db,d.id,f.cs,{at:time(9),occurredAt:time(6),evidence:'Early notice'}));
 dis.recordDisputeCustomerNotice(f.db,d.id,f.cs,{at:time(9),evidence:'Sent customer the bank decision by email'});
 eq(resolutionIssue(f.db,f.t.id,b.open(f.t.id)),'');eq(d.history.length,5);assert(d.history.every(x=>Object.isFrozen(x)));
});
check('D03','Duplicate references normalised per provider, evidence and market authority required',f=>{
 for(const u of [f.cs,f.cm,f.logistics,f.head,f.dev])throws(()=>f.create({},u));
 for(const row of [{ownerId:'U2'},{proof:'   '},{notes:'  '},{providerDeadline:''},{nextCheck:time(64)},{nextCheck:time(-1)}])throws(()=>f.create(row));
 const d=f.create();throws(()=>f.create({provider:' SHOPIFY PAYMENTS ',externalReference:'uk-2201'}));const e=f.create({provider:'PayPal'});assert(e.id!==d.id);
});
check('D04','Stale dispute draft, future evidence and invalid timing fail without state mutation',f=>{
 const d=f.create();const before=structuredClone(d);
 for(const row of [{expectedVersion:0},{proof:' '},{notes:''},{occurredAt:time(5)},{occurredAt:time(-3)},{nextCheck:time(3)}])throws(()=>f.update(d,'Evidence actually submitted',row));
 assert.deepEqual(d,before);
});
check('D05','Customer evidence recorded after deadline counts on-time only if actually submitted before deadline',f=>{
 const d=f.create();const task=f.taskBook(f.finance,61).open(f.t.id)[0];eq(task.firstMissedAt,time(60));
 f.update(d,'Evidence actually submitted',{at:time(62),occurredAt:time(58),nextCheck:time(75)});
 eq(task.firstMissedAt,null);eq(task.completedAt,time(58));eq(task.completionRecordedAt,time(62));
});
check('D06','Original submission timestamp after repeated outcome updates',f=>{
 const d=f.create();f.update(d);const first=d.submittedAt;
 const due=d.providerDeadline;f.update(d,'Evidence actually submitted',{at:time(18),proof:'Merchant confirmation',nextCheck:time(30)});eq(first,d.submittedAt);eq(d.providerDeadline,due);eq(d.submissionIds.length,1);eq(d.history.at(-1).action,'Duplicate confirmation ignored');
 return {originalOutcome:first,secondOutcome:d.submittedAt,savedHistoryRows:d.history.length};
});
check('S03','Duplicate #1001 from UK and US stays scoped and France outage is explicit',f=>{
 let result=shop.searchShopify(f.db,f.cs,'#1001');assert.deepEqual(result.rows.map(r=>r.storeId).sort(),['uk','us']);eq(result.errors[0].storeId,'fr');
 shop.refreshShopify(f.db,f.admin,'fr','ready',time(1));result=shop.searchShopify(f.db,f.cs,'#1001');eq(result.rows.length,3);eq(new Set(result.rows.map(r=>r.id)).size,3);
 eq(shop.searchShopify(f.db,f.cm,'#1001').rows.length,1);throws(()=>shop.searchShopify(f.db,f.cm,'#1001','us'));throws(()=>shop.searchShopify(f.db,f.dev,'#1001','uk'));
});
check('S04','Complete international phone, email alias and short-number avoidance',f=>{
 for(const v of ['+44 7700 900001','0044 7700900001','MAYA.DEMO@example.COM','mailto:maya.demo@example.com'])eq(shop.searchShopify(f.db,f.cs,v,'uk').rows.length,2);
 for(const v of ['900001','7700900001','example.com','maya'])eq(shop.searchShopify(f.db,f.cs,v,'uk').rows.length,0);
});
check('S05','Excluded item, guest contact, redacted customer and US history limits',f=>{
 for(const q of ['#1999','#0800'])eq(shop.searchShopify(f.db,f.cs,q).rows.length,0);
 eq(shop.searchShopify(f.db,f.cs,'#1004').rows[0].identityState,'Guest order'); eq(shop.searchShopify(f.db,f.cs,'#1003').rows[0].identityState,'Access limited');
});
check('S06','Wrong owner, obsolete source and mismatching ticket version all block Shopify links',f=>{
 const prev=structuredClone(f.t);for(const row of [{identityConfirmed:false},{productConfirmed:false},{confirmed:false},{sourceVersion:2},{baseVersion:0},{customerId:'CUS-208'},{orderId:'shopify-demo-us-1001',storeId:'us'},{lineId:'foreign'}])throws(()=>f.link(row));
 assert.deepEqual(f.t,prev);f.link();assert(shop.verifiedShopifyContext(f.db,f.t).valid);assert(f.link().duplicate);
});
check('S07','Explicit approved service scope blocks a mismatched Shopify SKU and unrelated contact',f=>{
 f.db.requests.push({id:'SCOPE',ticketId:f.t.id,status:'Approved',final:true});throws(()=>f.link({lineId:f.order.lines[1].id}));
 f.t.customerId='CUS-208';throws(()=>f.link({customerId:f.t.customerId,identityEvidence:'Customer alleges ownership'}));
});
check('S08','Guest identity requires evidence and invalidation retains purchase audit without permitting reviews',f=>{
 const o=f.db.v7.orders.find(x=>x.name==='#1004');f.t.order=o.name;f.t.productId='SKU-2';const args={orderId:o.id,lineId:o.lines[0].id};throws(()=>f.link(args));
 f.link({...args,identityEvidence:'Address and original order receipt verified'});assert(shop.verifiedShopifyContext(f.db,f.t).valid);f.resolveTicket();const q=f.queue('product');
 shop.invalidateShopifyLink(f.db,f.t,f.cs,'Wrong account corrected',time(1));eq(q.status,'Paused for purchase correction');throws(()=>f.outcome(q,'submitted'));assert(f.t.shopifyHistory.length===2);
});
check('R02','French product feedback is neutral and optional; store and product requests count separately',f=>{
 f.link();f.resolveTicket();const r=f.queue('product',f.cs,{language:'French'});assert(r.body.includes('facultatif'));f.outcome(r,'submitted');assert(r.deliveryStatus.includes('not confirmed'));throws(()=>f.queue('product'));const s=f.queue();eq(s.type,'store');eq(s.linkSetupRequired,true);assert(f.t.status==='Resolved');
});
check('R03','Customer opt-out pauses queued invitation and blocks resubmission',f=>{
 f.resolveTicket();const r=f.queue();f.optOut();eq(r.status,'Paused for customer preference');throws(()=>f.outcome(r,'submitted'));throws(()=>f.queue());rev.cancelLocalReview(f.db,r.id,f.cs,time(2));throws(()=>f.queue());
});
check('R04','New unresolved question and customer reply block dispatch after queuing',f=>{
 f.resolveTicket();const r=f.queue();f.t.email={unread:1};rev.pauseReopenedReviews(f.db,time(1));eq(r.status,'Paused for customer reply');throws(()=>f.outcome(r,'submitted'));f.t.email.unread=0;
 rev.cancelLocalReview(f.db,r.id,f.cs,time(2));f.t.questions=[{id:'Q',status:'Follow-up'}];throws(()=>f.queue());
});
check('R05','Store queue requires a resolved, classified ticket and a permitted user',f=>{
 throws(()=>f.queue());f.resolveTicket();for(const u of [f.logistics,f.finance,f.dev])throws(()=>f.queue('store',u));
 f.t.categoryId='CAT-15';throws(()=>f.queue());f.t.categoryId='CAT-1';throws(()=>f.queue('product'));throws(()=>f.queue('store',f.cs,{baseVersion:0}));
});
check('R06','Unknown provider result blocks duplicate, confirmed failure allows one retry',f=>{
 f.resolveTicket();const r=f.queue();f.outcome(r,'unknown');throws(()=>f.queue());throws(()=>rev.cancelLocalReview(f.db,r.id,f.cs,time(4)));f.outcome(r,'failed',5);
 const retry=rev.queueReview(f.db,f.t.id,f.cs,{baseVersion:f.t.version,type:'store',storeId:'uk'},time(6));assert(retry.id!==r.id);
});
check('R07','Expired or out-of-scope purchase source and product restrictions are enforced before dispatch',f=>{
 f.link();f.resolveTicket();const r=f.queue('product');f.order.refunded=true;throws(()=>f.outcome(r,'submitted'));f.order.refunded=false;f.order.version++;throws(()=>f.outcome(r,'submitted'));f.order.version--;
 shop.refreshShopify(f.db,f.admin,'uk','unavailable',time(1));throws(()=>f.outcome(r,'submitted'));eq(r.status,'Queued locally');
});

check('F12','Linked refund before RMA receipt or inspection',f=>{
 const t=f.db.tickets.find(t=>t.id==='DEMO-104'),q=f.db.requests.find(q=>q.id==='AR-104'),ret=f.db.returns.find(x=>x.requestId===q.id);
 const r=f.request({ticketId:t.id,requestId:q.id});f.decide(r);throws(()=>f.pay(r),/Physical quantities|inspection/);eq(r.paid,0);eq(r.attempts.length,0);return {order:t.order,received:ret.items.map(x=>x.received),expected:ret.items.map(x=>x.expected),paid:fin.refundBalance(r).paid,closure:resolutionIssue(f.db,t.id,[])};
});
check('F13','Customer disputes charge at bank while also asking for refund',f=>{
 const d=f.create();const r=f.request();f.decide(r);throws(()=>f.pay(r),/hold/);eq(r.paid,0);eq(r.attempts.length,0);return {dispute:d.status,paid:fin.refundBalance(r).paid,closure:resolutionIssue(f.db,f.t.id,[])};
});
check('F14','Manager raises and decides own request',f=>{
 throws(()=>f.request({},f.cm),/Self-approval/);const r=f.request({approverId:f.head.id},f.cm);throws(()=>f.decide(r),/Self-approval/);f.decide(r,'Approve',f.head);assert.notEqual(r.requesterId,r.authorization.actorId);return {requestedBy:r.requesterId,approvedBy:r.authorization.actorId,status:r.status};
});
check('F15','Money comparison relies on manual source total attestation',f=>{
 f.link();delete f.order.paymentBalance;const r=f.request({goods:'9000.00',shipping:'999.99'});throws(()=>fin.decideRefund(f.db,r,f.cm,{decision:'Approve',decisionToken:fin.refundDecisionToken(r),note:'Attempt without receipt',at}),/Finance must/);throws(()=>f.decide(r),/verified remaining/);eq(fin.refundOrderBalance(f.db,r).total,0);return {shopifyTotalAvailable:'total' in f.order,sourceOrder:f.order.name,approvedCap:fin.refundOrderBalance(f.db,r).total,moneySent:false};
});
check('D07','At chargeback evidence deadline the provider clock stays fixed and missed owner is captured',f=>{
 const d=f.create();const b=f.taskBook(f.finance,60.1);const task=b.open(f.t.id)[0];eq(task.firstMissedAt,d.providerDeadline);eq(task.ownerAtFirstMiss,f.finance.id);
 const next=f.update(d,'Evidence pack draft',{at:time(61),nextCheck:time(62)});eq(next.providerDeadline,time(60));eq(task.dueAt,time(60));eq(task.ownerAtFirstMiss,f.finance.id);
});
check('F16','Order currency mismatch, version drift and redaction disable unapproved changes',f=>{
 f.link();const r=f.request();f.order.version++;throws(()=>f.decide(r));f.order.version--;f.order.customerDataStatus='Redacted';throws(()=>f.decide(r));f.order.customerDataStatus='Available';f.order.currency='EUR';throws(()=>f.decide(r));eq(r.status,'Pending decision');
});
check('F17','Repeated pennies settle exactly and one extra penny stays blocked',f=>{
 const r=f.request({goods:'0.09',shipping:'0.21'});f.decide(r);for(let k=1;k<=30;k++){f.pay(r,'0.01','MICRO-'+k);eq(fin.refundBalance(r).available,(30-k)/100);}throws(()=>f.pay(r,'0.01','MICRO-31'));eq(fin.refundResolutionIssue(f.db,f.t.id),'');
});
check('R08','A French customer can choose French or English and the sender follows the French store',f=>{
 f.t.country='France';f.t.storeId='fr';const french=rev.reviewInvitation(f.db,f.t.id,'store'),english=rev.reviewInvitation(f.db,f.t.id,'store','English');eq(french.language,'French');eq(english.language,'English');eq(french.sender,english.sender);assert.notEqual(french.body,english.body);
});
check('S09','User permissions revoked after lookup are rechecked before linking',f=>{
 assert(shop.searchShopify(f.db,f.cs,'#1001').rows.length);const previous={...f.cs};f.cs.status='Disabled';throws(()=>f.link({},previous));throws(()=>shop.searchShopify(f.db,previous,'#1001'));
});
check('R09','Review blocked on unresolved dispute even when ticket was prematurely set to Resolved',f=>{
 f.create();f.resolveTicket();throws(()=>f.queue());
});const counts={total:rows.length,observations:rows.filter(r=>r.result==='OBSERVE').length,pass:rows.filter(r=>r.result==='PASS').length,fail:rows.filter(r=>r.result==='FAIL').length};
console.log(counts);console.log(rows.filter(r=>r.result==='FAIL').map(x=>x.id));
if(process.argv[1]?.endsWith('.mjs'))fs.writeFileSync(new URL('./commerce-results.json',import.meta.url),JSON.stringify({revision:process.env.TEST_REVISION||'V7.2',counts,rows},null,2));
