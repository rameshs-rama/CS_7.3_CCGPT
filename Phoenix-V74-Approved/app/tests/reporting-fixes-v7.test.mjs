import test from 'node:test';
import {requestCorrection,reviewProtected} from '../dist/protected-changes.js';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {initialiseFinance} from '../dist/finance.js';
import {initialiseReturnHistory} from '../dist/rma-waivers.js';
import {scopeKey} from '../dist/replacements.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initShopify,searchShopify,linkShopifyOrder,refreshShopify} from '../dist/shopify-v7.js';
import {initReviews,reviewEligibility,queueReview,simulateReviewResult} from '../dist/reviews-v7.js';
import {initAIAccess} from '../dist/access-v7.js';
import {initEmail,classifyEmailTicket,markEmailReviewed,receiveEmail,queueReply,simulateReplyResult} from '../dist/email-v7.js';
import {initKnowledge} from '../dist/knowledge-v7.js';
import {initAI,generateAIDraft,reviewAIDraft,useAIDraft} from '../dist/ai-assist-v7.js';
import {ticketExportRows,communicationExportRows,csvText,recordMatches} from '../dist/cs-records.js';

const at='2026-12-10T12:00:00.000Z';
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);initialiseFinance(db);db.returns.forEach(initialiseReturnHistory);db.requests.filter(r=>r.status==='Approved').forEach(r=>r.approvedScope=scopeKey(r));db.unmatched=[];
 prepareV7(db,at);initShopify(db,at);initReviews(db,at);initAIAccess(db,at);
 const u=db.users.find(u=>u.id==='U2'),admin=db.users.find(u=>u.id==='U1'),t=db.tickets.find(t=>t.id==='V7-RESOLVED');
 const flow=new TaskBook(db,{clock:()=>at,actor:()=>u});flow.seed();initEmail(db,at);initKnowledge(db,at);initAI(db,at);return {db,u,admin,t};
}
function prepared(f,id='EMAIL-2'){
 const t=f.db.tickets.find(t=>t.id===id);t.worker=f.u.name;t.workerId=f.u.id;const node=f.db.categoryNodes.find(n=>n.name==='Dimensions');
 classifyEmailTicket(f.db,id,f.u,{baseVersion:t.version,queryTypeId:node.queryTypeId,mainCategoryId:node.parentId||node.id,childCategoryId:node.parentId?node.id:'',productId:'SKU-1'},at);
 markEmailReviewed(f.db,id,f.u,{baseVersion:t.version},at);return t;
}
const link=(f,extra={})=>linkShopifyOrder(f.db,f.t.id,f.u,{storeId:'uk',orderId:'shopify-demo-uk-1001',lineId:'line-uk-1001-1',baseVersion:f.t.version,sourceVersion:1,customerId:f.t.customerId,confirmed:true,identityConfirmed:true,productConfirmed:true,...extra},at);
const generate=(f,t,u=f.u)=>generateAIDraft(f.db,t.id,u,{baseVersion:t.version},at);
const approve=(f,t,d,u=f.u)=>reviewAIDraft(f.db,d.id,u,{baseVersion:t.version,draftVersion:d.version,action:'approve',text:d.text},at);
const use=(f,t,d,u=f.u)=>useAIDraft(f.db,d.id,u,{baseVersion:t.version,draftVersion:d.version},at);
const obligations=db=>JSON.stringify({requests:db.requests,returns:db.returns,refunds:db.refunds,disputes:db.disputes,tasks:db.tasks,reviews:db.v7.reviews,statuses:db.tickets.map(t=>[t.id,t.status,t.resolvedAt])});

test('D08 verified retained alias remains eligible and targets current address with identity evidence',()=>{
 const f=fixture(),c=f.db.customers.find(c=>c.id===f.t.customerId),old=c.email;c.email='maya.corrected@example.com';c.aliases=[old];c.version++;
 link(f);const e=reviewEligibility(f.db,f.t.id,f.u,'product');assert(e.eligible,e.reason);assert.equal(e.email,c.email);assert.equal(e.identityVerification.contactBasis,'Retained email alias');assert.equal(e.identityVerification.verifiedBy,f.u.id);
 const r=queueReview(f.db,f.t.id,f.u,{type:'product',storeId:'uk',baseVersion:f.t.version},at);simulateReviewResult(f.db,r.id,f.u,'submitted',at);assert.equal(r.email,c.email);assert.equal(r.identityVerification.portalCustomerId,c.id);assert.equal(r.deliveryStatus,'Delivery not confirmed — demonstration only');
});
test('D08 correction cannot bypass an earlier alias suppression or a conflicting source identity',()=>{
 const f=fixture(),c=f.db.customers.find(c=>c.id===f.t.customerId),old=c.email;c.email='new.maya@example.com';c.aliases=[old];link(f);
 f.db.v7.reviewSuppressions.push({storeId:'uk',email:old,reason:'Previously opted out'});assert.match(reviewEligibility(f.db,f.t.id,f.u,'product').reason,/opted out/);
 f.db.v7.reviewSuppressions=[];f.db.v7.orders.find(o=>o.id===f.t.shopifyLink.orderId).customer.portalCustomerId='CUS-208';assert(!reviewEligibility(f.db,f.t.id,f.u,'product').eligible);
});
test('Q01 explicitly verified genuine guest purchase supports optional product review without merging identity',()=>{
 const f=fixture(),before=structuredClone(f.db.customers);link(f,{orderId:'shopify-demo-uk-1004',lineId:'line-uk-1004-1',identityEvidence:'Customer confirmed receipt and order details for this guest purchase.'});
 const e=reviewEligibility(f.db,f.t.id,f.u,'product');assert(e.eligible,e.reason);assert(e.identityVerification.guest);assert.match(e.identityVerification.evidence,/confirmed receipt/);assert.deepEqual(f.db.customers,before);
 const r=queueReview(f.db,f.t.id,f.u,{type:'product',storeId:'uk',baseVersion:f.t.version},at);simulateReviewResult(f.db,r.id,f.u,'submitted',at);assert.equal(r.status,'Submitted to Judge.me (demo)');assert.equal(r.identityVerification.sourceCustomerId,null);
});
test('Q01 guest review rejects missing proof, another customer contact, stale source and opted-out customer',()=>{
 for(const mutate of [f=>f.t.shopifyLink.identityEvidence='',f=>f.db.v7.orders.find(o=>o.id===f.t.shopifyLink.orderId).customer.email='oliver.demo@example.com',f=>f.db.v7.orders.find(o=>o.id===f.t.shopifyLink.orderId).version++,f=>f.db.customers.find(c=>c.id===f.t.customerId).reviewOptOut=true]){
  const f=fixture();link(f,{orderId:'shopify-demo-uk-1004',lineId:'line-uk-1004-1',identityEvidence:'Verified customer-provided order evidence.'});mutate(f);assert(!reviewEligibility(f.db,f.t.id,f.u,'product').eligible);assert.equal(f.db.v7.reviews.length,0);
 }
});
test('Q01 queued review retains identity decision and rejects a changed verification before submission',()=>{
 const f=fixture();link(f,{orderId:'shopify-demo-uk-1004',lineId:'line-uk-1004-1',identityEvidence:'Verified original receipt.'});const r=queueReview(f.db,f.t.id,f.u,{type:'product',storeId:'uk',baseVersion:f.t.version},at);f.t.shopifyLink.identityEvidence='Different verification after queue';assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'submitted',at),/changed/);assert.equal(r.identityVerification.evidence,'Verified original receipt.');assert.equal(r.status,'Queued locally');
});
test('H01 canonical Shopify identity blocks stale inactive, revoked and moved-market callers',()=>{
 for(const change of [f=>f.u.status='Inactive',f=>f.u.scope='France',f=>f.db.roles.find(r=>r.id==='cs').grants=f.db.roles.find(r=>r.id==='cs').grants.filter(g=>g!=='shopifyRead')]){
  const f=fixture(),stale=structuredClone(f.u);change(f);assert.throws(()=>searchShopify(f.db,stale,'#1001','uk'));assert.throws(()=>linkShopifyOrder(f.db,f.t.id,stale,{sourceVersion:f.db.v7.orders.find(o=>o.id==='shopify-demo-uk-1001').version,storeId:'uk',orderId:'shopify-demo-uk-1001',lineId:'line-uk-1001-1',baseVersion:f.t.version,customerId:f.t.customerId,confirmed:true,identityConfirmed:true,productConfirmed:true},at));assert(!f.t.shopifyLink);
 }
 const f=fixture(),stale=structuredClone(f.admin),before=structuredClone(f.db.v7.shops);f.admin.status='Inactive';assert.throws(()=>refreshShopify(f.db,stale,'fr','ready',at));assert.deepEqual(f.db.v7.shops,before);
});
test('H01 permitted current Shopify user still sees scoped outage/history coverage and audit uses canonical name',()=>{
 const f=fixture(),stale=structuredClone(f.u);f.u.name='Renamed Rithika';const r=searchShopify(f.db,stale,'#1001');assert.equal(r.rows.length,2);assert(r.errors.some(e=>e.storeId==='fr'));assert(r.coverage.some(e=>e.storeId==='us'&&!e.readAllOrders));
 linkShopifyOrder(f.db,f.t.id,stale,{sourceVersion:f.db.v7.orders.find(o=>o.id==='shopify-demo-uk-1001').version,storeId:'uk',orderId:'shopify-demo-uk-1001',lineId:'line-uk-1001-1',baseVersion:f.t.version,customerId:f.t.customerId,confirmed:true,identityConfirmed:true,productConfirmed:true},at);assert.equal(f.t.events.at(-1).actor,'Renamed Rithika');
});
test('D10 same display name does not confer a claim; real ID survives a staff rename',()=>{
 const f=fixture(),t=prepared(f),other={...f.u,id:'U-DUPLICATE',email:'another.rithika@example.com'};f.db.users.push(other);const d=generate(f,t);assert.throws(()=>generate(f,t,other),/Claim/);assert.throws(()=>approve(f,t,d,other),/Claim/);approve(f,t,d);assert.throws(()=>use(f,t,d,other),/Claim/);f.u.name='Rithika renamed';assert.doesNotThrow(()=>use(f,t,d));
 const next=generate(f,t);delete t.workerId;assert.throws(()=>approve(f,t,next),/Claim/);assert.throws(()=>generate(f,t),/Claim/);
});
test('D13 later English and French safety/service messages trigger handoff even after review',()=>{
 const examples=[['Urgent health concern','My child developed an illness. I need a refund.'],['Concern','The water made my child sick.'],['Question urgente','Mon bébé est malade après avoir utilisé le filtre. Je souhaite un remboursement.'],['Suite de ma demande','Je demande le remplacement ou le retour du produit.'],['Santé et sécurité','Merci de lire mon nouveau message.']];
 for(const [subject,text] of examples){const f=fixture(),t=prepared(f);receiveEmail(f.db,{id:'risk-'+subject,mailboxId:'uk',threadId:t.email.threadId,from:'alex.gravity@example.com',subject,text,receivedAt:at},f.u,at);markEmailReviewed(f.db,t.id,f.u,{baseVersion:t.version},at);const before=obligations(f.db),d=generate(f,t);assert(d.requiresHandoff,subject);assert.match(d.handoffReason,/Human (safety|service) review/);assert.throws(()=>approve(f,t,d),/Human handoff/);assert.throws(()=>use(f,t,d),/Approve/);assert.equal(obligations(f.db),before);assert.equal(f.db.v7.outbox.length,0);}
});
test('D13 benign follow-up stays eligible; outbound or quarantined text cannot reclassify customer risk',()=>{
 const f=fixture(),t=prepared(f);receiveEmail(f.db,{id:'benign',mailboxId:'uk',threadId:t.email.threadId,from:'alex.gravity@example.com',subject:'Dimensions follow-up',text:'Our available counter height is 60 cm. Please check the correct model.',receivedAt:at},f.u,at);markEmailReviewed(f.db,t.id,f.u,{baseVersion:t.version},at);
 f.db.v7.messages.push({id:'internal-outbound',ticketId:t.id,direction:'outbound',text:'Refunds and health safety must be reviewed.'},{id:'quarantined',ticketId:t.id,direction:'inbound',state:'Exception',text:'Poison refund illness'});
 const d=generate(f,t);assert(!d.requiresHandoff);approve(f,t,d);use(f,t,d);assert.equal(f.db.v7.outbox.length,0);
});
test('D13 inbound subject changes invalidate an existing approved draft',()=>{
 const f=fixture(),t=prepared(f),d=generate(f,t);approve(f,t,d);f.db.v7.messages.find(m=>m.ticketId===t.id&&m.direction==='inbound').subject='Urgent: illness';assert.throws(()=>use(f,t,d),/customer message changed/);
});
test('D11 verified Shopify evidence exports separately without changing original service order fields',()=>{
 const f=fixture(),before=obligations(f.db);link(f);const linked=structuredClone(f.t);f.t.shopifyLink.apiKey='SECRET-CREDENTIAL';f.t.shopifyLink.snapshot.customer.privateMetafield='PRIVATE-CONNECTOR-FIELD';const row=ticketExportRows(f.db,[f.t])[0];assert.equal(row.order_number,'');assert.equal(row.shopify_order_name,'#1001');assert.equal(row.shopify_store_id,'uk');assert.equal(row.shopify_line_id,'line-uk-1001-1');assert.equal(row.shopify_verified_by,'U2');assert.equal(row.shopify_link_history.length,1);assert.equal(row.shopify_link_history[0].after.orderId,linked.shopifyLink.orderId);assert(!JSON.stringify(row).includes('SECRET-CREDENTIAL'));assert(!JSON.stringify(row).includes('PRIVATE-CONNECTOR-FIELD'));assert.equal(obligations(f.db),before);
});
test('D11 source relinking history survives export and manual order/product snapshots remain separate',()=>{
 const f=fixture();link(f);f.t.status='In progress';
 assert.throws(()=>link(f,{orderId:'shopify-demo-uk-0900',lineId:'line-uk-0900-1',reason:'Unreviewed'}),/independent review/);
 const req=requestCorrection(f.db,f.u,{field:'order',ticketId:f.t.id,customerId:f.t.customerId,order:'#0900',baseVersion:f.t.version,reason:'Customer supplied corrected reference.'},at);
 reviewProtected(f.db,f.admin,req,{stage:req.status,reviewedById:f.admin.id,result:'Approve',note:'Verified with customer'},at);
 link(f,{orderId:'shopify-demo-uk-0900',lineId:'line-uk-0900-1',reason:'Verified earlier cartridge purchase for the resolved enquiry.'});const row=ticketExportRows(f.db,[f.t])[0];assert.equal(row.shopify_order_name,'#0900');assert.equal(row.shopify_link_history[1].before.orderName,'#1001');assert.equal(row.shopify_link_history[1].after.orderName,'#1001');assert(row.shopify_link_history[1].after.invalidatedAt);assert.equal(row.shopify_link_history[2].after.orderName,'#0900');assert.equal(row.order_number,'#0900');assert.equal(f.t.order,'#0900');assert.equal(req.before,'#1001');assert.equal(req.actorId,f.admin.id);
});
test('D12 accepted, failed, unknown and queued reply attempts export once with bodies and full history',()=>{
 const f=fixture(),t=prepared(f),send=text=>queueReply(f.db,t.id,f.u,{baseVersion:t.version,text,cc:'witness@example.com',finalConfirmed:true},at);
 const failed=send('Failed body');simulateReplyResult(f.db,failed.id,f.u,'failed',at);
 const accepted=send('Accepted "body",\nDeuxième ligne.');simulateReplyResult(f.db,accepted.id,f.u,'unknown',at);simulateReplyResult(f.db,accepted.id,f.u,'accepted',at);
 const unknown=send('Outcome unknown body');simulateReplyResult(f.db,unknown.id,f.u,'unknown',at);
 const us=prepared(f,'EMAIL-3');const queued=queueReply(f.db,us.id,f.u,{baseVersion:us.version,text:'Queued US reply',finalConfirmed:true},at);
 const rows=communicationExportRows(f.db),out=rows.filter(r=>r.record_type==='Outbound attempt');assert.equal(out.length,4);assert.deepEqual(out.map(r=>r.status),['Failed','Accepted','Outcome unknown','Queued']);assert.equal(rows.filter(r=>r.source_message_id===accepted.id).length,1);const a=out.find(r=>r.outbox_attempt_id===accepted.id);assert.equal(a.body,accepted.text);assert.equal(a.recorded_message_body,accepted.text);assert.deepEqual(a.attempt_history.map(h=>h.status),['Queued','Outcome unknown','Accepted']);assert.deepEqual(a.cc,['witness@example.com']);assert.match(a.delivery_status,/not confirmed/);assert.equal(a.in_reply_to,accepted.inReplyTo);assert(out.some(r=>r.outbox_attempt_id===queued.id));
 const selected=communicationExportRows(f.db,[t]);assert(selected.every(r=>r.ticket_id===t.id));assert(selected.some(r=>r.record_type==='Inbound message'));assert(!selected.some(r=>r.outbox_attempt_id===queued.id));
});
test('D12 exceptions, body search, related references and allowed attachment metadata are preserved without secrets',()=>{
 const f=fixture();const result=receiveEmail(f.db,{id:'auto-reply-export',mailboxId:'uk',threadId:'auto-export',from:'away@example.com',subject:'Automatic response',text:'Away from office, please contact us later.',receivedAt:at,autoSubmitted:'auto-replied',attachments:[{name:'file.txt',type:'text/plain',size:30,status:'Pending scan'}]},f.u,at);assert(result.exception);result.message.authToken='PRIVATE-TOKEN';result.message.rawHeaders={authorization:'SECRET'};result.message.attachments[0].downloadSecret='HIDDEN';const row=communicationExportRows(f.db).find(r=>r.source_message_id==='auto-reply-export');assert(row);assert.equal(row.status,'Exception');assert(row.exception_reason);assert.equal(row.ticket_id,'');assert(recordMatches(f.db,row,'Away from office'));assert.equal(row.attachments[0].name,'file.txt');assert(!JSON.stringify(row).includes('PRIVATE-TOKEN'));assert(!JSON.stringify(row).includes('SECRET'));assert(!JSON.stringify(row).includes('HIDDEN'));
});
test('D12 test-ticket messages are excluded and distinct mailbox IDs are not deduplicated together',()=>{
 const f=fixture(),t=prepared(f),q=queueReply(f.db,t.id,f.u,{baseVersion:t.version,text:'Original UK',finalConfirmed:true},at);simulateReplyResult(f.db,q.id,f.u,'accepted',at);const original=f.db.v7.messages.find(m=>m.id===q.id);f.db.v7.messages.push({...original,key:'different-mailbox',mailboxId:'us',text:'Different store record'});const rows=communicationExportRows(f.db,[t]);assert.equal(rows.filter(r=>r.source_message_id===q.id).length,2);t.test=true;assert.equal(communicationExportRows(f.db,[t]).length,0);
});
test('D11/D12 CSV escaping remains protective for new source and communication fields',()=>{
 const f=fixture(),t=prepared(f),q=queueReply(f.db,t.id,f.u,{baseVersion:t.version,text:'=HYPERLINK("https://example.invalid","X")\nUnicode: परीक्षण',cc:'valid@example.com',finalConfirmed:true},at);simulateReplyResult(f.db,q.id,f.u,'accepted',at);const row=communicationExportRows(f.db,[t]).find(r=>r.outbox_attempt_id===q.id);const csv=csvText([row]);assert(csv.includes('"\'=HYPERLINK(""https://example.invalid"",""X"")\nUnicode: परीक्षण"'));assert(csv.startsWith('\ufeff'));assert.equal(row.body,q.text);
});
