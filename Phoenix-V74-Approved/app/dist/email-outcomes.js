import {historicalProof} from './intake-history.js?v=v74-20261229-md1';
import {managerMayDecide,TaskBook} from './operations.js?v=v74-20261229-md1';
import {currentUser,eligibleUser} from './workflow-access.js?v=v74-20261229-md1';
import {reviewFlags} from './ai-assist-v7.js?v=v74-20261229-md1';
import {v7Log} from './v7-config.js?v=v74-20261229-md1';

import {safetyRecord,safetyDecision,safetyOutcome,referPayment} from './triage.js?v=v74-20261229-md1';
import {disputeSignal} from './triage-signals.js?v=v74-20261229-md1';
const notes=(db,id)=>db.tickets.find(t=>t.id===id)?.pendingContacts||[];
const incoming=(db,id)=>(db.v7?.messages||[]).filter(m=>m.ticketId===id&&m.direction==='inbound'&&m.state!=='Exception');
// Each additional customer message gets a question, a confirmed continuation
// or a recorded courtesy disposition. Reading or answering alone does not
// decide which topic the customer raised.
export function needsTopic(t,m){
 if(!m?.requiresOutcome||m.direction!=='inbound'||m.state==='Exception'||m.ticketId!==t.id||m.outcome?.kind==='Courtesy only')return false;
 if(m.initialEnquiry&&!t.questions?.length)return false; // initial classification handled by ticket controls
 return !t.questions?.some(q=>q.sourceMessageId===m.id||q.id===m.topicLink?.questionId);
}
export function pendingTopics(db,t){
 return t?incoming(db,t.id).filter(m=>needsTopic(t,m)):[];
}
export function linkExistingTopic(db,id,user,input,at){
 const u=currentUser(db,user),t=db.tickets.find(x=>x.id===id);
 if(!t||!eligibleUser(db,u,'work',t)||!eligibleUser(db,u,'emailSend',t)||t.workerId!==u.id||['Resolved','Closed'].includes(t.status))throw Error('Start work on this open ticket to record a topic.');
 if(input.baseVersion!==t.version)throw Error('Review the latest conversation before continuing.');
 const m=pendingTopics(db,t).find(x=>x.id===input.messageId),q=t.questions?.find(x=>x.id===input.questionId);
 if(!m||!q||m.unread||q.sourceMessageId===m.id||input.confirmed!==true)throw Error('Review the message and confirm the existing question it continues.');
 if(!Number.isFinite(Date.parse(at))||Date.parse(at)<Date.parse(m.recordedAt))throw Error('Check the message time.');
 m.topicLink={questionId:q.id,actorId:u.id,at};
 (q.history??=[]).push({at,actorId:u.id,action:'Email continues this question',reason:m.id});
 v7Log(db,t,u,'Email linked to existing question',m.id+' · '+q.id+' · Agent confirmed no new topic.',at);
}
export const unansweredMail=(db,id)=>incoming(db,id).filter(m=>m.requiresOutcome&&!m.outcome);
export const pendingEscalations=(db,id)=>[...unansweredMail(db,id),...notes(db,id)].filter(m=>m.escalation&&!m.escalation.reviewedBy);
export const escalationReviewer=(db,t,u)=>eligibleUser(db,u,'work',t)&&managerMayDecide(u,t);
const book=(db,u,at)=>new TaskBook(db,{clock:()=>at,actor:()=>u});
function route(db,t,m,kind,u,at){
 const managers=db.users.filter(x=>escalationReviewer(db,t,x));
 const rotation=db.masters?.Countries?.find(row=>row.active===false&&row.name===t.country)?.routing;
 const manager=managers.find(x=>x.id===rotation?.leadId)||['cm','head','super'].map(role=>managers.find(x=>x.roles.includes(role)&&x.id!==u.id)).find(Boolean)||managers[0];
 // Keep the message in the inbox even if there is no eligible manager.
 // The hold remains visible and only a restored in-scope manager may clear it.
 const ownerId=manager?.id||'';
 const backups=managers.filter(x=>x.id!==ownerId);
 const backup=kind!=='Safety'?null:backups.find(x=>x.id===rotation?.backupId)||backups.find(x=>x.roles.includes('head'))||backups[0];
 if(kind==='Safety')t.priority='High';
 const task=book(db,u,at).create({ticketId:t.id,sourceType:'ticket',sourceId:t.id+' · '+(m.manual?'Note ':'Mail ')+m.id,step:'email-escalation',
  title:kind+' escalation · review customer '+(m.manual?'update':'email'),ownerId,dueAt:at});
 m.requiresOutcome=true;
 if(backup)task.backupId=backup.id;
 m.escalation={kind,ownerId,taskId:task.id,at,actorId:u.id,...(backup?{backupId:backup.id}:{})};
 if(kind==='Safety')safetyRecord(db,t,m,u,at,task);
 v7Log(db,t,u,kind+' escalation raised',m.id+' · '+task.id+' · '+(manager?manager.name+' ('+ownerId+')'+(backup?' · Backup '+backup.name+' ('+backup.id+')':''):'No eligible manager. Super Admin must assign one.'),at);
}
export function initialiseMailOutcome(db,t,m,u,at,created){
 const flags=reviewFlags(m.subject+' '+m.text);
 if(!m.manual)m.initialEnquiry=!!created;
 // A pure courtesy reply does not create another customer question.
 // Any attachment, risk or substantive addition keeps the message open.
 const courtesy=!created&&!m.attachments?.length&&/^(?:thanks(?: very much)?|thank you(?: very much| for (?:that|your help))?|merci(?: beaucoup)?)\s*[.!]*$/i.test(m.text.trim());
 const knownService=(db.requests||[]).some(r=>r.ticketId===t.id&&!r.supersededBy&&r.status==='Approved');
 // A reference to a remedy already under active management does not
 // re-request it. New service requests and payment disputes still escalate.
 const newRequest=reviewFlags(m.text.replace(/\b(?:existing|approved|ongoing) (?:return|replacement|refund|cancellation)\b/ig,'')).risky;
 const service=flags.risky&&(!knownService||newRequest||/\b(?:dispute|refund|chargeback|bank|banque|litige)\b/i.test(m.subject));
 m.requiresOutcome=true;
 m.courtesyOnly=courtesy&&!flags.safety&&!service;
 if(flags.safety||m.flaggedByAgent||service)route(db,t,m,flags.safety||m.flaggedByAgent?'Safety':'Service',u,at);
 if(disputeSignal(m.subject+' '+m.text))referPayment(db,t,m,u,at);
}
function current(db,ticketId,user,input,at){
 const u=currentUser(db,user),t=db.tickets.find(x=>x.id===ticketId);
 if(!t||!eligibleUser(db,u,'work',t))throw Error('This message is outside your support scope.');
 if(t.version!==input.baseVersion)throw Error('Review the latest conversation before continuing.');
 const m=(input.manual?notes(db,t.id):incoming(db,t.id)).find(m=>m.id===input.messageId);
 if(!m||m.outcome)throw Error('Open a current incoming message without an outcome.');
 if(!Number.isFinite(Date.parse(at))||Date.parse(at)<Date.parse(m.recordedAt))throw Error('Check the recorded message time.');
 return {m,t,u};
}
export function addContact(db,t,u,text,occurredAt,recordedAt,forceSafety=false){
 const message={id:'Update-'+t.id+'-'+t.version,text,actorId:u.id,at:recordedAt,recordedAt,receivedAt:occurredAt,subject:'',manual:true};
 if(forceSafety)message.flaggedByAgent=true;
 (t.pendingContacts??=[]).push(message);
 t.unreviewedContact=t.pendingContacts[0];
 initialiseMailOutcome(db,t,message,u,recordedAt,false);
}
export function recordContactOutcome(db,ticketId,user,input,at){
 const {m,t,u}=current(db,ticketId,user,{...input,manual:true},at);
 if(t.workerId!==u.id||t.unreviewedContact?.id!==m.id||['Resolved','Closed'].includes(t.status))throw Error('Start work and review the next open update first.');
 if(m.escalation&&!m.escalation.reviewedBy)throw Error('Ask a manager to record a decision on this update first.');
 const proof=historicalProof(t,input,outsideProof(input,m.escalation?.reviewedAt||m.receivedAt,at),'Customer update answered');
 logOutsideProof(db,t,u,m,proof,'Customer update answered');
 safetyOutcome(db,m,{...proof,actorId:u.id});
 t.pendingContacts.shift();
 if(t.pendingContacts.length)t.unreviewedContact=t.pendingContacts[0];else delete t.unreviewedContact;
}
export function flagEmailConcern(db,ticketId,user,input,at){
 const {m,t,u}=current(db,ticketId,user,input,at);
 if(m.escalation||!['Safety','Service'].includes(input.kind))throw Error('Select an unflagged message and choose a concern.');
 route(db,t,m,input.kind,u,at);
}
export function recordCourtesy(db,ticketId,user,input,at){
 const {m,t,u}=current(db,ticketId,user,input,at);
 const reason=String(input.reason||'').trim();
 if(!m.courtesyOnly||m.escalation||m.unread||t.workerId!==u.id||reason.length<5||reason.length>250)throw Error('Review this message and confirm a courtesy-only reason before continuing.');
 m.outcome={kind:'Courtesy only',actorId:u.id,channel:'Email',at,recordedAt:at,reference:reason};
 if(m.manual){
  t.pendingContacts=t.pendingContacts.filter(note=>note.id!==m.id);
  if(t.pendingContacts.length)t.unreviewedContact=t.pendingContacts[0];else delete t.unreviewedContact;
 }else t.email.replyAttention=['Closed','Resolved'].includes(t.status)&&unansweredMail(db,ticketId).length>0;
 v7Log(db,t,u,'Courtesy acknowledgement',m.id+' · '+reason,at);
}
export const DECISIONS=['Escalation action completed','Reviewed and cleared'];
export function reviewEmailConcern(db,ticketId,user,input,at){
 const {m,t,u}=current(db,ticketId,user,input,at);
 if(!escalationReviewer(db,t,u))throw Error('An in-scope Country Manager, Head of CS or Super Admin must record this decision.');
 if(!m.escalation||m.escalation.reviewedBy)throw Error('Select an open escalation.');
 const note=String(input.reason||'').trim(),decision=input.decision;
 if(!DECISIONS.includes(decision)||note.length<5||note.length>2000||input.confirmed!==true)throw Error('Confirm the decision and record the action or a clear reason for clearance.');
 const taskBook=book(db,u,at),task=taskBook.get(m.escalation.taskId);
 if(!task||task.ticketId!==t.id||task.step!=='email-escalation'||task.status!=='open'||Date.parse(at)<Date.parse(m.escalation.at))throw Error('Review the latest escalation and its time.');
 const initial=m.escalation;
 if(initial.kind==='Safety'&&db.tasks.some(x=>x.paymentReview?.safetyTaskIds.includes(initial.taskId)&&x.paymentReview.verifiedBy===u.id))throw Error('A manager other than the Finance verifier must review this safety concern.');
 m.escalation={...initial,ownerId:task.ownerId,reviewedBy:u.id,reviewedAt:at,decision,reason:note};
 try{taskBook.finish(task,decision+' · '+note);}catch(e){m.escalation=initial;throw e;}
 safetyDecision(task,m);
 v7Log(db,t,u,m.escalation.kind+' escalation reviewed',m.id+' · '+task.id+' · '+decision+' · '+note,at);
}
export function outsideProof(input,since,at){
 const ref=String(input.reference||'').trim(),date=input.contactAt;
 const ms=Date.parse(date+'+05:30'),min=Date.parse(since),max=Date.parse(at);
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(date)||!Number.isFinite(ms)||new Date(ms+19800000).toISOString().slice(0,16)!==date||!Number.isFinite(max)||ms>max||!Number.isFinite(min)||min>max||Math.floor(ms/60000)<Math.floor(min/60000))throw Error('Choose an actual contact time from receipt or escalation review up to now (IST).');
 if(!['Email','Phone','Chat','In person'].includes(input.channel)||ref.length<3||ref.length>250||input.confirmed!==true)throw Error('Confirm the actual channel and enter a short evidence reference.');
 return {kind:'Outside reply',channel:input.channel,reference:ref,at:new Date(Math.max(ms,min)).toISOString(),recordedAt:at};
}
function logOutsideProof(db,t,u,m,proof,type){
 const event=v7Log(db,t,u,type,m.id+' · '+proof.channel+' · '+proof.at+' · '+proof.reference,proof.recordedAt);
 const detail={at:proof.at,emailMessageId:m.id};
 if(proof.historicalReason)Object.assign(detail,{historicalReason:proof.historicalReason,historicalReference:proof.reference});
 Object.assign(event,detail);Object.assign(db.v7.audit.at(-1),detail);
}
export function recordOutsideReply(db,ticketId,user,input,at){
 const {m,t,u}=current(db,ticketId,user,input,at);
 if(!m.requiresOutcome||t.workerId!==u.id||!eligibleUser(db,u,'emailSend',t)||['Resolved','Closed'].includes(t.status))throw Error('Open the ticket and start work before recording an outside answer.');
 if(m.escalation&&!m.escalation.reviewedBy)throw Error('A manager must review the escalation first.');
 if(m.unread)throw Error('Mark the conversation reviewed first.');
 const proof=historicalProof(t,input,outsideProof(input,m.escalation?.reviewedAt||m.receivedAt,at),'Outside reply recorded');
 m.outcome={...proof,actorId:u.id};safetyOutcome(db,m,m.outcome);
 logOutsideProof(db,t,u,m,proof,'Outside reply recorded');
 return m.outcome;
}
// Bind only the specific messages selected when queuing. A later arrival
// or a newly flagged concern cannot be swept up by provider reconciliation.
export function bindReplyOutcome(db,item,proof){
 for(const m of unansweredMail(db,item.ticketId)){
  if(!item.respondsTo?.includes(m.id)||m.mailboxId!==item.mailboxId||m.threadId!==item.threadId)continue;
  if(m.escalation&&(!m.escalation.reviewedBy||!item.reviewedTaskIds?.includes(m.escalation.taskId)))continue;
  m.outcome={...proof};safetyOutcome(db,m,m.outcome);
 }
}
