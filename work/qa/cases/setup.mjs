// Target: Support Desk V7.2. Synthetic, in-memory only.
// Usage: node channels-scenarios.mjs [directory containing dist/]
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2] || process.env.DESK_REPO || resolve('../app'));
const lib=file=>import(pathToFileURL(resolve(root,'dist',file+'.js')).href);
const {seed}=await lib('data'),{initialiseCatalog}=await lib('catalog'),{initialiseOperations,TaskBook}=await lib('operations'),{prepareV7}=await lib('v7-bootstrap'),{initAIAccess}=await lib('access-v7'),{STORES}=await lib('v7-config');
const E=await lib('email-v7'),A=await lib('ai-assist-v7'),K=await lib('knowledge-v7'),O=await lib('onboarding-v7'),C=await lib('cloudtalk-v7'),R=await lib('reviews-v7'),Q=await lib('questions'),S=await lib('question-suggestions');
const {validateTicketStatus}=await lib('workflow-access'),{resolutionIssue}=await lib('replacements'),{createV7UI}=await lib('v7-ui');
const t0='2026-12-24T10:00:00.000Z',at=(minutes=0)=>new Date(Date.parse(t0)+minutes*60000).toISOString();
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
 const rows=S.suggestQuestions(db,t).map(q=>({...q,dueAt:'2026-12-25T15:30',ownerId:u.id,status:mode}));assert.equal(rows.length,1);
 const prepared=Q.prepareQuestions(db,t,u,rows,t0,{initial:true,sourceMessageId:receipt.message.id});
 E.classifyEmailTicket(db,t.id,u,{...rows[0],productId:rows[0].productIds[0],baseVersion:t.version},t0);Q.recordQuestions(t,prepared,flow);
 E.markEmailReviewed(db,t.id,u,{baseVersion:t.version},t0);return t;
}
const draft=(f,date=t0)=>A.generateAIDraft(f.db,f.t.id,f.u,{language:'English',baseVersion:f.t.version},date);
function use(f,d){const {db,u,t}=f;A.reviewAIDraft(db,d.id,u,{action:'approve',baseVersion:t.version,draftVersion:d.version,text:d.text},at(1));return A.useAIDraft(db,d.id,u,{baseVersion:t.version,draftVersion:d.version},at(2));}
const queue=(f,text='Thank you. This is the reply to the customer.',time=at(3),v={})=>E.queueReply(f.db,f.t.id,f.u,{text,baseVersion:f.t.version,finalConfirmed:true,...v},time);
function tryClose(f){const {db,t,u,flow}=f;for(const status of ['Resolved','Closed']){validateTicketStatus(db,u,t,status,'Reviewing resolution');const gate=resolutionIssue(db,t.id,flow.open(t.id));if(gate)return gate;
 if(status==='Resolved')t.resolvedAt=at(10);Object.assign(t,{status,version:t.version+1});}return '';}

export {lib,fixture,at,t0,intake,email,draft,queue,use,tryClose,STORES,A,E,O,K,assert};
