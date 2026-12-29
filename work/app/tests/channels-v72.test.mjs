import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {initialiseCatalog} from '../dist/catalog.js';
import {initialiseOperations,TaskBook} from '../dist/operations.js';
import {prepareV7} from '../dist/v7-bootstrap.js';
import {initAIAccess} from '../dist/access-v7.js';
import {initKnowledge} from '../dist/knowledge-v7.js';
import {initAI,generateAIDraft,reviewAIDraft,saveAutomationSettings,replyReviewKind} from '../dist/ai-assist-v7.js';
import {initOnboarding,configureAIProvider,testAIProvider} from '../dist/onboarding-v7.js';
import {initEmail,receiveEmail,classifyEmailTicket,markEmailReviewed,queueReply,simulateReplyResult,recordAlternativeContact} from '../dist/email-v7.js';
import {reviewEmailConcern} from '../dist/email-outcomes.js';
import {requireAnswerEvidence} from '../dist/email-resolution.js';
import {communicationExportRows} from '../dist/cs-records.js';
import {resolutionIssue} from '../dist/replacements.js';
import {initCloudTalk,configureCloudTalk,receiveIncomingCall,canContinueCallIn} from '../dist/cloudtalk-v7.js';
const at=n=>new Date(Date.UTC(2026,11,23,10,n)).toISOString();
function init(){
 const db=seed();initialiseCatalog(db);initialiseOperations(db,at(0));prepareV7(db,at(0));initAIAccess(db);initKnowledge(db,at(0));
 const [admin,agent,second]=db.users;new TaskBook(db,{clock:()=>at(0),actor:()=>agent}).seed();
 initEmail(db,at(0));initAI(db,at(0));initOnboarding(db,at(0));initCloudTalk(db);
 const t=db.tickets.find(t=>t.email?.threadId==='demo-v7-new-uk');
 t.workerId=agent.id;t.worker=agent.name;
 const n=db.categoryNodes.find(n=>n.name==='Dimensions');
 classifyEmailTicket(db,t.id,agent,{baseVersion:t.version,queryTypeId:n.queryTypeId,mainCategoryId:n.parentId,childCategoryId:n.id,productId:'SKU-1'},at(0));
 markEmailReviewed(db,t.id,agent,{baseVersion:t.version},at(0));
 function follow(text,who=agent){
  receiveEmail(db,{mailboxId:'uk',threadId:t.email.threadId,id:'follow-up',from:'alex.gravity@example.com',text},who,at(1));
  t.workerId=who.id;t.worker=who.name;markEmailReviewed(db,t.id,who,{baseVersion:t.version},at(2));
 }
 const send=(n=3,values={})=>queueReply(db,t.id,agent,{baseVersion:t.version,text:'Agent reviewed the response',finalConfirmed:true,...values},at(n));
 return {db,t,admin,agent,second,follow,send};
}
for(const text of ['Hospitalized / emergency care','Nous sommes à l’hôpital.','There is mold in the water','My son developed a rash','Le robinet est fissuré','It is leaking','The tap cracked','Merci. 我不舒服.'])test('SD04 changed concern blocks routine approval — '+text,()=>{
 const {db,t,agent,follow}=init();follow(text);
 const d=generateAIDraft(db,t.id,agent,{baseVersion:t.version},at(3));assert(d.requiresHandoff);
 assert.throws(()=>reviewAIDraft(db,d.id,agent,{baseVersion:t.version,action:'approve',text:'Routine reply'},at(4)),/handoff/);
 assert.equal(db.v7.outbox.length,0);
});
test('SD04 human safety review is required and recorded without sending anything',()=>{
 const {db,t,agent,follow,send}=init();follow('My son is in hospital.');
 const d=generateAIDraft(db,t.id,agent,{baseVersion:t.version},at(3));
 const reject=reason=>reviewAIDraft(db,d.id,agent,{baseVersion:t.version,action:'reject',reason},at(4));
 assert.throws(()=>reject('   '),/handling/);
 reject('Head of CS handling this report. Contacted the team.');assert.equal(d.reviewedBy.id,agent.id);
 assert.throws(()=>send(5),/human review/);
 assert.throws(()=>send(5,{escalationReview:replyReviewKind(db,t)}),/manager/);
 const decision={messageId:'follow-up',baseVersion:t.version,decision:'Escalation action completed',reason:'Followed incident process 225',confirmed:true};
 assert.throws(()=>reviewEmailConcern(db,t.id,agent,decision,at(5)),/Manager/);
 reviewEmailConcern(db,t.id,db.users.find(u=>u.id==='U5'),decision,at(5));
 assert.throws(()=>send(5),/human review/);
 const attempt=send(5,{escalationReview:replyReviewKind(db,t)});
 assert.equal(attempt.history.at(-1).action,'Safety escalation reviewed');assert.equal(attempt.attribution.kind,'human-composed');assert.equal(attempt.status,'Queued');
});
test('SD04 ordinary measurement remains eligible after human review',()=>{
 const {db,t,agent,follow}=init();follow('My shelf height is 52.5 cm. Please confirm the size.');
 assert.equal(generateAIDraft(db,t.id,agent,{baseVersion:t.version},at(3)).requiresHandoff,false);
});
for(const outcome of ['queued','unknown','failed'])test('SD05 '+outcome+' reply needs a later success or verified independent contact',()=>{
 const {db,t,agent,second,send}=init(),attempt=send();
 if(outcome!=='queued')simulateReplyResult(db,attempt.id,agent,outcome,at(4));
 assert.match(resolutionIssue(db,t.id),/outbox/);assert.throws(()=>requireAnswerEvidence(db,t.id,'Answered by email'));
 const alternative=(u,details={})=>recordAlternativeContact(db,t.id,u,{attemptId:attempt.id,baseVersion:t.version,channel:'Phone',confirmed:true,evidence:'Confirmed all answers on callback 17',...details},at(5));
 assert.throws(()=>alternative(second));assert.throws(()=>alternative(agent,{evidence:'  '}));assert.throws(()=>alternative(agent,{attemptId:'BAD'}));assert.throws(()=>alternative(agent,{confirmed:false}));
 const original=attempt.status;alternative(agent);assert.equal(attempt.status,original);
 assert.doesNotThrow(()=>requireAnswerEvidence(db,t.id,'Answered by phone'));assert.throws(()=>requireAnswerEvidence(db,t.id,'Answered by email'));
 assert.equal(resolutionIssue(db,t.id),'');assert.equal(t.status,'Open');
 const row=communicationExportRows(db).find(r=>r.outbox_attempt_id===attempt.id);
 assert.equal(row.attempt_history.at(-1).channel,'Phone');assert.equal(row.attempt_history.at(-1).actorId,agent.id);
});
test('SD05 accepted retry clears the earlier failed attempt without losing history',()=>{
 const {db,t,agent,send}=init(),a=send();simulateReplyResult(db,a.id,agent,'failed',at(4));const b=send(5);
 assert.match(resolutionIssue(db,t.id),/outbox/);simulateReplyResult(db,b.id,agent,'accepted',at(6));assert.equal(resolutionIssue(db,t.id),'');assert.equal(a.status,'Failed');
});
test('SD26 new reviewer does not overwrite original message evidence on export',()=>{
 const {db,t,second,agent,follow}=init();follow('Thank you.',second);const incoming=communicationExportRows(db).filter(r=>r.ticket_id===t.id&&r.direction==='inbound');
 assert.deepEqual(incoming.map(x=>[x.message_reviewed_at,x.message_reviewed_by_id]),[[at(0),agent.id],[at(2),second.id]]);
});
test('SD27 email outcome before queue or a later unknown event leaves state unchanged',()=>{
 const {db,agent,send}=init(),a=send();const before=JSON.stringify(db);assert.throws(()=>simulateReplyResult(db,a.id,agent,'accepted',at(2)),/earlier/);assert.equal(JSON.stringify(db),before);
 simulateReplyResult(db,a.id,agent,'unknown',at(6));const later=JSON.stringify(db);assert.throws(()=>simulateReplyResult(db,a.id,agent,'accepted',at(5)),/earlier/);assert.equal(JSON.stringify(db),later);
});
test('SD12 only ordinary eligible ticket follow-ups can carry customer callback obligations',()=>{
 const {db,t,agent}=init();const call={ticketId:t.id};const task={title:'Contact customer',ticketId:t.id,sourceType:'ticket',step:'followup',ownerId:agent.id,status:'open'};
 assert(canContinueCallIn(db,call,task));
 for(const delta of [{sourceType:'request',step:'decision'},{sourceType:'waiver'},{sourceType:'dispute'},{title:'Check customer response'},{title:'Review unresolved issue'},{step:'email-initial-classification'},{ownerId:'U7'},{ticketId:'OTHER'},{status:'completed'}])assert(!canContinueCallIn(db,call,{...task,...delta}));
});
test('SD28 invalid second call time prevents a partial batch transfer',()=>{
 const {db,admin,agent,second}=init();for(const n of [1,4])receiveIncomingCall(db,agent,{callUuid:'call-'+n,eventId:'event-'+n,marketId:'us',phone:'+12025550103',outcome:'Missed'},at(n));
 const before=JSON.stringify(db);
 assert.throws(()=>configureCloudTalk(db,admin,{baseVersion:db.v7.cloudtalk.config.version,agentUserId:second.id,enabledMarkets:['us'],handoverOutstanding:true,reason:'Shift change'},at(3)),/earlier/);
 assert.equal(JSON.stringify(db),before);
});
test('SD29 switching provider invalidates the pass, changing it back does not restore the pass',()=>{
 const {db,admin}=init(),prefs=db.v7.ai.settings,r=db.v7.onboarding.ai;
 const setup=()=>configureAIProvider(db,admin,{baseVersion:r.version,settingsVersion:prefs.version,provider:prefs.provider,monthlyBudgetUSD:100,modelPreset:r.modelPreset},at(0));
 setup();testAIProvider(db,admin,{baseVersion:r.version,result:'pass'},at(1));
 for(const provider of ['Anthropic','OpenAI']){
  saveAutomationSettings(db,admin,{baseVersion:prefs.version,mode:prefs.mode,provider,knowledgeRequired:true},at(2));
  assert.equal(r.provider,provider);assert.equal(r.test,null);assert.equal(r.status,'Provider changed');assert.throws(()=>testAIProvider(db,admin,{baseVersion:r.version,result:'pass'},at(3)),/changed/);
 }
 setup();assert.equal(r.status,'Preferences saved');assert.equal(r.liveConnected,false);
});
