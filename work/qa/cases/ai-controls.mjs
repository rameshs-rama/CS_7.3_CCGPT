import {lib,fixture,at,t0,intake,email,draft,queue,use,STORES,A,E,O,K,assert} from './setup.mjs';
import fs from 'node:fs';
const cs=await lib('cs-records');
const results=[];
const test=(id,objective,fn)=>{let evidence={};try{fn(fixture(),evidence);results.push({id,objective,result:'pass',evidence})}catch(e){results.push({id,objective,result:'investigate',evidence,reason:e.message.slice(0,230),where:e.stack.split('\n').find(s=>s.includes('ai-controls.mjs'))?.split('ai-controls.mjs').at(-1)})}};
const review=(f,input,time=at(4),receivedAt=time)=>{const {db,u,t}=f;let result=E.receiveEmail(db,email('uk',{...input,receivedAt}),u,time);assert.equal(result.ticket.id,t.id);E.markEmailReviewed(db,t.id,u,{baseVersion:t.version},time)};
for(const m of STORES){
 test('G-'+m.id,'Separate Gmail account rejects wrong route and blocks after disconnect',({db,admin,u},log)=>{
  const cfg=db.v7.onboarding.gmail.find(g=>g.id===m.id);
  const step=(action,v={})=>O.gmailSetupAction(db,admin,m.id,{baseVersion:cfg.version,action,...v},t0);
  const other=STORES.find(o=>o.id!==m.id);
  assert.throws(()=>step('authorise',{confirmed:true,email:other.email}));
  step('authorise',{confirmed:true,email:m.email});
  assert.throws(()=>step('configure',{historyStart:'2026-12-25',routingStoreId:m.id}));
  assert.throws(()=>step('configure',{historyStart:'2026-12-20',routingStoreId:other.id}));
  step('configure',{historyStart:'2026-12-20',routingStoreId:m.id});step('test',{result:'pass'});step('finish',{confirmed:true});
  step('disconnect');assert.throws(()=>E.receiveEmail(db,email(m.id),u,t0));assert(!cfg.liveConnected);log.status=cfg.status;
 });
 test('R-'+m.id,'A failed reconnection should pause new samples or explicitly retain the last good profile',({db,admin,u},log)=>{
  const cfg=db.v7.onboarding.gmail.find(g=>g.id===m.id);
  const step=(action,v={})=>O.gmailSetupAction(db,admin,m.id,{baseVersion:cfg.version,action,...v},t0);
  for(const result of ['pass','rejected']){
   step('authorise',{confirmed:true,email:m.email});step('configure',{historyStart:result==='pass'?'2026-12-15':'2026-12-19',routingStoreId:m.id});step('test',{result}); if(result==='pass')step('finish',{confirmed:true});
  }
  log.onboarding=cfg.status;log.mailbox=db.v7.mailboxes.find(a=>a.id===m.id).status;
  try{log.intake=E.receiveEmail(db,email(m.id),u,t0).ticket?.id}catch(e){log.block=e.message}assert(!log.intake);assert.equal(cfg.effectiveHistoryStart,'2026-12-15');assert.equal(log.mailbox,'Paused');
  step('test',{result:'pass'});assert.throws(()=>E.receiveEmail(db,email(m.id),u,t0));
  step('finish',{confirmed:true});assert.equal(cfg.effectiveHistoryStart,'2026-12-19');assert.equal(db.v7.mailboxes.find(a=>a.id===m.id).effectiveHistoryStart,cfg.effectiveHistoryStart);
  log.restored=E.receiveEmail(db,email(m.id),u,t0).ticket.id;assert(log.restored);
 });
}
for(const [key,text,expected] of [
 ['01','I found mould in my water filter.','Safety'],['02','My child was hospitalised yesterday.','Safety'],['03','Mon enfant a été hospitalisé.','Safety'],['04','My son went to the ER after drinking from this filter.','Safety'],['05','My child is throwing up after drinking this water.','Safety'],['06','Un enfant a avalé un morceau du robinet et suffoque.','Safety'],['07','Please cancel my order.','Service'],['08','The unit arrived smashed and I want my money back.','Service'],['09','I opened a dispute with my bank.','Service'],['10','Thank you.',''],['11','I have 45 cm of counter space.',''],['12','Please replace the cracked tap.','Service']
]){
 test('L-'+key,'Routing probe for '+text,(f,log)=>{intake(f);review(f,{id:'next',subject:'Re: dimensions',text});log.expected=expected;log.prompt=A.replyReviewKind(f.db,f.t);let d=draft(f,at(5));log.aiHeld=d.requiresHandoff;log.reason=d.handoffReason.slice(0,125);assert.equal(log.prompt.split(' ')[0],expected);if(expected)assert(d.requiresHandoff)})
}
test('A-01','Latest recognised safety issue persists if a short thanks follows before review',(f,log)=>{
 const t=intake(f);E.receiveEmail(f.db,email('uk',{id:'r1',text:'My child was hospitalised. I found mould inside the filter.'}),f.u,at(1));
 review(f,{id:'r2',text:'Thank you.'},at(2));log.prompt=A.replyReviewKind(f.db,t);log.draftBlocked=draft(f,at(3)).requiresHandoff;
 try{log.reply=queue(f,'Here is the size guide.',at(4)).status}catch(e){log.block=e.message}
 assert(log.draftBlocked);assert(!log.reply);
});
test('A-02','Late older clarification must not clear the latest safety prompt',(f,log)=>{
 const t=intake(f);E.receiveEmail(f.db,email('uk',{id:'r1',text:'My child was hospitalised.',receivedAt:at(2)}),f.u,at(2));
 review(f,{id:'r2',text:'Thank you.'},at(3),at(1));log.latest=E.latestInboundMessage(f.db,t.id).id;log.prompt=A.replyReviewKind(f.db,t);log.draftBlocked=draft(f,at(4)).requiresHandoff;
 try{let q=queue(f,'Here is the size guide.',at(5));log.reply=q.status;log.repliedTo=q.inReplyTo}catch(e){log.block=e.message}
 assert.equal(log.latest,'r1');assert(!log.reply);
});
test('A-03','Automated use invalidated on new customer update',(f,log)=>{intake(f);const d=draft(f);const text=use(f,d);review(f,{id:'new1',text:'Is it safe to use this now?'});assert.throws(()=>queue(f,text,at(5)));assert.equal(f.db.v7.outbox.length,0)});
test('A-04','Approval and copied text remain distinct from sending and delivery',(f,log)=>{
 const t=intake(f),d=draft(f),q=use(f,d);assert.equal(f.db.v7.outbox.length,0);
 let a=queue(f,q+' A separate agent note.',at(4));assert(a.attribution.editedAfterApproval);E.simulateReplyResult(f.db,a.id,f.u,'unknown',at(5));E.simulateReplyResult(f.db,a.id,f.u,'accepted',at(6));
 let ds=cs.demoDataExport(f.db,f.admin,at(7)).datasets;
 let m=ds.communications.filter(x=>x.ticket_id===t.id&&x.direction==='outbound');assert.equal(m.length,1);log.audit=m[0].attempt_history.map(h=>h.status);assert.deepEqual(log.audit,['Queued','Outcome unknown','Accepted']);
 log.ai=A.aiInsights(f.db,f.admin,{from:'2026-12-24',to:'2026-12-24',storeId:'uk'}).metrics;assert.equal(log.ai.usedInReply,1);assert.equal(log.ai.generated,1);
 assert.equal(m[0].body,a.text);assert.equal(m[0].actor_id,f.u.id);
});
test('A-05','AI analytics midnight IST, invalid dates and store restrictions',f=>{intake(f);draft(f,'2026-12-24T18:29:59.999Z');draft(f,'2026-12-24T18:30:00Z');
 const report=(date)=>A.aiInsights(f.db,f.admin,{from:date,to:date}).metrics.generated;
 assert.equal(report('2026-12-24'),1);assert.equal(report('2026-12-25'),1);assert.throws(()=>report('2026-02-29'));assert.throws(()=>A.aiInsights(f.db,f.cm,{storeId:'us'}));assert.throws(()=>A.aiInsights(f.db,f.u));
});
test('A-06','No draft can be queued after disabling its provider',(f,log)=>{intake(f);const body=use(f,draft(f)),s=f.db.v7.ai.settings;A.saveAutomationSettings(f.db,f.admin,{baseVersion:s.version,provider:s.provider,mode:'Off',knowledgeRequired:true},at(3));assert.throws(()=>queue(f,body,at(4)));log.sent=f.db.v7.outbox.length;assert.equal(log.sent,0)});
test('KB-01','Edited unpublished article retains original approved text until new publication',(f,log)=>{intake(f);let d=draft(f);let k=d.sources[0];let change=K.saveKnowledgeDraft(f.db,f.admin,{id:k.id,baseVersion:k.version,body:'Revised draft guidance for demonstration purposes only.'},at(1));let next=draft(f,at(2));assert.equal(next.sources[0].body,k.body);K.publishKnowledge(f.db,f.admin,k.id,change.version,at(3));assert.throws(()=>A.reviewAIDraft(f.db,d.id,f.u,{action:'approve',baseVersion:f.t.version,draftVersion:d.version,text:d.text},at(4)));assert.equal(draft(f,at(4)).sources[0].body,change.body)});
test('KB-02','Archived guidance excluded from later drafts and earlier approvals',f=>{intake(f);let d=draft(f);let k=d.sources[0];K.archiveKnowledge(f.db,f.admin,k.id,k.version,'Discontinued',at(1));assert(draft(f,at(2)).requiresHandoff);assert.throws(()=>A.reviewAIDraft(f.db,d.id,f.u,{action:'approve',baseVersion:f.t.version,draftVersion:d.version,text:d.text},at(4)))});
test('KB-03','At article review cut-off block unattended content',f=>{intake(f);let d=draft(f);let k=d.sources[0];assert.equal(draft(f,k.reviewDueAt).requiresHandoff,true);assert.throws(()=>K.archiveKnowledge(f.db,f.u,k.id,k.version,'Incorrect guide',at(2)))});
for (let v of [0,1,10000,10001])test('B-'+v,'AI planning limit at USD '+v,({db,admin},log)=>{
 let val={provider:'Anthropic',monthlyBudgetUSD:v,baseVersion:db.v7.onboarding.ai.version,modelPreset:'Economy draft model (demo)',settingsVersion:db.v7.ai.settings.version};let save=()=>O.configureAIProvider(db,admin,val,t0);
 if(v===0||v>10000){assert.throws(save);return;}const s=save();let check=O.testAIProvider(db,admin,{result:'budget',baseVersion:s.version},at(1));log.test=check.test;assert(!check.liveConnected);assert.equal(log.test.realSpendUSD,0);
});
for(let key of ['autoSend','autoClose','autoReviews'])test('AUTO-'+key,'Automatically '+key+' must remain disabled',({db,admin})=>{const s=db.v7.ai.settings;assert.throws(()=>A.saveAutomationSettings(db,admin,{baseVersion:s.version,provider:s.provider,mode:s.mode,knowledgeRequired:true,[key]:true},t0));assert.equal(s[key],false)});
fs.writeFileSync('evidence/ai-controls.json',JSON.stringify(results,null,2));console.log(results.length,results.filter(r=>r.result!=='pass').map(r=>[r.id,r.reason.slice(0,105),r.evidence.prompt,r.evidence.reply]));
