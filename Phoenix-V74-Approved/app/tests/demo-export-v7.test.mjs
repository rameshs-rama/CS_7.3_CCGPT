import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {initialiseFinance} from '../dist/finance.js';
import {initialiseReturnHistory} from '../dist/rma-waivers.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initEmail,markEmailReviewed,queueReply,simulateReplyResult} from '../dist/email-v7.js';
import {initShopify} from '../dist/shopify-v7.js';
import {initReviews} from '../dist/reviews-v7.js';
import {initAIAccess} from '../dist/access-v7.js';
import {initKnowledge} from '../dist/knowledge-v7.js';
import {initAI} from '../dist/ai-assist-v7.js';
import {initOnboarding} from '../dist/onboarding-v7.js';
import {initCloudTalk} from '../dist/cloudtalk-v7.js';
import {initialiseCategorySnapshots} from '../dist/category-analytics.js';
import {demoDataExport,communicationExportRows,csvText} from '../dist/cs-records.js';
const at='2026-12-11T12:00:00Z';
function fixture(){const db=seed();initialiseCatalog(db);initialiseOperations(db,at);prepareV7(db,at);initialiseFinance(db);db.returns.forEach(initialiseReturnHistory);initAIAccess(db,at);initKnowledge(db,at);initShopify(db,at);initReviews(db,at);const admin=db.users.find(u=>u.id==='U1'),agent=db.users.find(u=>u.id==='U2');new TaskBook(db,{clock:()=>at,actor:()=>agent}).seed();initEmail(db,at);initAI(db,at);initOnboarding(db,at);initCloudTalk(db);initialiseCategorySnapshots(db,at);return {db,admin,agent};}
test('complete demo export is canonical Super Admin only, not a grant-only imitation',()=>{const {db,admin}=fixture();for(const user of db.users.filter(u=>u!==admin))assert.throws(()=>demoDataExport(db,user,at),/Super Admin/);db.roles.push({id:'all-grants',grants:[...db.roles.find(r=>r.id==='super').grants]});db.users.push({id:'copy',name:'Copy',status:'Active',roles:['all-grants']});assert.throws(()=>demoDataExport(db,db.users.at(-1),at),/Super Admin/);assert(demoDataExport(db,admin,at).metadata.simulation);});
test('inactive, revoked and forged stale admin identities cannot export',()=>{const {db,admin}=fixture(),stale=structuredClone(admin);admin.status='Inactive';assert.throws(()=>demoDataExport(db,stale,at));admin.status='Active';admin.roles=['cs'];assert.throws(()=>demoDataExport(db,stale,at));assert.throws(()=>demoDataExport(db,{id:'missing',roles:['super'],status:'Active'},at));admin.roles=['super'];db.roles.find(r=>r.id==='super').grants=[];assert.throws(()=>demoDataExport(db,admin,at));});
test('export rejects live connections and malformed dates without mutation',()=>{const {db,admin}=fixture();db.v7.onboarding.ai.liveConnected=true;const before=JSON.stringify(db);assert.throws(()=>demoDataExport(db,admin,at),/demonstration/);assert.equal(JSON.stringify(db),before);db.v7.onboarding.ai.liveConnected=false;assert.throws(()=>demoDataExport(db,admin,'invalid'));});
test('all manifest row counts match datasets and stable links remain resolvable',()=>{const {db,admin}=fixture(),out=demoDataExport(db,admin,at);assert(out.manifest.length>=30);for(const x of out.manifest)assert.equal(x.rows,out.datasets[x.dataset].length);const tids=new Set(out.datasets.tickets.map(t=>t.ticket_id)),cids=new Set(out.datasets.customers.map(c=>c.id));assert(out.datasets.tickets.every(t=>cids.has(t.customer_id)));for(const key of ['serviceRequests','returns','refunds','followups','disputes'])assert(out.datasets[key].every(r=>tids.has(r.ticketId)));assert.equal(out.metadata.restorableBackup,false);assert.equal(out.datasets.gmailSetup.length,3);assert.equal(out.datasets.callSettings[0].liveConnected,false);});
test('unclassified inbound email category references resolve to an export-only intake marker',()=>{
 const {db,admin}=fixture(),before=JSON.stringify(db),out=demoDataExport(db,admin,at),categories=out.datasets.categories;
 const inbound=out.datasets.tickets.filter(t=>t.type==='Unclassified'&&t.channel==='Email');
 assert.equal(inbound.length,4);assert(inbound.every(t=>t.category_id==='CAT-15'));
 assert.equal(categories.filter(c=>c.id==='CAT-15').length,1);
 assert.deepEqual(categories.find(c=>c.id==='CAT-15'),{id:'CAT-15',name:'Needs classification',queryTypeId:null,parentId:null,active:false,deleted:false,classificationMarker:true,selectable:false});
 const ids=new Set(categories.map(c=>c.id));assert(out.datasets.tickets.every(t=>!t.category_id||ids.has(t.category_id)));
 assert(categories.every(c=>!c.parentId||ids.has(c.parentId)));
 assert.equal(out.manifest.find(m=>m.dataset==='categories').rows,categories.length);
 assert.equal(JSON.stringify(db),before);assert(!db.categoryNodes.some(c=>c.id==='CAT-15'));
 assert.equal(db.masters.Categories.find(c=>c.id==='CAT-15').name,'Needs classification');
});

test('Shopify JSON includes only eligible Phoenix source rows from the three configured stores',()=>{const {db,admin}=fixture();db.v7.orders.push({...structuredClone(db.v7.orders[0]),id:'EVIL-SOURCE',sourceDomain:'unrelated.example.com'});const orders=demoDataExport(db,admin,at).datasets.shopifyOrders;assert(orders.length>0);assert(!orders.some(o=>o.id==='EVIL-SOURCE'||o.id==='shopify-demo-uk-1999'));assert(orders.flatMap(o=>o.lines).every(l=>l.eligible===true&&l.brand==='Phoenix Gravity Water Filters'));});
test('test tickets and their messages, tasks and service records are excluded',()=>{const {db,admin}=fixture(),t=db.tickets.find(t=>!t.test);t.test=true;db.requests.push({id:'TEST-REQ',ticketId:t.id});db.tasks.push({id:'TEST-TASK',ticketId:t.id});db.v7.messages.push({id:'TEST-MSG',ticketId:t.id,direction:'inbound',text:'Hidden test text'});const out=demoDataExport(db,admin,at);assert(!out.datasets.tickets.some(r=>r.ticket_id===t.id));assert(!out.datasets.serviceRequests.some(r=>r.id==='TEST-REQ'));assert(!out.datasets.followups.some(r=>r.id==='TEST-TASK'));assert(!out.datasets.communications.some(r=>r.source_message_id==='TEST-MSG'));});
test('allowlist excludes injected credentials at top level, connector setup and nested history',()=>{const {db,admin}=fixture();db.secret='TOP_SECRET';db.users[0].password='USER_SECRET';db.v7.onboarding.ai.apiKey='SETUP_SECRET';db.v7.onboarding.gmail[0].refreshToken='MAIL_SECRET';db.v7.cloudtalk.config.secret='CALL_SECRET';db.tickets[0].evidence=[{name:'Safe evidence',apiKey:'EVIDENCE_SECRET',credentials:{value:'NESTED_SECRET'}}];db.returns[0].receiptHistory.push({at,items:[],apiKey:'RECEIPT_SECRET',before:{password:'BEFORE_SECRET'},headers:{Authorization:'HEADER_SECRET'}});db.v7.ai.events.push({at,type:'Event',before:{secret:'AUDIT_SECRET',provider:'OpenAI'}});const json=JSON.stringify(demoDataExport(db,admin,at));for(const s of ['TOP_SECRET','USER_SECRET','SETUP_SECRET','MAIL_SECRET','CALL_SECRET','EVIDENCE_SECRET','NESTED_SECRET','RECEIPT_SECRET','BEFORE_SECRET','HEADER_SECRET','AUDIT_SECRET'])assert(!json.includes(s),s);assert(json.includes('Safe evidence'));assert(json.includes('OpenAI'));});
test('receipt history and full authorised finance attempt evidence are retained',()=>{const {db,admin}=fixture(),r=db.refunds[0];r.attempts.push({id:'ATT-EXAMPLE',refundId:r.id,ledgerId:r.ledgerId,amount:12,result:'Failed',reference:'Demo external result',proof:'Reconciled demo evidence',actorId:admin.id,at,history:[{at,actorId:admin.id,result:'Outcome unknown',proof:'Awaiting reconciliation'}]});db.returns[0].receiptHistory.push({at,actorId:admin.id,items:[{lineId:'L1',expected:2,received:1}],proof:'Parcel photo'});const out=demoDataExport(db,admin,at);const x=out.datasets.refunds.find(x=>x.id===r.id);assert.equal(x.status,r.status);assert.equal(x.ledgerId,r.ledgerId);assert.deepEqual(x.authorization,r.authorization);assert.equal(x.attempts.at(-1).proof,'Reconciled demo evidence');assert.equal(x.attempts.at(-1).history[0].result,'Outcome unknown');assert.equal(out.datasets.returns[0].receiptHistory.at(-1).items[0].received,1);});
test('CloudTalk call identity, handover, events, followups and setup provenance are retained',()=>{const {db,admin}=fixture();db.v7.cloudtalk.calls.push({id:'CALL-1',callUuid:'CALL-UUID',ticketId:db.tickets[0].id,customerId:db.tickets[0].customerId,marketId:'us',agentUserId:'U3',originalAgentUserId:'U2',providerAgentId:'demo-1',status:'Missed',version:2,simulated:true,followupRequired:true,note:'Callback needed',history:[{at,actorId:'U1',previousAgentUserId:'U2',agentUserId:'U3',reason:'Shift handover'}],events:[{eventId:'EV-1',callUuid:'CALL-UUID',outcome:'Missed',at,fingerprint:'INTERNAL_FINGERPRINT'}]});db.v7.cloudtalk.events.push({at,actorId:'U1',type:'Setup',handoverReason:'Shift changed',after:{agentUserId:'U3',providerAgentId:'demo-2',liveConnected:false}});const out=demoDataExport(db,admin,at);assert.equal(out.datasets.calls[0].originalAgentUserId,'U2');assert.equal(out.datasets.calls[0].history[0].reason,'Shift handover');assert.equal(out.datasets.calls[0].events[0].eventId,'EV-1');assert.equal(out.datasets.callEvents[0].after.agentUserId,'U3');assert(!JSON.stringify(out).includes('INTERNAL_FINGERPRINT'));});
test('communications attribution is preserved while restricted exports omit knowledge bodies',()=>{const {db}=fixture(),t=db.tickets[0];db.v7.messages.push({id:'ATTR-1',direction:'outbound',ticketId:t.id,text:'Reply body',attribution:{kind:'ai-assisted-demo',label:'AI-assisted demo',originalText:'Draft',approvedText:'Approved',finalText:'Reply body',sources:[{id:'KB-1',version:2,body:'INTERNAL_ARTICLE',title:'Article',apiKey:'SECRET'}],generatedBy:{id:'U2',name:'Rithika',password:'SECRET'},model:null,promptVersion:null,templateVersion:'demo-acknowledgement-v1'}});const restricted=communicationExportRows(db),full=communicationExportRows(db,db.tickets,{includeKnowledge:true});assert(!JSON.stringify(restricted).includes('INTERNAL_ARTICLE'));assert(JSON.stringify(full).includes('INTERNAL_ARTICLE'));assert(!JSON.stringify(full).includes('SECRET'));assert.equal(full.find(r=>r.source_message_id==='ATTR-1').reply_origin,'ai-assisted-demo');});
test('JSON export keeps quoted multiline business text and detaches output from live demo state',()=>{const {db,admin}=fixture();db.tickets[0].description='=SUM(1,2)\nCustomer said "please help" · परीक्षण';const before=JSON.stringify(db),out=demoDataExport(db,admin,at),parsed=JSON.parse(JSON.stringify(out));assert.equal(parsed.datasets.tickets[0].customer_message,db.tickets[0].description);assert.equal(JSON.stringify(db),before);out.datasets.customers[0].name='Changed export copy';assert.notEqual(db.customers[0].name,'Changed export copy');assert(csvText(out.datasets.tickets).includes('"\'=SUM(1,2)'));
});

// Actual downloaded CSV/JSON parity regression from the published partial-waiver journey.
test('complete JSON retains exact service remedy confirmation and waiver notice occurrence time',()=>{
 const {db,admin}=fixture(),request=db.requests.find(r=>r.id==='AR-611'),ret=db.returns.find(r=>r.ticketId===request.ticketId);
 request.confirmation={requestId:request.id,revision:request.revision,actorId:'U2',actor:'Rithika',occurredAt:'2026-12-11T15:30:00+05:30',recordedAt:at,evidence:'Customer remedy verified without inventing a payment'};
 ret.waivers=[{id:'WV-JSON-PARITY',returnId:ret.id,ticketId:request.ticketId,status:'Approved',customerNotice:{actorId:'U2',actor:'Rithika',occurredAt:'2026-12-11T14:30:00+05:30',recordedAt:at,evidence:'Customer informed of collection-only exception'}}];
 const out=demoDataExport(db,admin,at);
 assert.deepEqual(out.datasets.serviceRequests.find(r=>r.id===request.id).confirmation,request.confirmation);
 assert.deepEqual(out.datasets.returnWaivers.find(r=>r.id==='WV-JSON-PARITY').customerNotice,ret.waivers[0].customerNotice);
});

test('JSON review projection preserves populated business provenance across every operational dataset',()=>{
 const {db,admin}=fixture(),r=db.requests.find(r=>r.id==='AR-611'),ret=db.returns.find(x=>x.ticketId===r.ticketId);
 r.itemLines=[{productId:'SKU-1',quantity:1}];r.replacementLines=[{productId:'SKU-4',quantity:1}];r.requesterId='U2';r.approverId='U4';
 db.customers[0].provisional=true;db.tickets[0].events.push({at,actorId:'U2',emailMessageId:'MSG-BUSINESS-EVIDENCE',type:'Email reviewed'});
 ret.waivers=[{id:'WV-PROVENANCE',ticketId:r.ticketId,returnId:ret.id,owner:'Naveen',due:at,version:2,roles:['manager']}];
 db.refunds[0].requesterId='U2';db.refunds[0].sourceHistoryIncomplete=true;
 db.disputes[0].providerDeadline=at;db.disputes[0].version=2;db.disputes[0].history=[{at,after:{providerDeadline:at}}];
 db.tasks[0].history.push({at,type:'Missed',deadline:at});
 const out=demoDataExport(db,admin,at);
 const req=out.datasets.serviceRequests.find(x=>x.id===r.id);for(const k of ['itemLines','replacementLines','requesterId','approverId'])assert.deepEqual(req[k],r[k],k);
 assert.equal(out.datasets.customers[0].provisional,true);assert(out.datasets.tickets.some(t=>t.category_snapshot?.unclassified===true));
 assert(out.datasets.activities.some(e=>e.emailMessageId==='MSG-BUSINESS-EVIDENCE'));
 const waiver=out.datasets.returnWaivers.find(x=>x.id==='WV-PROVENANCE');for(const k of ['owner','due','version','roles'])assert.deepEqual(waiver[k],ret.waivers[0][k],k);
 assert.equal(out.datasets.refunds[0].requesterId,'U2');assert.equal(out.datasets.refunds[0].sourceHistoryIncomplete,true);
 assert.equal(out.datasets.disputes[0].providerDeadline,at);assert.equal(out.datasets.disputes[0].version,2);assert.equal(out.datasets.disputes[0].history[0].after.providerDeadline,at);
 assert.equal(out.datasets.followups[0].history.at(-1).deadline,at);
});
