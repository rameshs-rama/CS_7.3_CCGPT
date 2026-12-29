import test from 'node:test';
import * as protection from '../dist/protected-changes.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {initialiseFinance} from '../dist/finance.js';
import {initialiseReturnHistory} from '../dist/rma-waivers.js';
import {scopeKey} from '../dist/replacements.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {STORES,hasGrant,v7Log} from '../dist/v7-config.js';
import {requireAction} from '../dist/workflow-access.js';
import {classifyTicketRecord,demoDataExport} from '../dist/cs-records.js';
import {initEmail,receiveEmail,queueReply,conversationMessages,latestInboundMessage} from '../dist/email-v7.js';
import {initShopify,linkShopifyOrder,refreshShopify,verifiedShopifyContext,invalidateShopifyLink} from '../dist/shopify-v7.js';
import {initReviews,reviewEligibility,queueReview,simulateReviewResult,cancelLocalReview,recordReviewPreference,reviewInvitation} from '../dist/reviews-v7.js';
import {createV7UI} from '../dist/v7-ui.js';

const at='2026-12-12T08:00:00.000Z';
function fixture(market='uk'){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at);initialiseFinance(db);db.returns.forEach(initialiseReturnHistory);db.requests.filter(r=>r.status==='Approved').forEach(r=>r.approvedScope=scopeKey(r));db.unmatched=[];
 prepareV7(db,at);initShopify(db,at);initReviews(db,at);
 const u=db.users.find(x=>x.id==='U2'),admin=db.users.find(x=>x.id==='U1'),t=db.tickets.find(x=>x.id==='V7-RESOLVED'),flow=new TaskBook(db,{clock:()=>at,actor:()=>u});flow.seed();initEmail(db,at);
 const s=STORES.find(x=>x.id===market);t.storeId=market;t.country=s.country;
 if(market==='us')t.customerId='CUS-309';
 if(market==='fr'){const o=db.v7.orders.find(x=>x.storeId==='fr');db.customers.push({id:'FIX-CAMILLE',name:o.customer.name,email:o.customer.email,phone:o.customer.phone,country:s.country,aliases:[],version:1});t.customerId='FIX-CAMILLE';refreshShopify(db,admin,'fr','ready',at);}
 const c=db.customers.find(x=>x.id===t.customerId);return {db,u,admin,t,c,s,flow};
}
function link(f,extra={}){
 const o=f.db.v7.orders.find(x=>x.storeId===f.s.id&&x.name==='#1001');
 return linkShopifyOrder(f.db,f.t.id,f.u,{storeId:f.s.id,orderId:o.id,lineId:o.lines[0].id,sourceVersion:o.version,baseVersion:f.t.version,customerId:f.t.customerId,confirmed:true,identityConfirmed:true,productConfirmed:true,...extra},at);
}
const queue=(f,type='store',extra={})=>queueReview(f.db,f.t.id,f.u,{type,storeId:f.s.id,baseVersion:f.t.version,...extra},at);
const preference=(f,reviewOptOut,extra={})=>recordReviewPreference(f.db,f.t.id,f.u,{baseVersion:f.c.reviewPreferenceVersion||0,customerVersion:f.c.version||0,reviewOptOut,reason:'Customer explicitly requested this preference in the conversation.',...extra},at);
function ui(f){
 const state={form:null,modal:null,nodes:new Map(),toasts:[]};
 globalThis.document={querySelector:s=>{if(!state.nodes.has(s))state.nodes.set(s,{disabled:false,value:'',checked:false,focus(){},setSelectionRange(){}});return state.nodes.get(s);}};
 const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
 const a={db:f.db,user:()=>f.u,can:g=>hasGrant(f.db,f.u,g),person:()=>f.u.name,now:()=>at,fmt:String,esc,
 btn:(label,act,arg='',cls='')=>`<button type="button" data-act="${act}" data-arg="${arg}" class="${cls}">${label}</button>`,head:(...x)=>x.join(''),card:(...x)=>x.join(''),table:(heads,rows)=>heads.join('|')+rows.join(''),stats:x=>JSON.stringify(x),badge:String,opt:(values,selected)=>values.map(x=>`<option ${x===selected?'selected':''}>${x}</option>`).join(''),field:(label,id,value='',type='text',attrs='')=>`<label>${label}<input id="${id}" type="${type}" value="${value}" ${attrs}></label>`,sel:()=>'',area:()=>'',modal:(title,html,buttons)=>state.modal={title,html,buttons},formModal:(title,html,label,callback)=>{state.nodes.clear();state.form={title,html,label,callback};},close:()=>{},toast:x=>state.toasts.push(x),navigate:()=>{},render:()=>{},flow:f.flow,customer:id=>f.db.customers.find(x=>x.id===id),ticket:id=>f.db.tickets.find(x=>x.id===id),downloadRows:()=>{},shell:()=>{}};
 return {state,api:createV7UI(a)};
}

test('GS01 delayed alias backfill cannot replace the newest reply anchor or chronological view',()=>{
 const f=fixture();f.c.aliases.push('maya.old@example.com');
 const fresh=receiveEmail(f.db,{mailboxId:'uk',id:'fresh',threadId:'late-import',from:f.c.email,subject:'Current subject',text:'Current question',receivedAt:at},f.u,at);
 const t=fresh.ticket;t.workerId=f.u.id;t.worker=f.u.name;
 receiveEmail(f.db,{mailboxId:'uk',id:'backfill',threadId:'late-import',from:'maya.old@example.com',subject:'Old subject',text:'Old question',receivedAt:'2026-01-01T00:00:00Z'},f.u,at);
 assert.equal(latestInboundMessage(f.db,t.id).id,'fresh');assert.deepEqual(conversationMessages(f.db,t.id).map(m=>m.id),['backfill','fresh']);
 const out=queueReply(f.db,t.id,f.u,{text:'Current reply',baseVersion:t.version,finalConfirmed:true},at);
 assert.equal(out.to,f.c.email);assert.equal(out.inReplyTo,'fresh');assert.equal(out.subject,'Current subject');
});
test('GS01 equal source times have deterministic message-ID ordering',()=>{const f=fixture();f.db.v7.messages=[{id:'z',ticketId:'X',receivedAt:at,direction:'inbound'},{id:'a',ticketId:'X',receivedAt:at,direction:'inbound'}];assert.deepEqual(conversationMessages(f.db,'X').map(m=>m.id),['a','z']);assert.equal(latestInboundMessage(f.db,'X').id,'z');});
test('GS04 conversation exposes native multiple-recipient CC while model normalizes duplicates',()=>{
 const f=fixture(),t=f.db.tickets.find(x=>x.id==='EMAIL-2');t.workerId=f.u.id;t.worker=f.u.name;
 const h=ui(f);h.api.action('v7-conversation',t.id);assert.match(h.state.modal.html,/<input id="v7-cc" type="email"[^>]* multiple/);
 const out=queueReply(f.db,t.id,f.u,{text:'Reply',baseVersion:t.version,cc:'one@example.com, two@example.com, ONE@example.com',finalConfirmed:true},at);assert.deepEqual(out.cc,['one@example.com','two@example.com']);
});
test('GS02 valid source provides effective order context without overwriting protected business fields',()=>{const f=fixture();link(f);const c=verifiedShopifyContext(f.db,f.t);assert.equal(c.valid,true,c.reason);assert.equal(c.order.name,'#1001');assert.equal(f.t.order,'');assert.equal(f.t.status,'Resolved');});
test('GS03 corrected manual order blocks stale source context even without helper invocation',()=>{const f=fixture();link(f);f.t.order='#0900';const c=verifiedShopifyContext(f.db,f.t);assert(!c.valid);assert.match(c.reason,/ticket order differs/);assert(!reviewEligibility(f.db,f.t.id,f.u,'product').eligible);});
test('JR-F01 changed affected product blocks old verified source and queued product review',()=>{const f=fixture();f.t.productId='SKU-1';link(f);const r=queue(f,'product');f.t.productId='SKU-2';assert(!verifiedShopifyContext(f.db,f.t).valid);assert(!reviewEligibility(f.db,f.t.id,f.u,'product').eligible);assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'submitted',at),/affected product changed/);assert.equal(r.status,'Queued locally');});
test('GS03 invalidation retains purchase evidence and pauses queued reviews for explicit cancellation',()=>{
 const f=fixture();link(f);const r=queue(f,'product'),before=structuredClone(f.t.shopifyLink);
 f.t.order='#0900';invalidateShopifyLink(f.db,f.t,f.admin,'Protected order correction approved.',at);
 assert.equal(f.t.shopifyLink.orderId,before.orderId);assert.deepEqual(f.t.shopifyLink.snapshot,before.snapshot);assert(f.t.shopifyLink.invalidatedAt);assert.equal(f.t.shopifyHistory.at(-1).before.orderId,before.orderId);assert.equal(r.status,'Paused for purchase correction');assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'submitted',at),/current state/);cancelLocalReview(f.db,r.id,f.u,at);assert.equal(r.status,'Cancelled locally');
});
test('GS03 already submitted and uncertain review history is retained with provider-check warning',()=>{for(const outcome of ['submitted','unknown']){const f=fixture();link(f);const r=queue(f,'product');simulateReviewResult(f.db,r.id,f.u,outcome,at);const before=r.status;invalidateShopifyLink(f.db,f.t,f.admin,'Affected item corrected.',at);assert.equal(r.status,before);assert(r.vendorCheckRequired);}});
test('GS03 re-verification of corrected order requires reason and records new evidence',()=>{
 const f=fixture();link(f);f.t.order='#0900';invalidateShopifyLink(f.db,f.t,f.admin,'Protected order correction.',at);
 const o=f.db.v7.orders.find(o=>o.name==='#0900'),v={storeId:'uk',orderId:o.id,lineId:o.lines[0].id,sourceVersion:o.version,baseVersion:f.t.version,customerId:f.t.customerId,confirmed:true,identityConfirmed:true,productConfirmed:true};
 assert.throws(()=>linkShopifyOrder(f.db,f.t.id,f.u,v,at),/why.*changed/);
 linkShopifyOrder(f.db,f.t.id,f.u,{...v,reason:'Customer supplied the corrected purchase confirmation.'},at);
 assert(verifiedShopifyContext(f.db,f.t).valid);assert.equal(f.t.shopifyLink.orderName,'#0900');assert.equal(f.t.shopifyLink.invalidatedAt,undefined);assert.equal(f.t.shopifyHistory.length,3);
});
test('GS03 context panel labels retained invalidated evidence as needing review',()=>{const f=fixture();link(f);invalidateShopifyLink(f.db,f.t,f.admin,'Corrected purchase.',at);const h=ui(f);assert.match(h.api.ticketPanel(f.t),/Order verification needs review/);assert.doesNotMatch(h.api.ticketPanel(f.t),/>Order linked \(demo\)</);});
test('GS06 old refresh result cannot regress source status or attempt timestamp',()=>{const f=fixture();refreshShopify(f.db,f.admin,'uk','ready','2026-12-12T09:00:00Z');const before=structuredClone(f.db.v7.shops[0]);assert.throws(()=>refreshShopify(f.db,f.admin,'uk','unavailable',at),/newer store refresh/);assert.deepEqual(f.db.v7.shops[0],before);});
test('GS07 reviewed source version is mandatory for link operations',()=>{const f=fixture();const before=JSON.stringify(f.db);assert.throws(()=>link(f,{sourceVersion:undefined}),/reviewed version is missing/);assert.equal(JSON.stringify(f.db),before);});

for(const market of ['uk','us','fr'])test(`JR-F03 ${market} invitation stores intended language, template, sender and exact body`,()=>{
 const f=fixture(market),h=ui(f);h.api.action('v7-review',f.t.id);const expected=reviewInvitation(f.db,f.t.id);assert.match(h.state.form.html,market==='fr'?/Vous pouvez partager un avis honnête/:/You are welcome to share an honest review/);h.state.form.callback({type:'store',language:f.s.language});const r=f.db.v7.reviews[0];assert.equal(r.language,f.s.language);assert.equal(r.sender,f.s.email);assert.equal(r.templateVersion,1);assert.equal(r.body,expected.body);h.api.action('v7-review-outcome',r.id+'|submitted');assert.equal(r.status,'Invitation recorded (demo)');assert.equal(r.deliveryStatus,'Delivery not confirmed — demonstration only');
});
test('JR-F03 language change rerenders preview and preserves selected approved template evidence',()=>{const f=fixture('fr'),h=ui(f);h.api.action('v7-review',f.t.id);h.state.nodes.get('#v7-review-language').onchange({target:{value:'English'}});assert.match(h.state.form.html,/You are welcome/);h.state.form.callback({type:'store',language:'English'});assert.equal(f.db.v7.reviews[0].templateId,'phoenix-store-en');assert.equal(f.db.v7.reviews[0].sender,f.s.email);});
test('JR-F03 unsupported language rejected before queue or audit mutation',()=>{const f=fixture(),before=JSON.stringify(f.db);assert.throws(()=>queue(f,'store',{language:'Unknown'}),/English or French/);assert.equal(JSON.stringify(f.db),before);});
test('JR-F02 normal preference dialog records opt-out, immutable history and blocks further requests',()=>{const f=fixture(),h=ui(f);h.api.action('v7-review',f.t.id);assert.match(h.state.form.html,/Review contact preference/);h.api.action('v7-review-preference',f.t.id);h.state.form.callback({preference:'Do not request reviews',reason:'Customer asked not to receive review invitations.'});assert.equal(f.c.reviewOptOut,true);assert.equal(f.c.reviewPreferenceHistory[0].actorId,f.u.id);assert.match(h.state.form.html,/Do not request reviews/);assert.equal(h.state.nodes.get('#edit-form button[type=submit]').disabled,true);assert.throws(()=>queue(f),/opted out/);});
test('JR-F02 opt-out pauses unsent invitations without erasing invitation or remedy history',()=>{const f=fixture(),r=queue(f);preference(f,true);assert.equal(r.status,'Paused for customer preference');assert.equal(f.t.status,'Resolved');assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'submitted',at),/current state/);cancelLocalReview(f.db,r.id,f.u,at);assert.equal(r.status,'Cancelled locally');assert.equal(f.c.reviewPreferenceHistory.length,1);});
test('JR-F02 later customer permission never clears other email or provider restrictions',()=>{const f=fixture();f.c.emailOptOut=true;preference(f,true);preference(f,false,{reason:'Customer explicitly permits review requests again.'});assert.equal(f.c.reviewOptOut,false);assert.equal(f.c.emailOptOut,true);assert.equal(f.c.reviewPreferenceHistory.length,2);assert.throws(()=>queue(f),/opted out/);});
test('JR-F02 stale preference edits and whitespace reasons cannot change customer state',()=>{const f=fixture();preference(f,true);const before=JSON.stringify(f.db);assert.throws(()=>preference(f,false,{baseVersion:0}),/changed/);assert.throws(()=>preference(f,false,{reason:'  '}),/instruction/);assert.equal(JSON.stringify(f.db),before);});
test('JR-F02 customer market and active permission are rechecked at preference save',()=>{const f=fixture();f.u.scope='United States';assert.throws(()=>preference(f,true),/permission/);f.u.scope='All markets';f.u.status='Inactive';assert.throws(()=>preference(f,true),/permission/);assert.equal(f.c.reviewOptOut,undefined);});
test('JR-F02 opt-out after submitted/unknown outcome requests provider check, never claims recall',()=>{for(const state of ['submitted','unknown']){const f=fixture(),r=queue(f);simulateReviewResult(f.db,r.id,f.u,state,at);const before=r.status;preference(f,true);assert.equal(r.status,before);assert(r.vendorCheckRequired);}});
test('JR-F04 unsupported scheduled input is explicitly rejected instead of silently ignored',()=>{const f=fixture();assert.throws(()=>queue(f,'store',{scheduledAt:'2026-12-20T08:00:00Z'}),/not available/);assert.equal(f.db.v7.reviews.length,0);});
test('JR-F05 synthetic review chronology cannot predate resolution or queue',()=>{const f=fixture();assert.throws(()=>queueReview(f.db,f.t.id,f.u,{type:'store',storeId:'uk',baseVersion:f.t.version},'2000-01-01T00:00:00Z'),/precede ticket resolution/);const r=queue(f);assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'submitted','2000-01-01T00:00:00Z'),/precede the queued request/);assert.equal(r.status,'Queued locally');});

test('GS03/JR-F01 actual protected-order approval callback invalidates purchase and pauses old target',()=>{
 const f=fixture();link(f);const r=queue(f,'product');
 f.t.status='In progress';const req=protection.requestCorrection(f.db,f.u,{field:'order',ticketId:f.t.id,customerId:f.c.id,order:'#0900',baseVersion:f.t.version,reason:'Customer supplied a corrected order.'},at);
 const source=readFileSync(new URL('../dist/portal.js',import.meta.url),'utf8'),start=source.indexOf('function reviewCorrection('),end=source.indexOf('function ',start+10);let form;
 const ctx={...protection,db:f.db,user:()=>f.admin,customer:id=>f.db.customers.find(c=>c.id===id),ticket:id=>f.db.tickets.find(t=>t.id===id),formModal:(title,html,label,cb)=>form={title,html,label,cb},esc:String,sel:()=>'',area:()=>'',writable:(grant,t,options)=>requireAction(f.db,f.admin,grant,t,options),required:value=>{const s=String(value||'').trim();if(!s)throw Error('Required evidence');return s;},invalidateShopifyLink,now:()=>at,log:(t,type,text)=>v7Log(f.db,t,f.admin,type,text,at),person:()=>f.admin.name,actor:f.admin.id,adminLog:()=>{},close:()=>{},render:()=>{},toast:()=>{}};
 vm.runInNewContext(source.slice(start,end)+';globalThis.run=reviewCorrection;',ctx);ctx.run(req.id);form.cb({result:'Approve',note:'The supplied order is correct; re-verification is required.'});
 assert.equal(f.t.order,'#0900');assert(f.t.shopifyLink.invalidatedAt);assert.equal(r.status,'Paused for purchase correction');assert.equal(f.db.corrections.at(-1).status,'Approved');assert(!reviewEligibility(f.db,f.t.id,f.u,'product').eligible);assert.throws(()=>simulateReviewResult(f.db,r.id,f.u,'submitted',at),/current state/);
});
test('JR-F01 actual classification correction invalidates verified affected item without erasing history',()=>{
 const f=fixture();link(f);const r=queue(f,'product'),node=f.db.categoryNodes.find(n=>n.name==='Compatibility');
 classifyTicketRecord(f.db,f.t,f.admin,{baseVersion:f.t.version,queryTypeId:node.queryTypeId,mainCategoryId:node.parentId,childCategoryId:node.id,productId:'SKU-2',reason:'Customer confirmed a different affected product.'},at);
 assert.equal(f.t.productId,'SKU-2');assert(f.t.shopifyLink.invalidatedAt);assert.equal(f.t.shopifyLink.portalProductId,'SKU-1');assert.equal(r.status,'Paused for purchase correction');assert.equal(f.t.classificationHistory.length,1);assert(!reviewEligibility(f.db,f.t.id,f.u,'product').eligible);
});
test('JR-F06 complete JSON retains preferences, localized invitation and purchase invalidation evidence',()=>{
 const f=fixture('fr');link(f);const r=queue(f,'product');preference(f,true);invalidateShopifyLink(f.db,f.t,f.admin,'Purchase corrected after local invitation.',at);
 const data=demoDataExport(f.db,f.admin,at).datasets,c=data.customers.find(c=>c.id===f.c.id),review=data.reviews.find(x=>x.id===r.id),t=data.tickets.find(t=>t.ticket_id===f.t.id);
 assert.equal(c.reviewOptOut,true);assert.equal(c.reviewPreferenceVersion,1);assert.equal(c.reviewPreferenceHistory[0].after.reviewOptOut,true);assert.equal(c.reviewPreferenceHistory[0].actorId,f.u.id);
 assert.equal(review.language,'French');assert.equal(review.sender,f.s.email);assert.equal(review.templateId,'phoenix-product-fr');assert.match(review.body,/Vous pouvez partager/);assert.equal(t.shopify_link_snapshot.invalidatedAt,at);assert.equal(t.shopify_link_history.at(-1).after.invalidationReason,'Purchase corrected after local invitation.');
});
