import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations} from '../dist/operations.js';
import {initEmail,receiveEmail,queueReply,simulateReplyResult,demoEmailScenario,classifyEmailTicket,markEmailReviewed,sampleEmailScenario,EMAIL_SCENARIOS} from '../dist/email-v7.js';
const at='2026-12-10T10:00:00Z';
function fixture(){const db=seed();initialiseCatalog(db);initialiseOperations(db,at);db.v7={audit:[]};for(const r of db.roles)if(['super','cs','head','cm'].includes(r.id))r.grants.push('emailSend','reviewSend');db.roles[0].grants.push('integrationsManage');initEmail(db,at);return db;}
function work(db){const t=db.tickets.find(t=>t.email?.threadId==='demo-v7-new-uk'),u=db.users.find(u=>u.id==='U2');t.worker=u.name;t.workerId=u.id;return {t,u};}
function send(db){const {t,u}=work(db);return {t,u,o:queueReply(db,t.id,u,{text:'Here are the details.',baseVersion:t.version,finalConfirmed:true},at)};}

test('initialization creates four unclassified tickets, two conversation updates, and is idempotent',()=>{
 const db=fixture(),newTickets=db.tickets.filter(t=>t.id.startsWith('EMAIL-'));
 assert.equal(newTickets.length,4);assert.equal(db.v7.messages.length,8);
 for(const t of newTickets){assert.equal(t.status,'Open');assert.equal(t.categoryId,'CAT-15');assert.equal(t.type,'Unclassified');assert.equal(t.order,'');assert.equal(t.email.orderVerified,false);assert.equal(t.worker,'');assert.ok(db.tasks.some(task=>task.ticketId===t.id&&task.step==='email-initial-classification'));}
 const before=JSON.stringify(db);initEmail(db,at);assert.equal(JSON.stringify(db),before);
});
test('duplicate notification has no ticket, customer, event or task side effect',()=>{
 const db=fixture(),before=JSON.stringify(db),r=receiveEmail(db,demoEmailScenario('duplicate-notification',at),db.users[1],at);
 assert.equal(r.duplicate,true);assert.equal(JSON.stringify(db),before);
});
test('provider message identifiers are isolated per mailbox',()=>{
 const db=fixture(),m=demoEmailScenario('new-inquiry',at);m.mailboxId='fr';const r=receiveEmail(db,m,db.users[1],at);assert.equal(r.created,true);assert.equal(r.ticket.country,'France');
});
test('known customer history matches but ambiguous households are not silently merged',()=>{
 const db=fixture(),known=db.tickets.find(t=>t.email?.threadId==='demo-v7-new-us'),shared=db.tickets.find(t=>t.email?.threadId==='demo-v7-new-shared');
 assert.equal(known.customerId,'CUS-309');assert.equal(known.order,'');assert.equal(known.email.orderVerified,false);
 assert.deepEqual(shared.email.candidateCustomerIds,['CUS-520','CUS-521']);assert.ok(!shared.email.candidateCustomerIds.includes(shared.customerId));
});
test('domestic, auto-mail, spam and unapproved mailboxes enter exceptions without tickets',()=>{
 const db=fixture(),before=db.tickets.length;
 for(const m of [demoEmailScenario('domestic',at),demoEmailScenario('auto-reply',at),{...demoEmailScenario('new-inquiry',at),id:'spam',spam:true},{...demoEmailScenario('new-inquiry',at),id:'outside',mailboxId:'rama'}])assert.equal(receiveEmail(db,m,db.users[1],at).exception,true);
 assert.equal(db.tickets.length,before);assert.equal(db.v7.outbox.length,0);
});
test('known thread preserves approvals and closed lifecycle, and mismatched sender is held',()=>{
 const db=fixture(),t=db.tickets.find(t=>t.id==='DEMO-041');assert.equal(t.status,'Closed');assert.equal(t.email.replyAttention,true);assert.ok(t.resolvedAt);
 const old=db.tickets.find(t=>t.id==='DEMO-104'),requests=JSON.stringify(db.requests),status=old.status,version=old.version;
 const r=receiveEmail(db,{...demoEmailScenario('existing-reply',at),id:'foreign-sender',from:'stranger@example.com'},db.users[1],at);
 assert.equal(r.exception,true);assert.equal(old.version,version);assert.equal(old.status,status);assert.equal(JSON.stringify(db.requests),requests);
});
test('correct country sender and original conversation recipient are fixed by the model',()=>{
 const db=fixture(),{t,u}=work(db),o=queueReply(db,t.id,u,{text:'Details',baseVersion:t.version,from:'wrong@example.com',to:'wrong@example.com',cc:['copy@example.com'],finalConfirmed:true},at);
 assert.equal(o.from,'support@phoenixwaterfilters.co.uk');assert.equal(o.to,'alex.gravity@example.com');assert.deepEqual(o.cc,['copy@example.com']);assert.equal(o.status,'Queued');assert.equal(o.simulated,true);
});
test('stale version, lost claim, blank text and invalid CC never queue',()=>{
 const db=fixture(),{t,u}=work(db);
 assert.throws(()=>queueReply(db,t.id,u,{text:'reply',baseVersion:t.version-1},at),/changed/);
 t.worker='Another agent';t.workerId='U3';assert.throws(()=>queueReply(db,t.id,u,{text:'reply',baseVersion:t.version},at),/Claim/);t.worker=u.name;t.workerId=u.id;
 assert.throws(()=>queueReply(db,t.id,u,{text:'  ',baseVersion:t.version},at),/Write/);
 assert.throws(()=>queueReply(db,t.id,u,{text:'reply',baseVersion:t.version,cc:'valid@example.com\r\nBcc:other@example.com'},at),/CC/);assert.equal(db.v7.outbox.length,0);
});
test('send needs current stored active identity, read, work, send grant and market scope',()=>{
 const db=fixture(),{t,u}=work(db),attempt=()=>queueReply(db,t.id,u,{text:'reply',baseVersion:t.version},at);
 u.scope='France';assert.throws(attempt,/permission/);u.scope='All markets';
 u.status='Inactive';assert.throws(()=>queueReply(db,t.id,{...u,status:'Active'},{text:'reply',baseVersion:t.version},at),/active/);u.status='Active';
 const cs=db.roles.find(r=>r.id==='cs');for(const grant of ['emailSend','read','work']){cs.grants=cs.grants.filter(g=>g!==grant);assert.throws(attempt,/permission/);cs.grants.push(grant);}
});
test('paused or tampered mailbox and closed tickets cannot queue replies',()=>{
 const db=fixture(),{t,u}=work(db),attempt=()=>queueReply(db,t.id,u,{text:'reply',baseVersion:t.version,finalConfirmed:true},at),m=db.v7.mailboxes[0];
 m.status='Paused';assert.throws(attempt,/not connected/);m.status='Connected';m.email='domestic@example.com';assert.throws(attempt,/approved/);m.email='support@phoenixwaterfilters.co.uk';t.status='Closed';assert.throws(attempt,/Reopen/);
});
test('unknown outcome blocks all resends until reconciliation and never resolves ticket',()=>{
 const db=fixture(),{t,u,o}=send(db),status=t.status,requests=JSON.stringify(db.requests);
 simulateReplyResult(db,o.id,u,'unknown',at);assert.equal(o.status,'Outcome unknown');
 assert.throws(()=>queueReply(db,t.id,u,{text:'Retry same reply',baseVersion:t.version},at),/unknown/);
 simulateReplyResult(db,o.id,u,'accepted',at);assert.equal(t.status,status);assert.equal(t.resolvedAt,null);assert.equal(t.remedyConfirmed,undefined);assert.equal(JSON.stringify(db.requests),requests);
 assert.equal(db.v7.messages.filter(m=>m.direction==='outbound').length,1);const before=JSON.stringify(db);simulateReplyResult(db,o.id,u,'accepted',at);assert.equal(JSON.stringify(db),before);assert.throws(()=>simulateReplyResult(db,o.id,u,'failed',at),/final/);
});
test('failed attempt permits explicit fresh queue and retains both attempts',()=>{
 const db=fixture(),{t,u,o}=send(db);simulateReplyResult(db,o.id,u,'failed',at);const retry=queueReply(db,t.id,u,{text:o.text,baseVersion:t.version,finalConfirmed:true},at);assert.notEqual(retry.id,o.id);assert.equal(db.v7.outbox.length,2);assert.equal(o.status,'Failed');
});
test('result simulation requires original sender or integration admin and current permissions',()=>{
 const db=fixture(),{u,o}=send(db);assert.throws(()=>simulateReplyResult(db,o.id,db.users[2],'accepted',at),/sending agent/);u.status='Inactive';assert.throws(()=>simulateReplyResult(db,o.id,u,'accepted',at),/active/);assert.equal(o.status,'Queued');simulateReplyResult(db,o.id,db.users[0],'accepted',at);assert.equal(o.status,'Accepted');
});
test('attachments remain metadata with explicit scan state and chronology is preserved',()=>{
 const db=fixture(),m={...demoEmailScenario('new-inquiry',at),id:'attachment',threadId:'attachment',receivedAt:'2026-12-09T09:00:00Z',attachments:[{name:'photo.jpg',size:321,type:'image/jpeg'},{name:'blocked.exe',status:'Blocked'}]};
 const r=receiveEmail(db,m,db.users[1],at);assert.equal(r.message.attachments[0].status,'Pending scan');assert.equal(r.message.attachments[1].status,'Blocked');assert.equal(r.ticket.received,'2026-12-09T09:00:00.000Z');assert.equal(r.ticket.created,'2026-12-10T10:00:00.000Z');
 assert.throws(()=>receiveEmail(db,{...m,id:'future',receivedAt:'2027-01-01'},db.users[1],at),/future/);
});
function selection(db,t){const main=db.categoryNodes.find(n=>!n.parentId&&n.active&&!n.deleted),child=db.categoryNodes.find(n=>n.parentId===main.id&&n.active&&!n.deleted);return {baseVersion:t.version,queryTypeId:main.queryTypeId,mainCategoryId:main.id,childCategoryId:child?.id||'',productId:'SKU-1'};}
test('demo contracts expose no live connection, message review flags and outbox timestamps',()=>{
 const db=fixture();for(const m of db.v7.mailboxes){assert.equal(m.simulated,true);assert.equal(m.liveConnected,false);}
 for(const m of db.v7.messages){assert.equal(typeof m.unread,'boolean');assert.equal(typeof m.needsReview,'boolean');assert.ok(m.customerId);}
 const {u,o}=send(db);assert.equal(o.createdAt,o.queuedAt);simulateReplyResult(db,o.id,u,'unknown','2026-12-10T10:01:00Z');assert.equal(o.updatedAt,'2026-12-10T10:01:00.000Z');
 assert.ok(EMAIL_SCENARIOS.includes('domestic'));assert.deepEqual(sampleEmailScenario('new-inquiry',at),demoEmailScenario('duplicate-notification',at));
});
test('CS initial classification records controlled fields and only completes its initial review task',()=>{
 const db=fixture(),{t,u}=work(db),original=t.description,subject=t.subject,requests=JSON.stringify(db.requests),messages=db.v7.messages.filter(m=>m.ticketId===t.id).map(m=>m.text);
 const unrelated={id:'UNRELATED',ticketId:t.id,sourceType:'ticket',step:'followup',status:'open',title:'Keep this obligation',ownerId:u.id,dueAt:'2026-12-11T10:00:00Z',history:[]};db.tasks.push(unrelated);
 const result=classifyEmailTicket(db,t.id,u,selection(db,t),at);
 assert.equal(result,t);assert.notEqual(t.categoryId,'CAT-15');assert.equal(t.type,db.masters['Query Types'].find(q=>q.id===t.queryTypeId).name);assert.equal(t.productId,'SKU-1');assert.equal(t.email.needsReview,false);assert.equal(t.email.initialClassification,false);
 assert.equal(t.status,'Open');assert.equal(t.resolvedAt,null);assert.equal(t.order,'');assert.equal(t.email.orderVerified,false);assert.equal(t.description,original);assert.equal(t.subject,subject);assert.equal(JSON.stringify(db.requests),requests);assert.deepEqual(db.v7.messages.filter(m=>m.ticketId===t.id).map(m=>m.text),messages);
 assert.equal(db.tasks.find(task=>task.ticketId===t.id&&task.step==='email-initial-classification').status,'completed');assert.equal(unrelated.status,'open');assert.equal(t.classificationHistory.length,1);
 assert.throws(()=>classifyEmailTicket(db,t.id,u,selection(db,t),at),/manager/);
});
test('classification requires current claim, version and stored scoped read/work/emailSend access',()=>{
 const db=fixture(),{t,u}=work(db),attempt=()=>classifyEmailTicket(db,t.id,u,selection(db,t),at);
 assert.throws(()=>classifyEmailTicket(db,t.id,u,{...selection(db,t),baseVersion:t.version-1},at),/changed/);
 t.worker='Other';t.workerId='U3';assert.throws(attempt,/Claim/);t.worker=u.name;t.workerId=u.id;u.scope='France';assert.throws(attempt,/permission/);u.scope='All markets';
 for(const grant of ['read','work','emailSend']){const role=db.roles.find(r=>r.id==='cs');role.grants=role.grants.filter(g=>g!==grant);assert.throws(attempt,/permission/);role.grants.push(grant);}
 u.status='Inactive';assert.throws(()=>classifyEmailTicket(db,t.id,{...u,status:'Active'},selection(db,t),at),/active/);assert.equal(t.type,'Unclassified');
});
test('classification rejects free text, mismatched or archived hierarchy and incompatible products atomically',()=>{
 for(const mutate of [
  (db,v)=>v.queryTypeId='Complaint free text',
  (db,v)=>v.mainCategoryId='Unknown main',
  (db,v)=>v.childCategoryId='Unknown child',
  (db,v)=>db.categoryNodes.find(n=>n.id===v.mainCategoryId).active=false,
  (db,v)=>db.masters.Products.find(p=>p.id===v.productId).active=false,
  (db,v)=>db.masters.Products.find(p=>p.id===v.productId).brand='Different brand'
 ]){const db=fixture(),{t,u}=work(db),v=selection(db,t);mutate(db,v);const before=JSON.stringify(db);assert.throws(()=>classifyEmailTicket(db,t.id,u,v,at));assert.equal(JSON.stringify(db),before);}
});
test('classification cannot overwrite approved service scope or classify closed tickets',()=>{
 const db=fixture(),{t,u}=work(db);db.requests.push({id:'GUARD',ticketId:t.id,status:'Approved'});assert.throws(()=>classifyEmailTicket(db,t.id,u,selection(db,t),at),/approved/);db.requests.pop();t.status='Closed';assert.throws(()=>classifyEmailTicket(db,t.id,u,selection(db,t),at),/Reopen/);
});
test('reply to an existing email conversation keeps its country sender and active service state',()=>{
 const db=fixture(),t=db.tickets.find(t=>t.id==='DEMO-104'),u=db.users[1];t.worker=u.name;t.workerId=u.id;const status=t.status,requests=JSON.stringify(db.requests);
 const o=queueReply(db,t.id,u,{baseVersion:t.version,text:'We are reviewing the returned items.',finalConfirmed:true},at);simulateReplyResult(db,o.id,u,'accepted',at);
 assert.equal(o.from,'support@phoenixwaterfilters.co.uk');assert.equal(o.to,'maya.demo@example.com');assert.equal(o.threadId,'demo-v7-existing-104');assert.equal(t.status,status);assert.equal(JSON.stringify(db.requests),requests);
});
test('initial ownership prefers eligible CS executives and uses an eligible manager fallback',()=>{
 const db=fixture();for(const t of db.tickets.filter(t=>t.id.startsWith('EMAIL-'))){assert.equal(t.owner,'Rithika');assert.equal(db.tasks.find(task=>task.ticketId===t.id&&task.step==='email-initial-classification').ownerId,'U2');}
 for(const u of db.users.filter(u=>u.roles.includes('cs')))u.status='Inactive';
 const result=receiveEmail(db,{...demoEmailScenario('new-inquiry',at),id:'fallback-owner',threadId:'fallback-owner'},db.users[0],at);
 assert.equal(result.ticket.owner,'Ramesh');assert.equal(db.tasks.find(task=>task.ticketId===result.ticket.id&&task.step==='email-initial-classification').ownerId,'U1');
});
test('initial assignment skips an out-of-market CS executive and inactive CS executive',()=>{
 const db=fixture();db.users.find(u=>u.id==='U2').scope='France';db.users.find(u=>u.id==='U3').status='Inactive';
 const result=receiveEmail(db,{...demoEmailScenario('new-inquiry',at),id:'scoped-owner',threadId:'scoped-owner'},db.users[0],at);
 assert.equal(result.ticket.owner,'Naveen');assert.equal(db.tasks.find(task=>task.ticketId===result.ticket.id&&task.step==='email-initial-classification').ownerId,'U4');
});
test('mark reviewed clears unread independently of classification, status, approvals and send permission',()=>{
 const db=fixture(),{t,u}=work(db),requests=JSON.stringify(db.requests),tasks=JSON.stringify(db.tasks),version=t.version;
 db.roles.find(r=>r.id==='cs').grants=db.roles.find(r=>r.id==='cs').grants.filter(g=>g!=='emailSend');
 markEmailReviewed(db,t.id,u,{baseVersion:version},at);
 assert.equal(t.email.unread,0);assert.equal(t.email.needsReview,true);assert.equal(t.email.initialClassification,true);assert.equal(t.type,'Unclassified');assert.equal(t.status,'Open');assert.equal(t.version,version+1);assert.equal(t.email.lastReviewedBy,u.id);
 for(const m of db.v7.messages.filter(m=>m.ticketId===t.id&&m.direction==='inbound')){assert.equal(m.unread,false);assert.equal(m.needsReview,true);assert.equal(m.reviewedBy,u.id);}
 assert.equal(JSON.stringify(db.requests),requests);assert.equal(JSON.stringify(db.tasks),tasks);assert.equal(db.v7.audit.at(-1).type,'Email conversation reviewed');
});
test('new email invalidates review version and remains unread until explicitly reviewed',()=>{
 const db=fixture(),{t,u}=work(db),version=t.version;
 receiveEmail(db,{...demoEmailScenario('new-inquiry',at),id:'new-followup',text:'Another important detail.'},u,at);
 const before=JSON.stringify(db);assert.throws(()=>markEmailReviewed(db,t.id,u,{baseVersion:version},at),/latest messages/);assert.equal(JSON.stringify(db),before);
 assert.equal(db.v7.messages.find(m=>m.id==='new-followup').unread,true);
 markEmailReviewed(db,t.id,u,{baseVersion:t.version},at);assert.equal(db.v7.messages.find(m=>m.id==='new-followup').unread,false);
});
test('mark reviewed rejects inactive, missing read/work, wrong market and lost work claim',()=>{
 const db=fixture(),{t,u}=work(db),attempt=()=>markEmailReviewed(db,t.id,u,{baseVersion:t.version},at);
 u.status='Inactive';assert.throws(()=>markEmailReviewed(db,t.id,{...u,status:'Active'},{baseVersion:t.version},at),/active/);u.status='Active';
 u.scope='France';assert.throws(attempt,/permission/);u.scope='All markets';
 for(const grant of ['read','work']){const role=db.roles.find(r=>r.id==='cs');role.grants=role.grants.filter(g=>g!==grant);assert.throws(attempt,/permission/);role.grants.push(grant);}
 t.worker='Another agent';t.workerId='U3';assert.throws(attempt,/Claim/);assert.ok(t.email.unread>0);
});
test('reviewing a closed conversation retains reply attention without reopening or resolving work',()=>{
 const db=fixture(),t=db.tickets.find(t=>t.id==='DEMO-041'),u=db.users[1],resolvedAt=t.resolvedAt;t.worker=u.name;t.workerId=u.id;
 assert.equal(t.email.replyAttention,true);markEmailReviewed(db,t.id,u,{baseVersion:t.version},at);
 assert.equal(t.email.replyAttention,true);assert.equal(t.email.unread,0);assert.equal(t.status,'Closed');assert.equal(t.resolvedAt,resolvedAt);
});
