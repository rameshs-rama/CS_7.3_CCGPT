// Target: Support Desk V7.2. Synthetic, in-memory only.
// Usage: node channels-scenarios.mjs [directory containing dist/]
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2] || process.env.DESK_REPO || process.cwd());
const lib=file=>import(pathToFileURL(resolve(root,'dist',file+'.js')).href);
const {seed}=await lib('data'),{initialiseCatalog}=await lib('catalog'),{initialiseOperations,TaskBook}=await lib('operations'),{prepareV7}=await lib('v7-bootstrap'),{initAIAccess}=await lib('access-v7'),{STORES}=await lib('v7-config');
const E=await lib('email-v7'),A=await lib('ai-assist-v7'),K=await lib('knowledge-v7'),O=await lib('onboarding-v7'),C=await lib('cloudtalk-v7'),R=await lib('reviews-v7'),Q=await lib('questions'),S=await lib('question-suggestions');
const {validateTicketStatus}=await lib('workflow-access'),{resolutionIssue}=await lib('replacements'),{createV7UI}=await lib('v7-ui');
const t0='2026-12-23T10:00:00.000Z',at=(minutes=0)=>new Date(Date.parse(t0)+minutes*60000).toISOString();
function fixture(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,t0);prepareV7(db,t0);Q.initialiseQuestions(db);initAIAccess(db);K.initKnowledge(db,t0);R.initReviews(db,t0);
 const user=id=>db.users.find(x=>x.id===id),u=user('U2'),admin=user('U1'),cm=user('U4'),brinda=user('U3'),developer=user('U-DEVELOPER');
 const flow=new TaskBook(db,{clock:()=>t0,actor:()=>u});flow.seed();E.initEmail(db,t0);A.initAI(db,t0);O.initOnboarding(db,t0);C.initCloudTalk(db);
 return {db,user,u,admin,cm,brinda,developer,flow};
}
const email=(m='uk',custom={})=>({mailboxId:m,id:'same-notice',threadId:'thread-a',subject:'Dimensions of 8 litre filter',from:'trial@example.com',text:'What are the dimensions of the 8 litre filter?',...custom});
function intake(f,mode='Follow-up',market='uk'){
 const {db,u,flow}=f,receipt=E.receiveEmail(db,email(market),u,t0),t=receipt.ticket;
 Object.assign(t,{workerId:u.id,worker:u.name});f.t=t;
 const rows=S.suggestQuestions(db,t).map(q=>({...q,dueAt:'2026-12-24T15:30',ownerId:u.id,status:mode}));assert.equal(rows.length,1);
 const prepared=Q.prepareQuestions(db,t,u,rows,t0,{initial:true,sourceMessageId:receipt.message.id});
 E.classifyEmailTicket(db,t.id,u,{...rows[0],productId:rows[0].productIds[0],baseVersion:t.version},t0);Q.recordQuestions(t,prepared,flow);
 E.markEmailReviewed(db,t.id,u,{baseVersion:t.version},t0);return t;
}
const draft=(f,date=t0)=>A.generateAIDraft(f.db,f.t.id,f.u,{language:'English',baseVersion:f.t.version},date);
function use(f,d){const {db,u,t}=f;A.reviewAIDraft(db,d.id,u,{action:'approve',baseVersion:t.version,draftVersion:d.version,text:d.text},at(1));return A.useAIDraft(db,d.id,u,{baseVersion:t.version,draftVersion:d.version},at(2));}
const queue=(f,text='Thank you. This is the reply to the customer.',time=at(3),v={})=>E.queueReply(f.db,f.t.id,f.u,{text,baseVersion:f.t.version,finalConfirmed:true,...v},time);
function tryClose(f){const {db,t,u,flow}=f;for(const status of ['Resolved','Closed']){validateTicketStatus(db,u,t,status,'Reviewing resolution');const gate=resolutionIssue(db,t.id,flow.open(t.id));if(gate)return gate;
 if(status==='Resolved')t.resolvedAt=at(10);Object.assign(t,{status,version:t.version+1});}return '';}
const samples=[];
function test(id,label,body){
 try{const details=body(fixture());samples.push({id,label,status:'PASS',details});}catch(e){samples.push({id,label,status:'FAIL',error:e.message.slice(0,455),line:e.stack.split('\n').filter(x=>x.includes('scenarios.mjs')).slice(0,1).join('')});}
}
const result=(value,pass)=>assert.ok(pass,JSON.stringify(value));
for(const code of ['uk','us','fr'])test('GM-01-'+code,'Review, confirm and answer a customer with the correct local sender',f=>{
 const t=intake(f,'Follow-up',code),{db,u}=f;assert.throws(()=>queue(f,'Reply',t0,{finalConfirmed:false}),/Confirm/);
 const x=queue(f,'Reply',at(1),{cc:'sales@example.com,SALES@example.com'});assert.equal(x.from,STORES.find(s=>s.id===code).email);assert.equal(x.cc.length,1);assert.equal(x.to,'trial@example.com');assert.throws(()=>queue(f),/queued/);
 E.simulateReplyResult(db,x.id,u,'accepted',at(2));E.simulateReplyResult(db,x.id,u,'accepted',at(3));
 assert.equal(E.conversationMessages(db,t.id).length,2);assert.equal(t.questions[0].status,'Follow-up');assert.equal(x.attribution.kind,'human-composed');
 f.flow.finish(f.flow.get(t.questions[0].taskId),'Customer acknowledged the answer');assert.equal(tryClose(f),'');
});
test('GM-02','Same event IDs in three country inboxes stay separate. Deduplicate within one mailbox.',({db,u})=>{
 const list=STORES.map(s=>E.receiveEmail(db,email(s.id),u,t0));assert.equal(new Set(list.map(a=>a.ticketId)).size,3);
 assert.equal(new Set(list.map(a=>a.ticket.customerId)).size,1);for(const s of STORES)assert.ok(E.receiveEmail(db,email(s.id),u,t0).duplicate);
});
test('GM-03','Quarantine spam, domestic business, auto-replies and an unfamiliar sender on the same thread',f=>{
 const t=intake(f),{db,u}=f,n=db.tickets.length;for(const [i,v] of [{spam:true},{domestic:true},{autoSubmitted:'auto-replied'},{from:'another@example.com'}].entries())assert.equal(E.receiveEmail(db,email('uk',{...v,id:'bad'+i}),u,at(1)).exception,true);
 assert.equal(n,db.tickets.length);assert.equal(E.conversationMessages(db,t.id).length,1);assert.equal(t.email.unread,0);
});
test('GM-04','Block an outdated reply and block resolution for a new incoming message',f=>{
 const t=intake(f,'Answered'),{db,u}=f,v=t.version;E.receiveEmail(db,email('uk',{id:'new',text:'It is still leaking.'}),u,at(1));
 assert.throws(()=>queue(f,'Older reply',at(2),{baseVersion:v}),/changed/);assert.match(tryClose(f),/reviewed/);
});
test('GM-05','Handover blocks the outgoing owner, and a different staff member cannot finalise the sender’s reply',f=>{
 const t=intake(f),{db,u,brinda}=f;const x=queue(f);t.workerId=brinda.id;assert.throws(()=>E.simulateReplyResult(db,x.id,brinda,'accepted',at(5)));assert.throws(()=>queue(f),/Claim/);E.simulateReplyResult(db,x.id,u,'accepted',at(6));assert.equal(x.attribution.sentBy.id,u.id);
});
for(const state of ['queued','unknown','failed','accepted'])test('GM-06-'+state,'Hold unresolved service reply before case closure and a new review invitation',f=>{
 const t=intake(f),{db,u,flow}=f;
 const x=queue(f,'Here are the answers you requested.');if(state!=='queued')E.simulateReplyResult(db,x.id,u,state,at(4));
 flow.finish(flow.get(t.questions[0].taskId),'Answered by email: sent the requested details');
 const gate=tryClose(f),elig=R.reviewEligibility(db,t.id,u,'store');
 if(state!=='accepted'){
  assert.match(gate,/outbox/);const before=t.status;t.status='Resolved';
  try{assert.equal(R.reviewEligibility(db,t.id,u,'store').eligible,false);}finally{t.status=before;}
 }
 if(!gate&&elig.eligible)R.queueReview(db,t.id,u,{type:'store',storeId:'uk',baseVersion:t.version},at(11));
 const obs={reply:x.status,ticket:t.status,gate,review:db.v7.reviews.at(-1)?.status||elig.reason};
 result(obs,state==='accepted'?t.status==='Closed':!!gate&&!elig.eligible);return obs;
});
test('GM-07','Reject a result timestamp before its queue timestamp',f=>{
 intake(f);const x=queue(f);let blocked=false;try{E.simulateReplyResult(f.db,x.id,f.u,'accepted',at(1));}catch{blocked=true;}
 result({queuedAt:x.queuedAt,resultAt:x.resultAt,status:x.status},blocked);
});
test('GM-08','A reviewed second email does not overwrite who reviewed the first',f=>{
 const t=intake(f),{db,brinda}=f,orig=E.latestInboundMessage(db,t.id),before=[orig.reviewedBy,orig.reviewedAt];t.workerId=brinda.id;
 E.receiveEmail(db,email('uk',{id:'2',text:'Thank you for that.'}),brinda,at(3));E.markEmailReviewed(db,t.id,brinda,{baseVersion:t.version},at(4));
 result({before,after:[orig.reviewedBy,orig.reviewedAt],events:t.events.filter(e=>e.type==='Email conversation reviewed').length},orig.reviewedBy===before[0]&&orig.reviewedAt===before[1]);
});
test('GM-09','Legacy email case with no V7.1 questions must also block closure on unread customer reply',f=>{
 const {db,u}=f,t=db.tickets.find(t=>t.id==='V7-RESOLVED');f.t=t;
 const from=db.customers.find(c=>c.id===t.customerId).email;
 // Reproduce a migrated, previously classified V7 email conversation.
 const seed={...email('uk',{from,id:'orig',threadId:'historic'}),ticketId:t.id,state:'Linked',direction:'inbound',unread:false,receivedAt:at(-3)};
 db.v7.messages.push(seed);t.email={mailboxId:'uk',threadId:'historic',unread:0,candidateCustomerIds:[t.customerId]};
 E.receiveEmail(db,email('uk',{from,id:'return',threadId:'historic',text:'Still leaking, please help!'}),u,at(1));
 validateTicketStatus(db,u,t,'Closed','Agent reviewed');const gate=resolutionIssue(db,t.id,f.flow.open(t.id));
 result({unread:t.email.unread,replyAttention:t.email.replyAttention,gate},!!gate);
});
test('GM-10','Preserve unknown outcome through retry, then allow the same agent to retry after failure reconciliation',f=>{
 intake(f);const {db,u}=f,x=queue(f);E.simulateReplyResult(db,x.id,u,'unknown',at(4));assert.throws(()=>queue(f),/unknown/);
 E.simulateReplyResult(db,x.id,u,'failed',at(5));const y=queue(f,'Retry approved',at(6));assert.notEqual(x.id,y.id);
});
test('GM-11','Blocked attachments, malformed senders, subject and email length boundaries',({db,u})=>{
 const x=E.receiveEmail(db,email('uk',{attachments:[{name:'receipt.jpg',size:2048,status:'Blocked'}]}),u,t0);
 assert.equal(x.message.attachments[0].status,'Blocked');
 for(const [id,v] of [{from:'bad-address'},{subject:'x'.repeat(1001)},{text:'x'.repeat(250001)},{receivedAt:at(1)}].entries())assert.throws(()=>E.receiveEmail(db,email('uk',{...v,id:'m'+id}),u,t0));
});
const setPrefs=(f,v={})=>A.saveAutomationSettings(f.db,f.admin,{provider:'OpenAI',mode:'Drafts for review',knowledgeRequired:true,baseVersion:f.db.v7.ai.settings.version,...v},at(2));
test('AI-01','Verify real per-actor attribution, edited prompt and final text, event counts and no automatic closure',f=>{
 const t=intake(f),{db,u,admin}=f,d=draft(f);assert.equal(d.requiresHandoff,false);
 const copy=use(f,d),x=queue(f,copy+' Please confirm the product label.');assert.equal(x.attribution.sentBy.id,u.id);
 assert.equal(x.attribution.kind,'ai-assisted-demo');assert.equal(x.attribution.editedAfterApproval,true);assert.equal(x.attribution.reviewedBy.id,u.id);assert.equal(x.attribution.generatedBy.id,u.id);assert.equal(x.attribution.draftId,d.id);
 assert.equal(x.attribution.approvedText,copy);assert.equal(x.attribution.finalText,x.text);assert.ok(Object.isFrozen(x.attribution));
 E.simulateReplyResult(db,x.id,u,'accepted',at(4));assert.equal(t.status,'Open');assert.equal(t.questions[0].status,'Follow-up');
 assert.deepEqual(A.aiInsights(db,admin).metrics,{generated:1,approved:1,rejected:0,usedInReply:1,handedOff:0,settingsChanges:0});
});
for(const [id,detail] of Object.entries({refund:'The size does not work for me. I would like a refund.',return:'Please send me a return label.',chargeback:'I am opening a chargeback unless I hear from you.',sick:'I was sick after using the filter.',hospital:'My daughter was hospitalised after drinking this water. She developed a rash.',french:'Mon fils a été hospitalisé après avoir bu cette eau.',mould:'There is mould and bacteria in our filtered water. What should we do?',damaged:'The tap arrived cracked and is leaking. Can you help?'})){
 test('AI-02-'+id,'New customer message triggers human review after the previous enquiry was classified',f=>{
  const t=intake(f),{db,u}=f;E.receiveEmail(db,email('uk',{id:'message-two',text:detail}),u,at(1));
  E.markEmailReviewed(db,t.id,u,{baseVersion:t.version},at(2));const d=draft(f,at(3));
  if(!d.requiresHandoff)A.reviewAIDraft(db,d.id,u,{action:'approve',text:d.text,baseVersion:t.version,draftVersion:d.version},at(4));
  if(d.requiresHandoff)assert.throws(()=>A.reviewAIDraft(db,d.id,u,{action:'approve',text:'Routine',baseVersion:t.version,draftVersion:d.version},at(4)),/handoff/);
  const obs={detail,handoff:d.requiresHandoff,status:d.status};result(obs,d.requiresHandoff);return obs;
 });
}
test('AI-03','Do not allow a stale AI draft after the customer introduces a new complication',f=>{
 const t=intake(f),{db,u}=f,d=draft(f),body=use(f,d);
 E.receiveEmail(db,email('uk',{id:'changed',text:'Wrong unit delivered, what should I do now?'}),u,at(3));assert.throws(()=>queue(f,body),/changed/);assert.equal(db.v7.outbox.length,0);
});
test('AI-04','Reject approval/use when an original knowledge source is archived',f=>{
 intake(f);const d=draft(f),text=use(f,d),k=d.sources[0];K.archiveKnowledge(f.db,f.admin,k.id,k.version,'Review expired',at(3));assert.throws(()=>queue(f,text),/archived/);
});
test('AI-05','No safety or automation action changes when a preference is toggled, and a global pause invalidates the composer link',f=>{
 intake(f);const d=draft(f),text=use(f,d);for(const k of ['autoSend','autoClose','autoReviews'])assert.throws(()=>setPrefs(f,{[k]:true}));assert.throws(()=>setPrefs(f,{knowledgeRequired:false}));
 setPrefs(f,{globalPaused:true});assert.throws(()=>queue(f,text),/paused/);assert.throws(()=>draft(f),/paused/);assert.equal(f.db.v7.outbox.length,0);
});
test('AI-06','IST dates on the minute before and at midnight, capability and market filters, approved / rejected / handoff metrics',f=>{
 const t=intake(f),{db,admin,u,cm}=f,d=draft(f,'2026-12-23T18:29:59.999Z');
 A.reviewAIDraft(db,d.id,u,{action:'reject',baseVersion:t.version,draftVersion:d.version},'2026-12-23T18:30:00.000Z');
 const report=(day)=>A.aiInsights(db,admin,{from:day,to:day,storeId:'uk'}).metrics;
 assert.equal(report('2026-12-23').generated,1);assert.equal(report('2026-12-23').rejected,0);assert.equal(report('2026-12-24').rejected,1);
 assert.throws(()=>A.aiInsights(db,u));assert.throws(()=>A.aiInsights(db,cm,{storeId:'fr'}));assert.throws(()=>A.aiInsights(db,admin,{from:'2026-02-30'}));assert.equal(A.aiInsights(db,admin,{storeId:'fr'}).events.length,0);
});
test('AI-07','Reject automation provider test history after switching providers',f=>{
 const {db,admin}=f,r=db.v7.onboarding.ai;
 O.configureAIProvider(db,admin,{baseVersion:r.version,settingsVersion:db.v7.ai.settings.version,provider:'OpenAI',monthlyBudgetUSD:150,modelPreset:r.modelPreset},t0);
 O.testAIProvider(db,admin,{baseVersion:r.version,result:'pass'},at(1));setPrefs(f,{provider:'Anthropic'});
 const activeProvider=db.v7.ai.settings.provider;
 assert.throws(()=>O.testAIProvider(db,admin,{baseVersion:r.version,result:'pass'},at(3)),/changed/);
 result({activeProvider,onboardingProvider:r.provider,setupStatus:r.status,test:r.test?.result},r.provider===activeProvider||r.status!=='Demo checks passed');
});
test('AI-08','Provider rehearsal enforces budget, refuses live keys and rejects non-administrators and stale settings',f=>{
 const {db,admin,u}=f,r=db.v7.onboarding.ai;
 const call=(user,options={})=>O.configureAIProvider(db,user,{baseVersion:r.version,settingsVersion:db.v7.ai.settings.version,provider:'OpenAI',monthlyBudgetUSD:1,modelPreset:r.modelPreset,...options},t0);
 for(const n of [0,10001,-1,'bad'])assert.throws(()=>call(admin,{monthlyBudgetUSD:n}));
 assert.throws(()=>call(admin,{apiKey:'dummy'}));assert.throws(()=>call(u));assert.throws(()=>call(admin,{settingsVersion:0}));
 for(const n of [1,10000])assert.equal(call(admin,{monthlyBudgetUSD:n}).monthlyBudgetUSD,n);
 for(const result of ['budget','rejected','pass']){const y=O.testAIProvider(db,admin,{baseVersion:r.version,result},at(1));assert.equal(y.test.realSpendUSD,0);assert.equal(y.test.modelCalled,false);assert.equal(y.liveConnected,false);}
});
test('KB-01','Editor to publisher journey, stale article, market isolation and end-of-day review deadline',f=>{
 const {db,u,admin,cm}=f;const x=K.saveKnowledgeDraft(db,u,{title:'Availability confirmation',body:'Ask which unit the customer means.',storeId:'fr',reviewDueAt:'2026-12-23'},t0);
 assert.throws(()=>K.publishKnowledge(db,u,x.id,x.version,t0));assert.throws(()=>K.publishKnowledge(db,admin,x.id,0,t0));const y=K.publishKnowledge(db,admin,x.id,x.version,t0);
 const sources=(s,m)=>K.publishedKnowledge(db,{storeId:s,language:'English',at:m}).some(k=>k.id===x.id);
 assert.equal(sources('fr','2026-12-23T18:29:59.998Z'),true);assert.equal(sources('fr','2026-12-23T18:30:00.000Z'),false);
 assert.equal(sources('uk',at(2)),false);assert.equal(K.listKnowledge(db,cm).some(k=>k.id===x.id),false);
 const z=K.saveKnowledgeDraft(db,u,{id:y.id,baseVersion:y.version,body:'Unreviewed content'},at(3));assert.equal(K.publishedKnowledge(db,{storeId:'fr',language:'English',at:at(4)}).find(k=>k.id===z.id).body,x.body);
 K.archiveKnowledge(db,admin,z.id,z.version,'Sample complete',at(5));assert.equal(sources('fr',at(6)),false);
});
test('KB-02','Knowledge editor cannot publish without review rights, invalid dates rejected, developer cannot access customer AI',f=>{
 const {db,u,developer}=f;intake(f);
 assert.throws(()=>K.saveKnowledgeDraft(db,u,{title:'Example',body:'Generic',reviewDueAt:'2027-02-30'},t0));
 assert.throws(()=>A.generateAIDraft(db,f.t.id,developer,{baseVersion:f.t.version},at(1)));assert.throws(()=>A.aiInsights(db,developer));
});
for(const m of STORES)test('ON-'+m.id,'Gmail separate sign-in and routing, failed checks, retry, pause submit, and no live connection',f=>{
 const {db,u,admin}=f,r=db.v7.onboarding.gmail.find(g=>g.id===m.id);
 const step=(action,options={})=>O.gmailSetupAction(db,admin,m.id,{action,baseVersion:r.version,...options},t0);
 assert.throws(()=>O.gmailSetupAction(db,u,m.id,{action:'disconnect',baseVersion:r.version},t0));
 assert.throws(()=>step('authorise',{email:'wrong@example.com',confirmed:true}));step('authorise',{email:m.email,confirmed:true});
 assert.throws(()=>step('configure',{routingStoreId:'other',historyStart:'2026-12-23'}));
 assert.throws(()=>step('configure',{routingStoreId:m.id,historyStart:'2026-12-24'}));step('configure',{routingStoreId:m.id,historyStart:'2026-12-23'});
 step('test',{result:'rejected'});assert.throws(()=>step('finish',{confirmed:true}));step('test',{result:'pass'});step('finish',{confirmed:true});step('pause');
 assert.throws(()=>E.receiveEmail(db,email(m.id),u,t0),/connected/);assert.equal(r.liveConnected,false);assert.equal(r.includeSpam,false);assert.equal(r.includeTrash,false);
});
function claim(f,id='DEMO-309'){
 const t=f.db.tickets.find(t=>t.id===id);t.worker=f.u.name;t.workerId=f.u.id;f.t=t;return t;
}
const incoming=(f,name='A',knobs={},stamp=t0)=>C.receiveIncomingCall(f.db,f.u,{callUuid:name,eventId:'evt-'+name,marketId:'us',phone:'+12025550103',outcome:'Missed',...knobs},stamp);
const link=(f,c,confirm=true)=>C.linkCallToTicket(f.db,c.id,f.u,{baseVersion:c.version,ticketVersion:f.t.version,ticketId:f.t.id,identityConfirmed:confirm},at(1));
const disposition=(f,c,disposition,minute=2)=>C.recordCallDisposition(f.db,c.id,f.u,{baseVersion:c.version,disposition,wrongNumberReason:'Confirmed wrong number',confirmWrongNumber:true,note:disposition==='No further contact requested'?'Customer instruction logged in call note 51':''},at(minute));
const outbound=(f,id='out-1',minute=4)=>C.startOutboundCall(f.db,f.t.id,f.u,{baseVersion:f.t.version,requestId:id},at(minute));
const stage=(f,c,outcome,m=5,note='')=>C.simulateCallEvent(f.db,c.id,f.u,{baseVersion:c.version,eventId:c.id+'-'+outcome+'-'+m,outcome,note},at(m));
const config=(f,v)=>C.configureCloudTalk(f.db,f.admin,{baseVersion:f.db.v7.cloudtalk.config.version,agentUserId:f.u.id,enabledMarkets:['us'],...v},at(3));
test('CT-01','Missed call, no duplicate, confirmed ticket, successful later outbound callback, disposition and account for follow-up',f=>{
 claim(f);const c=incoming(f);assert.equal(incoming(f).id,c.id);assert.throws(()=>link(f,c,false));link(f,c);disposition(f,c,'Callback required');assert.ok(C.cloudTalkResolutionIssue(f.db,f.t.id));
 const cb=outbound(f);stage(f,cb,'Agent answered',5);stage(f,cb,'Customer answered',6);stage(f,cb,'Completed',7);disposition(f,cb,'Question answered',8);
 C.completeCallFollowup(f.db,c.id,f.u,{baseVersion:c.version,callbackCallId:cb.id},at(9));assert.ok(!C.cloudTalkResolutionIssue(f.db,f.t.id));
 const rows=C.callExportRows(f.db,f.admin);assert.equal(rows.length,2);assert.ok(rows.every(r=>r.ticketId===f.t.id&&r.status));assert.ok(rows.every(r=>r.tasks.every(q=>q.status==='completed')));assert.throws(()=>C.callExportRows(f.db,f.u));
});
test('CT-02','Provider outcome unknown prevents a second call, reconciliation requires evidence and disallows time reversal',f=>{
 claim(f);const c=outbound(f);stage(f,c,'Outcome unknown',5);
 assert.throws(()=>outbound(f,'out-2'));assert.throws(()=>stage(f,c,'Completed',3,'Reconciled'));assert.throws(()=>stage(f,c,'Completed',6));stage(f,c,'Completed',7,'Checked call history');
 assert.equal(c.status,'Completed');disposition(f,c,'Question answered',8);assert.equal(C.cloudTalkResolutionIssue(f.db,f.t.id),'');
});
test('CT-03','Required handover moves live call to unknown and transfers open obligations to new owner',f=>{
 claim(f);const c=outbound(f,'out',1);assert.throws(()=>config(f,{agentUserId:f.brinda.id}));
 config(f,{agentUserId:f.brinda.id,handoverOutstanding:true,reason:'Shift change'});assert.equal(c.status,'Outcome unknown');
 assert.equal(c.agentUserId,f.brinda.id);assert.equal(c.originalAgentUserId,'U2');assert.ok(f.flow.open(f.t.id).filter(t=>t.sourceType==='call').every(t=>t.ownerId===f.brinda.id));
 assert.throws(()=>stage(f,c,'Completed',4,'Checked'));f.u=f.brinda;claim(f);stage(f,c,'Completed',5,'Checked call history after handover');
 disposition(f,c,'Question answered',6);assert.equal(C.cloudTalkResolutionIssue(f.db,f.t.id),'');
});
test('CT-04','No further calls to an opted-out or wrong number',f=>{
 claim(f);const c=incoming(f);link(f,c);disposition(f,c,'No further contact requested');assert.throws(()=>outbound(f),/no-further-contact/);assert.equal(C.cloudTalkResolutionIssue(f.db,f.t.id),'');
});
test('CT-05','An outstanding callback must have an actionable route after a later explicit do-not-call instruction',f=>{
 claim(f);const c=incoming(f);link(f,c);disposition(f,c,'Callback required');const cb=outbound(f);
 stage(f,cb,'Agent answered',5);stage(f,cb,'Customer answered',6);stage(f,cb,'Completed',7);disposition(f,cb,'No further contact requested',8);
 assert.throws(()=>outbound(f,'out2',9));C.completeCallFollowup(f.db,c.id,f.u,{baseVersion:c.version,callbackCallId:cb.id},at(10));assert.equal(C.cloudTalkResolutionIssue(f.db,f.t.id),'');
});
test('CT-06','A missed call cannot be assigned to an unrelated approval decision as if that were a customer callback',f=>{
 const t=claim(f,'DEMO-208');config(f,{enabledMarkets:['uk','us']});
 const c=outbound(f,'out',4);stage(f,c,'No answer',5);disposition(f,c,'Callback required',6);
 const decision=f.flow.open(t.id).find(x=>x.step==='decision');assert.ok(decision);let blocked=false;
 try{C.completeCallFollowup(f.db,c.id,f.u,{baseVersion:c.version,continuedTaskId:decision.id,continuedTaskAccepted:true,continuationNote:'Ask customer for details on call back.'},at(7));}catch{blocked=true;}
 result({decisionSource:decision.sourceType,decisionStep:decision.step,callFollowup:c.followupOutcome,title:decision.title},blocked);
});
test('CT-07','Unlinked incoming call must use the known caller identity and active staff account',f=>{
 const c=incoming(f);claim(f,'DEMO-208');assert.throws(()=>link(f,c));claim(f);f.u.status='Inactive';assert.throws(()=>link(f,c));
});
test('CT-08','50-call pilot day with repeated delivery notifications reconciles unique calls, tasks and exported rows',f=>{
 const before=f.db.tasks.length;
 for(let i=0;i<50;i++){const c=incoming(f,''+i,{phone:'+1202555'+String(1000+i)},at(i));const dupe=incoming(f,''+i,{phone:'+1202555'+String(1000+i)},at(i));assert.equal(c.id,dupe.id);disposition(f,c,'Wrong number',i+0.5);}
 const rows=C.callExportRows(f.db,f.admin);assert.equal(rows.length,50);assert.equal(f.db.tasks.length-before,100);assert.equal(rows.flatMap(r=>r.tasks).filter(t=>t.status==='open').length,0);assert.equal(new Set(rows.map(r=>r.id)).size,50);
});
test('CT-09','Call through one agent cannot proceed simultaneously for two different incoming callers',f=>{
 const c1=incoming(f,'a',{outcome:'Incoming ringing'}),c2=incoming(f,'b',{outcome:'Incoming ringing',phone:'+12025550199'});stage(f,c1,'Customer answered',1);
 assert.throws(()=>stage(f,c2,'Customer answered',2));assert.equal(c2.status,'Incoming ringing');stage(f,c1,'Completed',3);stage(f,c2,'Customer answered',4);
});
test('CT-10','No provider backdating of active handover state',f=>{
 claim(f);const c=outbound(f,'out',4);stage(f,c,'Agent answered',5);let blocked=false;
 try{config(f,{agentUserId:f.brinda.id,handoverOutstanding:true,reason:'Shift change'});}catch{blocked=true;}
 result({createdAt:c.createdAt,latest:c.updatedAt,state:c.status},blocked);
});
test('CT-11','A later successful callback covers a missed-call obligation even when disposition is recorded later',f=>{
 claim(f);const c=incoming(f);link(f,c);const cb=outbound(f);
 stage(f,cb,'Agent answered',5);stage(f,cb,'Customer answered',6);stage(f,cb,'Completed',7);disposition(f,cb,'Question answered',8);disposition(f,c,'Callback required',9);
 let blocked=false;try{C.completeCallFollowup(f.db,c.id,f.u,{baseVersion:c.version,callbackCallId:cb.id},at(10));}catch{blocked=true;}
 // Original call already missed at T0. Its callback obligation began at T0, so this should be valid.
 assert.equal(blocked,false);
});
test('GM-12','Transactional email remains available after a review opt-out, but the review request stays blocked',f=>{
 const t=intake(f,'Answered'),{db,u}=f,c=db.customers.find(c=>c.id===t.customerId);
 R.recordReviewPreference(db,t.id,u,{baseVersion:0,customerVersion:c.version,reviewOptOut:true,reason:'Please do not send any review requests.'},at(1));
 const reply=queue(f,'I am replying to your order query.');E.simulateReplyResult(db,reply.id,u,'accepted',at(4));
 assert.equal(tryClose(f),'');assert.equal(R.reviewEligibility(db,t.id,u).eligible,false);assert.throws(()=>R.queueReview(db,t.id,u,{type:'store',storeId:'uk',baseVersion:t.version},at(11)),/opted out/);
});
test('GM-13','An invitation waiting in the local queue pauses on a new complaint after resolution',f=>{
 const t=intake(f,'Answered'),{db,u}=f;assert.match(tryClose(f),/reply/);const original=queue(f,'Provided dimensions');E.simulateReplyResult(db,original.id,u,'accepted',at(4));assert.equal(tryClose(f),'');const review=R.queueReview(db,t.id,u,{type:'store',storeId:'uk',baseVersion:t.version},at(11));
 E.receiveEmail(db,email('uk',{id:'changed',text:'It still leaks. Please help.'}),u,at(12));R.pauseReopenedReviews(db,at(12));assert.equal(review.status,'Paused for customer reply');assert.equal(t.status,'Closed');assert.ok(t.email.replyAttention);
});
test('AI-09','A revoked AI source cannot be used and previous draft status is retained when a fresh human reply starts',f=>{
 const t=intake(f),{db,u}=f,d=draft(f);const body=use(f,d);assert.ok(db.v7.replyProvenance[JSON.stringify([t.id,u.id])]);assert.equal(db.v7.replyDrafts[JSON.stringify([t.id,u.id])],body);
 E.startHumanReply(db,t.id,u,{baseVersion:t.version},at(3));const item=queue(f,'Independent agent response',at(4));assert.equal(item.attribution.kind,'human-composed');assert.equal(db.v7.replyComposerHistory.at(-1).previousDraftId,d.id);
});
test('CT-12','Explicit review of a delayed callback with a real customer contact task retains the earlier deadline and task history',f=>{
 const t=claim(f),{db,u,flow}=f,c=incoming(f);link(f,c);disposition(f,c,'Continue in ticket');const callback=flow.open(t.id).find(q=>q.step==='callback');
 const action=flow.create({ticketId:t.id,sourceId:'CONTACT-1',step:'followup',title:'Contact the caller about shipping',ownerId:u.id,dueAt:at(3000)});
 const oldDue=action.dueAt;
 C.completeCallFollowup(db,c.id,u,{baseVersion:c.version,continuedTaskId:action.id,continuedTaskAccepted:true,continuationNote:'Call customer to confirm shipping.'},at(3));
 assert.equal(action.dueAt,callback.dueAt);assert.equal(action.originalDueAt,oldDue);assert.equal(action.callObligations[0].callId,c.id);assert.equal(action.status,'open');
});
test('CT-13','An incoming active call cannot be backdated through an event nor reassigned to an unqualified member',f=>{
 const c=incoming(f,'inbound',{outcome:'Incoming ringing'});assert.throws(()=>stage(f,c,'Customer answered',-1));assert.throws(()=>config(f,{agentUserId:'U7',handoverOutstanding:true,reason:'Shift'}));assert.equal(c.agentUserId,f.u.id);assert.equal(c.status,'Incoming ringing');
});
test('CT-14','A French call is blocked by default but works with opt-in and identity evidence',f=>{
 const {db,u}=f;const r={phone:'+33123456789',marketId:'fr',outcome:'Incoming ringing'};
 assert.throws(()=>incoming(f,'fr',r));config(f,{enabledMarkets:['us','fr']});const c=incoming(f,'fr',r,at(4));
 const t=intake(f,'Answered','fr');const values={baseVersion:c.version,ticketId:t.id,ticketVersion:t.version,identityConfirmed:true};
 assert.throws(()=>C.linkCallToTicket(db,c.id,u,values,at(5)));C.linkCallToTicket(db,c.id,u,{...values,identityEvidence:'Verified phone and order details'},at(5));
 assert.equal(c.ticketId,t.id);stage(f,c,'Customer answered',6);stage(f,c,'Completed',7);disposition(f,c,'Question answered',8);
});
test('CT-15','A non-connected call cannot be misclassified as a confirmed answer',f=>{
 claim(f);const c=incoming(f);link(f,c);assert.throws(()=>disposition(f,c,'Question answered'));assert.ok(C.cloudTalkResolutionIssue(f.db,f.t.id));assert.equal(c.disposition,'');
});
const counts={};for(const x of samples){const area=x.id.split('-')[0];counts[area]??={PASS:0,FAIL:0};counts[area][x.status]++;}
console.log(JSON.stringify({build:process.env.DESK_BUILD || 'V7.2',counts,total:samples.length,pass:samples.filter(x=>x.status==='PASS').length,fail:samples.filter(x=>x.status==='FAIL').length,samples},null,2));
process.exitCode=samples.some(x=>x.status==='FAIL')?1:0;
