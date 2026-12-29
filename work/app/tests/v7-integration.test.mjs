import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {seed} from '../dist/data.js';
import {initialiseCatalog,usableCategory} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {initialiseFinance} from '../dist/finance.js';
import {initialiseReturnHistory} from '../dist/rma-waivers.js';
import {scopeKey,resolutionIssue} from '../dist/replacements.js';
import {validateTicketStatus,reopenTicket} from '../dist/workflow-access.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {BRAND} from '../dist/v7-config.js';
import {initEmail,receiveEmail,demoEmailScenario,classifyEmailTicket,queueReply,simulateReplyResult,markEmailReviewed} from '../dist/email-v7.js';
import {initShopify,searchShopify,linkShopifyOrder} from '../dist/shopify-v7.js';
import {initReviews,reviewEligibility,queueReview,simulateReviewResult,pauseReopenedReviews,cancelLocalReview} from '../dist/reviews-v7.js';

const at='2026-12-10T12:00:00.000Z';
// Match the portal's actual bootstrap: preserve V6 follow-up snapshots before email intake calls TaskBook.sync.
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);initialiseFinance(db);db.returns.forEach(initialiseReturnHistory);
 db.requests.filter(r=>r.status==='Approved').forEach(r=>r.approvedScope=scopeKey(r));db.unmatched=[];
 prepareV7(db,at);initShopify(db,at);initReviews(db,at);
 const u=db.users.find(u=>u.id==='U2'),flow=new TaskBook(db,{clock:()=>at,actor:()=>u});
 const originalCommitments=db.tickets.filter(t=>!t.test&&!['Resolved','Closed'].includes(t.status)).map(t=>({id:t.id,due:t.due,title:t.nextAction}));
 flow.seed();initEmail(db,at);return {db,u,flow,originalCommitments};
}
function selection(db,t){const main=db.categoryNodes.find(n=>!n.parentId&&usableCategory(db,n)&&db.masters['Query Types'].find(q=>q.id===n.queryTypeId)?.name==='Enquiry'),child=db.categoryNodes.find(n=>n.parentId===main.id&&usableCategory(db,n));return {baseVersion:t.version,queryTypeId:main.queryTypeId,mainCategoryId:main.id,childCategoryId:child?.id||''};}
function linkedResolved(){
 const f=fixture(),t=f.db.tickets.find(t=>t.id==='V7-RESOLVED');
 const found=searchShopify(f.db,f.u,'maya.demo@example.com','uk').rows.find(o=>o.name==='#1001');assert.ok(found);
 linkShopifyOrder(f.db,t.id,f.u,{storeId:found.storeId,orderId:found.id,lineId:found.lines[0].id,sourceVersion:found.version,baseVersion:t.version,customerId:t.customerId,confirmed:true,identityConfirmed:true,productConfirmed:true},at);
 return {...f,t,found};
}
const queueProduct=f=>queueReview(f.db,f.t.id,f.u,{type:'product',storeId:'uk',baseVersion:f.t.version},at);

test('actual portal bootstrap seeds legacy task commitments before email initializes and synchronizes',()=>{
 const source=readFileSync(new URL('../dist/portal.js',import.meta.url),'utf8'),seedAt=source.indexOf('flow.seed();'),emailAt=source.indexOf('initEmail(db');
 assert.ok(seedAt>=0&&emailAt>seedAt,'flow.seed() must precede initEmail(db): email task synchronization otherwise overwrites unseeded follow-up commitments.');
 const {db,originalCommitments}=fixture();assert.equal(db.tickets.filter(t=>t.id.startsWith('EMAIL-')).length,4);
 for(const old of originalCommitments){const tasks=db.tasks.filter(t=>t.ticketId===old.id&&t.status==='open');assert.ok(tasks.length,old.id+' keeps a tracked obligation');assert.ok(tasks.every(t=>Number.isFinite(Date.parse(t.dueAt))),old.id+' has valid deadlines');}
 assert.ok(db.tasks.every(t=>Number.isFinite(Date.parse(t.dueAt))));assert.equal(new Set(db.tasks.map(t=>t.id)).size,db.tasks.length);
 for(const t of db.tickets.filter(t=>t.id.startsWith('EMAIL-'))){assert.equal(t.brand,BRAND);assert.equal(t.type,'Unclassified');assert.equal(t.owner,'Rithika');assert.equal(db.tasks.filter(task=>task.ticketId===t.id&&task.step==='email-initial-classification').length,1);}
 assert.equal(reviewEligibility(db,'V7-RESOLVED',db.users[1],'store').eligible,true);
});
test('fresh email through claim, controlled classification, read review and accepted reply leaves lifecycle open',()=>{
 const {db,u,flow}=fixture(),serviceSnapshot=JSON.stringify({requests:db.requests,returns:db.returns,refunds:db.refunds});
 const result=receiveEmail(db,{...demoEmailScenario('new-inquiry',at),id:'integration-new',threadId:'integration-thread'},u,at),t=result.ticket;t.worker=u.name;t.workerId=u.id;
 assert.equal(t.type,'Unclassified');assert.throws(()=>validateTicketStatus(db,u,t,'Resolved','Answered'),/classify/);
 classifyEmailTicket(db,t.id,u,selection(db,t),at);assert.equal(t.type,'Enquiry');assert.equal(flow.open(t.id).length,0);
 markEmailReviewed(db,t.id,u,{baseVersion:t.version},at);
 const out=queueReply(db,t.id,u,{text:'Here are the filter dimensions you requested.',baseVersion:t.version,finalConfirmed:true},at);simulateReplyResult(db,out.id,u,'accepted',at);
 assert.equal(out.from,'support@phoenixwaterfilters.co.uk');assert.equal(out.to,'alex.gravity@example.com');assert.equal(t.status,'Open');assert.equal(t.resolvedAt,null);assert.equal(t.email.orderVerified,false);
 assert.equal(JSON.stringify({requests:db.requests,returns:db.returns,refunds:db.refunds}),serviceSnapshot);assert.equal(resolutionIssue(db,t.id,flow.open(t.id)),'');
});
test('Shopify verification changes ticket version and invalidates an already-open email composer',()=>{
 const {db,u}=fixture(),t=db.tickets.find(t=>t.email?.threadId==='demo-v7-new-us');t.worker=u.name;t.workerId=u.id;const composerVersion=t.version;
 const found=searchShopify(db,u,'zara.demo@example.com','us').rows[0];assert.ok(found);
 linkShopifyOrder(db,t.id,u,{storeId:'us',orderId:found.id,lineId:found.lines[0].id,sourceVersion:found.version,baseVersion:t.version,customerId:t.customerId,confirmed:true,identityConfirmed:true,productConfirmed:true},at);
 assert.throws(()=>queueReply(db,t.id,u,{text:'Order checked.',baseVersion:composerVersion},at),/changed/);assert.equal(db.v7.outbox.length,0);
 const out=queueReply(db,t.id,u,{text:'Order checked.',baseVersion:t.version,finalConfirmed:true},at);assert.equal(out.from,'hello@phoenixwaterfilters.com');assert.equal(out.to,'zara.demo@example.com');
});
test('realistic resolved sample can link a verified Shopify item and queue a matching product review',()=>{
 const f=linkedResolved(),e=reviewEligibility(f.db,f.t.id,f.u,'product');assert.equal(e.eligible,true,e.reason);
 const r=queueProduct(f);assert.equal(r.orderId,f.found.id);assert.equal(r.productId,f.found.lines[0].productId);assert.equal(r.email,'maya.demo@example.com');
 simulateReviewResult(f.db,r.id,f.u,'submitted',at);assert.equal(r.status,'Submitted to Judge.me (demo)');assert.equal(f.t.status,'Resolved');assert.match(r.deliveryStatus,/not confirmed/);assert.equal(f.flow.open(f.t.id).length,0);
});
test('reopening a linked resolved ticket pauses local review and does not restart it after re-resolution',()=>{
 const f=linkedResolved(),r=queueProduct(f),manager=f.db.users.find(u=>u.id==='U4');
 validateTicketStatus(f.db,manager,f.t,'In progress','Customer returned with another question');assert.equal(reopenTicket(f.t),true);f.t.status='In progress';pauseReopenedReviews(f.db,at);
 assert.equal(r.status,'Paused after reopen');assert.equal(f.t.resolvedAt,null);assert.ok(f.t.previousResolutions.length);assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'submitted',at),/current state/);
 validateTicketStatus(f.db,f.u,f.t,'Resolved','Additional question answered');f.t.status='Resolved';f.t.resolvedAt=at;pauseReopenedReviews(f.db,at);
 assert.equal(r.status,'Paused after reopen');assert.throws(()=>queueProduct(f),/already exists/);cancelLocalReview(f.db,r.id,f.u,at);assert.equal(queueProduct(f).status,'Queued locally');
});
test('new customer reply on a closed ticket flags attention without reopening or creating outbound work',()=>{
 const {db,u}=fixture(),t=db.tickets.find(t=>t.id==='DEMO-041');
 // The existing closed conversation is still eligible only if all V6 obligations permit it.
 const before={status:t.status,resolvedAt:t.resolvedAt,requests:JSON.stringify(db.requests),returns:JSON.stringify(db.returns)};
 receiveEmail(db,{...demoEmailScenario('closed-reply',at),id:'integration-closed-reply'},u,at);pauseReopenedReviews(db,at);
 assert.equal(t.status,before.status);assert.equal(t.resolvedAt,before.resolvedAt);assert.equal(t.email.replyAttention,true);assert.equal(JSON.stringify(db.requests),before.requests);assert.equal(JSON.stringify(db.returns),before.returns);assert.equal(db.v7.outbox.length,0);assert.equal(db.v7.reviews.length,0);
});
