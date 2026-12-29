/**
 * V7 SIMULATED email model. No network, credentials, MIME execution or real sending.
 * Mailboxes: {id: STORES.id,storeId,email,country,status,lastSyncedAt,simulated:true,
 * liveConnected:false}. Connected/Paused/Reconnect required are DEMO states only.
 * Inbound input: {mailboxId,id:providerMessageId,threadId,from,fromName?,subject,text,
 * receivedAt?,attachments?:[{name,type,size,status?}],spam?,autoSubmitted?,domestic?,business?}.
 * Stored messages add key (mailbox+provider ID), ticketId, direction, state, reason,
 * receivedAt/recordedAt, candidateCustomerIds and orderVerified:false. Exceptions are
 * messages with state='Exception' (no separate mutable exception collection).
 * Tickets retain the V6 shape and add email:{mailboxId,threadId,customerMatch,
 * candidateCustomerIds,orderVerified:false,needsReview,unread,replyAttention}.
 * Outbox: {id,ticketId,mailboxId,threadId,from,to,cc,text,status,actorId,baseVersion,
 * queuedAt,createdAt,updatedAt,history,simulated:true}. States: Queued/Accepted/Failed/Outcome unknown.
 * Accepted means simulated provider acceptance, never delivery or remedy completion.
 * APIs throw Error on invalid actions. receiveEmail returns a structured disposition;
 * queueReply/simulateReplyResult return the outbox record. initEmail returns db.v7.
 */
import {marketPaused,marketRow,routeContact} from './market-routing.js?v=v74-20261229-md1';
import {BRAND,STORES,storeById,hasGrant,permitted,v7Log} from './v7-config.js?v=v74-20261229-md1';
import {pendingEmailAttempt} from './email-resolution.js?v=v74-20261229-md1';
import {TaskBook} from './operations.js?v=v74-20261229-md1';
import {taskOwnerEligible} from './workflow-access.js?v=v74-20261229-md1';
import {categoryPath,usableCategory} from './catalog.js?v=v74-20261229-md1';
import {bindReplyOutcome,initialiseMailOutcome,pendingEscalations,unansweredMail} from './email-outcomes.js?v=v74-20261229-md1';
import {replyReviewKind,aiReplyProvenance,composerKey} from './ai-assist-v7.js?v=v74-20261229-md1';
import {immutableCopy,actorSnapshot,REPLY_LABELS} from './reply-attribution.js?v=v74-20261229-md1';
import {captureCategorySnapshot} from './category-analytics.js?v=v74-20261229-md1';

const norm=value=>String(value||'').trim().toLowerCase();
const address=value=>/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(value)&&!/[\r\n]/.test(value);
const terminal=t=>['Resolved','Closed'].includes(t.status);
function timestamp(value){const date=new Date(value);if(!value||!Number.isFinite(date.getTime()))throw Error('A valid email timestamp is required.');return date.toISOString();}
function state(db){db.v7??={};db.v7.audit??=[];db.v7.mailboxes??=STORES.map(s=>({id:s.id,storeId:s.id,name:s.name,email:s.email,country:s.country,status:'Connected',lastSyncedAt:null,simulated:true,liveConnected:false}));db.v7.messages??=[];db.v7.outbox??=[];db.v7.emailNext??=0;return db.v7;}
function actor(db,user){const current=db.users.find(u=>u.id===user?.id);if(!current||current.status!=='Active')throw Error('An active staff identity is required.');return current;}
function next(db,prefix){let id;do{id=prefix+(++db.v7.emailNext);}while(db.tickets.some(t=>t.id===id)||db.customers.some(c=>c.id===id)||db.v7.outbox.some(o=>o.id===id));return id;}
function emailMatch(c,email){return [c.email,...(c.aliases||[]).map(a=>typeof a==='string'?a:a.email||a.value||'')].some(x=>norm(x)===email);}
function mailboxFor(db,id){const m=state(db).mailboxes.find(m=>m.id===id),s=storeById(m?.storeId);if(!m||!s||m.email!==s.email)throw Error('Choose an approved international support mailbox.');return m;}
function writableMailbox(db,id){const m=mailboxFor(db,id);if(m.status!=='Connected')throw Error('This mailbox is not connected. Reconnect or resume it before continuing.');return m;}
function canReply(db,u,t){if(!hasGrant(db,u,'read')||!permitted(db,u,'work',t)||!permitted(db,u,'emailSend',t))throw Error('Email send and ticket work permission within this market are required.');}
export function conversationMessages(db,ticketId){
 const time=m=>Date.parse(m.receivedAt||m.recordedAt||m.at)||0;
 return [...(db.v7?.messages||[])].filter(m=>m.ticketId===ticketId).sort((a,b)=>time(a)-time(b)||String(a.id).localeCompare(String(b.id)));
}
export const latestInboundMessage=(db,ticketId)=>conversationMessages(db,ticketId).filter(m=>m.direction==='inbound'&&m.state!=='Exception').at(-1);
function exceptionReason(input,approved){
 if(!approved||input.domestic===true||norm(input.business).includes('rama'))return 'Outside portal scope — international Phoenix gravity-filter support only';
 if(input.spam)return 'Spam — review separately';
 if(input.autoSubmitted&&norm(input.autoSubmitted)!=='no')return 'Automated message — no ticket or automatic reply';
 return '';
}

export function receiveEmail(db,input,user,at=new Date().toISOString()){
 const v=state(db),u=actor(db,user),recordedAt=timestamp(at);
 if(!hasGrant(db,u,'read')||!hasGrant(db,u,'work')&&!hasGrant(db,u,'integrationsManage'))throw Error('Email intake review permission is required.');
 if(!input||!String(input.mailboxId||'').trim()||!String(input.id||'').trim()||!String(input.threadId||'').trim())throw Error('Mailbox, provider message ID and thread ID are required.');
 const key=JSON.stringify([input.mailboxId,input.id]),prior=v.messages.find(m=>m.key===key);
 if(prior)return {message:prior,ticket:db.tickets.find(t=>t.id===prior.ticketId)||null,ticketId:prior.ticketId,duplicate:true,exception:prior.state==='Exception',created:false};
 if(String(input.text||'').length>250000||String(input.subject||'').length>1000)throw Error('This demo accepts email bodies up to 250,000 characters and subjects up to 1,000 characters. Review oversized content at its source.');
 if(!Array.isArray(input.attachments||[])||(input.attachments||[]).length>25)throw Error('Provide a valid attachment list with at most 25 attachments; review larger messages at the source.');
 if((input.attachments||[]).some(a=>!a||typeof a!=='object'||Array.isArray(a)||(a.size!==undefined&&(!Number.isFinite(Number(a.size))||Number(a.size)<0))))throw Error('Each attachment must contain valid metadata and a non-negative finite size. Review malformed attachments at the source.');
 const from=norm(input.from);if(!address(from))throw Error('A valid sender email address is required.');
 const receivedAt=timestamp(input.receivedAt||recordedAt);if(new Date(receivedAt)>new Date(recordedAt))throw Error('Received time cannot be in the future.');
 const known=v.mailboxes.find(m=>m.id===input.mailboxId),approved=!!storeById(known?.storeId)&&known.email===storeById(known.storeId).email;
 let reason=exceptionReason(input,approved);
 if(!reason)writableMailbox(db,input.mailboxId);
 const message={key,id:input.id,mailboxId:input.mailboxId,threadId:input.threadId,from,fromName:String(input.fromName||'').trim(),subject:String(input.subject||'(No subject)').trim()||'(No subject)',text:String(input.text||''),receivedAt,recordedAt,direction:'inbound',simulated:true,ticketId:null,customerId:null,unread:true,needsReview:true,state:'Needs review',reason:'',orderVerified:false,attachments:(input.attachments||[]).map(a=>({name:String(a.name||'Unnamed attachment'),type:String(a.type||'application/octet-stream'),size:Math.max(0,Number(a.size)||0),status:['Available','Blocked','Failed'].includes(a.status)?a.status:'Pending scan',simulated:true}))};
 const linked=v.messages.find(m=>m.mailboxId===input.mailboxId&&m.threadId===input.threadId&&m.ticketId&&m.state!=='Exception');
 let ticket=linked?db.tickets.find(t=>t.id===linked.ticketId):null;
 if(linked&&!ticket)reason='Conversation link unavailable — review before linking';
 if(ticket&&!reason){
  const knownSender=v.messages.some(m=>m.ticketId===ticket.id&&m.direction==='inbound'&&m.state!=='Exception'&&m.from===from)||emailMatch(db.customers.find(c=>c.id===ticket.customerId)||{},from);
  if(!knownSender)reason='Different sender in a known conversation — verify identity before linking';
 }
 if(reason){message.state='Exception';message.reason=reason;message.relatedTicketId=ticket?.id||null;v.messages.push(message);v7Log(db,null,u,'Email exception',reason,recordedAt);return {message,ticket:null,ticketId:null,duplicate:false,exception:true,created:false};}
 const s=storeById(known.storeId),paused=marketPaused(db,s.country),config=marketRow(db,s.country)?.routing;let created=false;
 if(paused&&!config)throw Error('A monitored archive route is required for this mailbox.');
 if(!ticket){
  const candidates=db.customers.filter(c=>emailMatch(c,from)),customerMatch=candidates.length===1?'Email match — order ownership unverified':candidates.length?'Multiple matches — customer review required':'New contact — identity unverified';
  let customer=candidates.length===1?candidates[0]:null;
  if(!customer){customer={id:next(db,'CUS-EMAIL-'),name:message.fromName||from,email:from,phone:'',country:s.country,aliases:[],version:1,provisional:true};db.customers.push(customer);}
  const due=new Date(new Date(receivedAt).getTime()+86400000).toISOString();
  ticket={id:next(db,'EMAIL-'),customerId:customer.id,subject:message.subject,description:message.text,category:'Needs classification',categoryId:'CAT-15',queryTypeId:'',type:'Unclassified',brand:BRAND,storeId:s.id,country:s.country,order:'',channel:db.masters?.['Query Channels']?.find(c=>c.id==='QUE-1')?.name||'Email',channelId:'QUE-1',source:'Email integration (simulated)',status:'Open',owner:'Unassigned',ownerId:'',worker:'',workerId:'',created:recordedAt,received:receivedAt,recorded:recordedAt,creator:'Email service (demo)',lastEditor:'Email service (demo)',version:1,priority:'Normal',nextAction:'Review email and classify issue',due,taskOwner:'Unassigned',resolutionDue:due,slaBasis:input.receivedAt?'Customer receipt · 24 hours':'Receipt unavailable · entry time used',resolvedAt:null,productId:'',product:'',sku:'',capacity:'',events:[],evidence:[],test:false,email:{initialClassification:true,mailboxId:known.id,threadId:message.threadId,customerMatch,candidateCustomerIds:candidates.map(c=>c.id),orderVerified:false,needsReview:true,unread:0,replyAttention:false}};
  captureCategorySnapshot(db,ticket,recordedAt);db.tickets.push(ticket);created=true;
  const eligible=db.users.filter(candidate=>taskOwnerEligible(db,candidate,{ticketId:ticket.id,sourceType:'ticket',step:'email-initial-classification'})&&permitted(db,candidate,'emailSend',ticket));
  const reviewer=(paused&&eligible.find(candidate=>candidate.id===config.leadId))||eligible.find(candidate=>candidate.roles.includes('cs'))||eligible.find(candidate=>candidate.roles.some(role=>['super','head','cm'].includes(role)));
  if(reviewer){db.tasks??=[];db.taskNext??=1000;ticket.owner=reviewer.name;ticket.ownerId=reviewer.id;ticket.taskOwner=reviewer.name;new TaskBook(db,{clock:()=>recordedAt,actor:()=>u}).create({ticketId:ticket.id,step:'email-initial-classification',title:'Review incoming email classification',ownerId:reviewer.id,dueAt:due});}
 }
 ticket.email??={mailboxId:known.id,threadId:message.threadId,customerMatch:'Existing conversation — order ownership unverified',candidateCustomerIds:[],orderVerified:false,needsReview:false,unread:0};
 ticket.email.unread=(ticket.email.unread||0)+1;
 ticket.email.replyAttention=terminal(ticket);
 message.ticketId=ticket.id;message.customerId=ticket.customerId;message.state=created?'Needs review':'Linked';message.candidateCustomerIds=[...ticket.email.candidateCustomerIds];
 v.messages.push(message);known.lastSyncedAt=recordedAt;
 v7Log(db,ticket,u,created?'Email ticket created':'Customer email received',`${message.subject}\n${message.text}${terminal(ticket)?'\nClosed/resolved conversation needs review; reopen explicitly if needed.':''}`,recordedAt);
 ticket.events.at(-1).at=receivedAt;ticket.events.at(-1).emailMessageId=message.id;
 initialiseMailOutcome(db,ticket,message,u,recordedAt,created);
 const route=routeContact(db,ticket,message,u,recordedAt,created);
 return {message,ticket,ticketId:ticket.id,duplicate:false,exception:false,created,...(route?{route}:{})};
}

export function markEmailReviewed(db,ticketId,user,{baseVersion}={},at=new Date().toISOString()){
 const v=state(db),u=actor(db,user),t=db.tickets.find(t=>t.id===ticketId),when=timestamp(at);
 if(!t)throw Error('Ticket not found.');
 if(!hasGrant(db,u,'read')||!permitted(db,u,'work',t))throw Error('Ticket work permission within this market is required.');
 if(t.version!==baseVersion)throw Error('This ticket changed. Read its latest messages before marking the conversation reviewed.');
 if(t.workerId!==u.id)throw Error('Claim this ticket before marking the conversation reviewed.');
 const messages=v.messages.filter(m=>m.ticketId===t.id&&m.direction==='inbound'&&m.state!=='Exception');
 if(!t.email||!messages.length)throw Error('An incoming email conversation is required.');
 const unread=messages.filter(m=>m.unread);
 for(const message of unread){
  message.unread=false;
  if(!message.reviewedAt&&!message.reviewedBy){message.reviewedAt=when;message.reviewedBy=u.id;}
 }
 t.email.unread=0;t.email.replyAttention=terminal(t)&&unansweredMail(db,t.id).length>0;t.email.lastReviewedAt=when;t.email.lastReviewedBy=u.id;
 v7Log(db,t,u,'Email conversation reviewed',`${unread.length} incoming message(s) marked reviewed. Classification and ticket status are unchanged.`,when);
 return t;
}

export const ACKNOWLEDGEMENTS={
 French:'Bonjour, merci de nous avoir contactés. Nous examinons votre demande et vous tiendrons informé(e).',
 English:'Hello, thank you for contacting Phoenix. We are reviewing your query and will keep you updated.'
};
// A signed or reformatted holding template is still a holding reply.
// Keep the original AI acknowledgement as the comparison even after approval edits.
// For a real answer replace the holding text, then confirm the new response.
export function isHoldingReply(text,aiOriginal=''){
 const compact=value=>String(value||'').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 const body=compact(text);
 return [...Object.values(ACKNOWLEDGEMENTS),aiOriginal,
  'We are reviewing your query and will keep you updated',
  'Nous examinons votre demande et vous tiendrons informé',
  'We will check the following before we reply in detail',
  'Voici les points que nous allons vérifier avant de vous répondre'
 ].some(x=>x&&compact(x)&&body.includes(compact(x)));
}
function guardHistoricalAddress(db,t,recipients){
 const c=db.customers.find(x=>x.id===t.customerId);
 if(c&&recipients.some(addr=>norm(addr)!==norm(c.email)&&(c.aliases||[]).some(alias=>norm(alias)===norm(addr))))throw Error('This address is retained for history only. Verify the current customer address and use a new conversation or another confirmed contact channel.');
}
export function queueReply(db,ticketId,user,{text,baseVersion,cc=[],finalConfirmed=false,composerProvenance,escalationReview='',respondsTo,language,acknowledgement}={},at=new Date().toISOString()){
 const v=state(db),u=actor(db,user),t=db.tickets.find(t=>t.id===ticketId),queuedAt=timestamp(at);
 if(!t)throw Error('Ticket not found.');canReply(db,u,t);
 if(terminal(t))throw Error('Reopen this ticket explicitly before sending a new reply.');
 if(t.version!==baseVersion)throw Error('This ticket changed. Review its latest version before sending.');
 if(t.workerId!==u.id)throw Error('Claim this ticket before sending a reply.');
 if(!String(text||'').trim())throw Error('Write a reply before sending.');
 const m=writableMailbox(db,t.email?.mailboxId),latest=latestInboundMessage(db,t.id);
 if(!latest||latest.mailboxId!==m.id)throw Error('An eligible incoming conversation is required.');
 if(v.outbox.some(o=>o.ticketId===t.id&&['Queued','Outcome unknown'].includes(o.status)))throw Error('A reply is queued or its outcome is unknown. Check it before sending another reply.');
 const recipients=Array.isArray(cc)?cc:String(cc).split(',');const cleaned=[...new Set(recipients.map(norm).filter(Boolean))];
 guardHistoricalAddress(db,t,[latest.from,...cleaned]);
 if(cleaned.some(x=>!address(x)))throw Error('Each CC must be a valid email address.');
 if(finalConfirmed!==true)throw Error('Confirm that you reviewed the final reply and recipients before queueing.');
 const attribution=aiReplyProvenance(db,ticketId,u,{baseVersion,text,composerProvenance},queuedAt)||immutableCopy({schemaVersion:1,kind:'human-composed',label:REPLY_LABELS['human-composed'],sentBy:actorSnapshot(u),reviewedBy:actorSnapshot(u),finalConfirmedAt:queuedAt,finalText:String(text).trim(),editedBeforeApproval:false,editedAfterApproval:false,editedFromOriginal:false,providerPreference:null,model:null,promptVersion:null,sourceLabel:'Composed in the portal and finally reviewed by a person. No linked AI draft.',simulation:true,sources:[]});
 const escalation=replyReviewKind(db,t);
 if(escalation&&escalationReview!==escalation)throw Error('Confirm human review of this escalation before queueing a reply.');
 if(pendingEscalations(db,t.id).length)throw Error('A manager must record a decision on each open escalation before a reply can be queued.');
 const key=composerKey(ticketId,u.id);
 const selectedLanguage=language||v.replyLanguage?.[key]||storeById(m.id)?.language||'English';
 if(!['English','French'].includes(selectedLanguage))throw Error('Choose the language of the current reply.');
 const open=unansweredMail(db,t.id);
 const isAck=(acknowledgement??v.replyAcknowledgements?.[key])===true||isHoldingReply(text,attribution.kind==='ai-assisted-demo'?attribution.originalText:'');
 const selected=isAck?[]:(respondsTo??open.map(x=>x.id));
 if(!Array.isArray(selected)||selected.some(id=>!open.some(m=>m.id===id)))throw Error('The selected customer messages changed. Review the conversation.');
 if(!isAck&&open.length&&!selected.length)throw Error('Select the messages this reply answers or mark it as an acknowledgement only.');
 const item={language:selectedLanguage,acknowledgementOnly:isAck,respondsTo:[...new Set(selected)],reviewedTaskIds:open.map(m=>m.escalation?.taskId).filter(Boolean),id:next(db,'OUT-EMAIL-'),ticketId:t.id,mailboxId:m.id,threadId:latest.threadId,inReplyTo:latest.id,from:m.email,to:latest.from,cc:cleaned,text:String(text).trim(),subject:latest.subject,status:'Queued',actorId:u.id,actor:u.name,baseVersion,queuedAt,createdAt:queuedAt,updatedAt:queuedAt,history:[{at:queuedAt,actorId:u.id,status:'Queued'}],simulated:true};
 Object.defineProperty(item,'attribution',{value:attribution,enumerable:true,writable:false,configurable:false});
 if(isAck)item.history[0].action='Acknowledgement only · no answer credit';
 if(escalation)item.history.push({at:queuedAt,actorId:u.id,actor:u.name,status:'Queued',action:escalation,text:'Human review confirmed for '+(open.filter(m=>m.escalation).map(m=>m.id+' · '+m.escalation.reviewedBy).join(', ')||latest.id)});
 delete v.replyAcknowledgements?.[key];delete v.replyProvenance?.[key];delete v.replyDrafts?.[key];delete v.replyLanguage?.[key];
 v.outbox.push(item);v7Log(db,t,u,'Email queued (simulated)',`Reply queued from ${item.from} to ${item.to}. No real message has been sent.`,queuedAt);return item;
}

export function simulateReplyResult(db,id,user,result,at=new Date().toISOString()){
 const v=state(db),u=actor(db,user),item=v.outbox.find(o=>o.id===id),recordedAt=timestamp(at);
 if(!item)throw Error('Queued reply not found.');const t=db.tickets.find(t=>t.id===item.ticketId);if(!t)throw Error('Ticket not found.');
 canReply(db,u,t);if(item.actorId!==u.id&&!hasGrant(db,u,'integrationsManage'))throw Error('Only the sending agent or integration administrator can simulate this result.');
 const status={accepted:'Accepted',failed:'Failed',unknown:'Outcome unknown'}[result];if(!status)throw Error('Choose accepted, failed or unknown.');
 if(Date.parse(recordedAt)<Math.max(Date.parse(item.queuedAt),Date.parse(item.updatedAt||item.queuedAt)))throw Error('The result cannot be earlier than the last recorded email attempt or update.');
 if(item.status===status)return item;
 if(!['Queued','Outcome unknown'].includes(item.status))throw Error('This reply already has a final result.');
 if(status==='Accepted'&&item.status==='Queued')guardHistoricalAddress(db,t,[item.to,...(item.cc||[])]);
 item.status=status;item.resultAt=recordedAt;item.updatedAt=recordedAt;item.history.push({at:recordedAt,actorId:u.id,status});
 if(status==='Accepted'){
  bindReplyOutcome(db,item,{kind:'Accepted demo reply',actorId:item.actorId,channel:'Email',reference:item.id,at:recordedAt,recordedAt});
  t.email.replyAttention=terminal(t)&&unansweredMail(db,t.id).length>0;
  const key=JSON.stringify([item.mailboxId,item.id]);
  const message={key,id:item.id,mailboxId:item.mailboxId,threadId:item.threadId,ticketId:t.id,customerId:t.customerId,direction:'outbound',state:'Accepted',unread:false,needsReview:false,from:item.from,to:item.to,cc:[...item.cc],subject:item.subject,text:item.text,recordedAt,receivedAt:null,simulated:true};
  Object.defineProperty(message,'attribution',{value:immutableCopy(item.attribution),enumerable:true,writable:false,configurable:false});v.messages.push(message);
 }
 v7Log(db,t,u,'Email '+status.toLowerCase()+' (simulated)',`${item.id}: ${status}. ${status==='Accepted'?'Simulated provider acceptance only; delivery and remedy completion are not confirmed.':'No resend or ticket lifecycle change was performed.'}`,recordedAt);return item;
}

// Reconcile the *contact*, not the simulated provider result. This leaves the
// original provider status intact and never changes question or ticket status.
export function recordAlternativeContact(db,ticketId,user,values={},at=new Date().toISOString()){
 const u=actor(db,user),t=db.tickets.find(x=>x.id===ticketId),when=timestamp(at);
 if(!t)throw Error('Ticket not found.');canReply(db,u,t);
 if(t.version!==values.baseVersion||terminal(t)||t.workerId!==u.id)throw Error('Start work and open the current conversation before recording contact.');
 const item=pendingEmailAttempt(db,ticketId);
 if(!item||item.id!==values.attemptId)throw Error('Reply status changed. Review the latest conversation.');
 const channel=values.channel,evidence=String(values.evidence||'').trim();
 if(!['Phone','Chat','In person'].includes(channel)||!evidence||evidence.length>2000||values.confirmed!==true)throw Error('Confirm the alternative contact and provide evidence of the answer shared with the customer.');
 if(Date.parse(when)<Date.parse(item.updatedAt||item.queuedAt))throw Error('Contact cannot predate the latest email update.');
 item.history.push({action:'Alternative contact confirmed',at:when,actorId:u.id,actor:u.name,status:item.status,channel,evidence,text:channel+' · '+evidence});
 item.updatedAt=when;
 bindReplyOutcome(db,item, {kind:'Alternative contact',actorId:u.id,channel,reference:evidence,at:when,recordedAt:when});
 v7Log(db,t,u,'Alternative contact confirmed',item.id+' · '+channel+' · '+evidence,when);
 return item;
}

export function startHumanReply(db,ticketId,user,{baseVersion}={},at=new Date().toISOString()){
 const v=state(db),u=actor(db,user),t=db.tickets.find(t=>t.id===ticketId),when=timestamp(at);
 if(!t)throw Error('Ticket not found.');canReply(db,u,t);if(terminal(t))throw Error('Reopen this ticket explicitly before preparing a reply.');
 if(t.version!==baseVersion)throw Error('This ticket changed. Reopen its latest conversation.');if(t.workerId!==u.id)throw Error('Claim this ticket before preparing a reply.');
 const key=composerKey(ticketId,u.id),prior=v.replyProvenance?.[key];v.replyComposerHistory??=[];v.replyComposerHistory.push(immutableCopy({at:when,actor:actorSnapshot(u),ticketId,action:'Started new human reply',previousDraftId:prior?.draftId||'',discardedText:v.replyDrafts?.[key]||''}));
 delete v.replyAcknowledgements?.[key];delete v.replyProvenance?.[key];delete v.replyLanguage?.[key];v.replyDrafts??={};v.replyDrafts[key]='';v7Log(db,t,u,'Reply composer restarted','Started an empty human reply; earlier AI draft and composer history retained.',when);return t;
}

export function classifyEmailTicket(db,ticketId,user,values={},at=new Date().toISOString()){
 const v=state(db),u=actor(db,user),t=db.tickets.find(t=>t.id===ticketId),when=timestamp(at);
 if(!t)throw Error('Ticket not found.');canReply(db,u,t);
 if(!t.email?.initialClassification||t.categoryId!=='CAT-15'||t.type!=='Unclassified')throw Error('Initial email classification is complete. Use the existing manager classification correction workflow.');
 if(terminal(t))throw Error('Reopen this ticket explicitly before classifying it.');
 if(t.version!==values.baseVersion)throw Error('This ticket changed. Review its latest version before classifying.');
 if(t.workerId!==u.id)throw Error('Claim this ticket before classifying it.');
 const query=db.masters['Query Types'].find(q=>q.id===values.queryTypeId&&q.active&&!q.deleted);
 if(!query)throw Error('Select an active query type.');
 const main=db.categoryNodes.find(n=>n.id===values.mainCategoryId);
 if(!main||main.parentId||main.queryTypeId!==query.id||!usableCategory(db,main))throw Error('Select an active main category for this query type.');
 const children=db.categoryNodes.filter(n=>n.parentId===main.id&&usableCategory(db,n));
 const node=children.length?children.find(n=>n.id===values.childCategoryId):main;
 if(!node||(!children.length&&values.childCategoryId))throw Error('Select an active child category for this main category.');
 const productId=values.productId||'',product=db.masters.Products.find(p=>p.id===productId);
 if(productId&&(!product||product.deleted||!product.active||![t.brand,'Both brands'].includes(product.brand)))throw Error('Select an active product for this brand.');
 if(db.requests.some(r=>r.ticketId===t.id&&r.status==='Approved'))throw Error('An approved service request exists. Use the manager classification correction workflow.');
 const keys=['type','queryTypeId','category','categoryId','productId','product','sku','capacity'];
 const before=Object.fromEntries(keys.map(key=>[key,t[key]||'']));
 const after={type:query.name,queryTypeId:query.id,category:categoryPath(db,node),categoryId:node.id,productId,product:product?.name||'',sku:product?.sku||'',capacity:product?.capacity||''};
 Object.assign(t,after);t.email.initialClassification=false;t.email.needsReview=false;
 before.categorySnapshot=t.categorySnapshot?structuredClone(t.categorySnapshot):null;captureCategorySnapshot(db,t,when,{replace:true});after.categorySnapshot=structuredClone(t.categorySnapshot);
 const change={at:when,actorId:u.id,actor:u.name,reason:'Initial incoming email classification',before,after};(t.classificationHistory??=[]).push(change);
 for(const message of v.messages.filter(m=>m.ticketId===t.id&&m.state==='Needs review')){message.state='Linked';message.needsReview=false;}
 const flow=new TaskBook(db,{clock:()=>when,actor:()=>u});for(const task of (db.tasks||[]).filter(task=>task.ticketId===t.id&&task.step==='email-initial-classification'&&task.status==='open'))flow.finish(task,'Initial email classification completed');
 v7Log(db,t,u,'Email classified',`Initial classification: ${after.category}. Original customer message retained; order ownership remains unverified.`,when);return t;
}

export function demoEmailScenario(name='new-inquiry',at=new Date().toISOString()){
 const receivedAt=timestamp(at);
 const samples={
  'new-inquiry':{mailboxId:'uk',id:'demo-v7-inquiry',threadId:'demo-v7-new-uk',from:'alex.gravity@example.com',fromName:'Alex Demo',subject:'Which gravity filter fits a small kitchen?',text:'Please explain the 6 litre and 8 litre options.'},
  'duplicate-notification':{mailboxId:'uk',id:'demo-v7-inquiry',threadId:'demo-v7-new-uk',from:'alex.gravity@example.com',fromName:'Alex Demo',subject:'Which gravity filter fits a small kitchen?',text:'Please explain the 6 litre and 8 litre options.'},
  'known-customer':{mailboxId:'us',id:'demo-v7-us',threadId:'demo-v7-new-us',from:'zara.demo@example.com',subject:'Please check my gravity-filter delivery',text:'Can you check the delivery? I will confirm my order details.'},
  'french-inquiry':{mailboxId:'fr',id:'demo-v7-fr',threadId:'demo-v7-new-fr',from:'camille.gravity@example.com',fromName:'Camille Demo',subject:'Question sur le filtre à gravité',text:'Bonjour, quelle est la capacité du filtre ?'},
  'ambiguous-customer':{mailboxId:'uk',id:'demo-v7-shared',threadId:'demo-v7-new-shared',from:'household.demo@example.com',subject:'A question about our gravity filter',text:'Please help identify the correct cartridge for our household.'},
  'existing-reply':{mailboxId:'uk',id:'demo-v7-reply-104',threadId:'demo-v7-existing-104',from:'maya.demo@example.com',subject:'Tap leakage',text:'Here is a clearer photo. Please review the existing return.'},
  'closed-reply':{mailboxId:'uk',id:'demo-v7-reply-041',threadId:'demo-v7-existing-041',from:'maya.demo@example.com',subject:'Delivery delay',text:'I have a further question about this earlier case.'},
  'auto-reply':{mailboxId:'uk',id:'demo-v7-auto',threadId:'demo-v7-auto',from:'away@example.com',subject:'Automatic reply',text:'Away from the office.',autoSubmitted:'auto-replied'},
  'domestic':{mailboxId:'uk',id:'demo-v7-domestic',threadId:'demo-v7-domestic',from:'domestic.demo@example.com',subject:'Domestic service enquiry',text:'This enquiry belongs outside the international portal.',domestic:true}
 };if(!samples[name])throw Error('Unknown email sample.');return {...samples[name],receivedAt};
}

export function initEmail(db,at=new Date().toISOString()){
 const v=state(db);if(v.emailInitialized)return v;
 const when=timestamp(at),u=db.users.find(u=>hasGrant(db,u,'read')&&hasGrant(db,u,'work'));if(!u)throw Error('An active email intake reviewer is required to initialize the demo.');
 for(const [ticketId,threadId] of [['DEMO-104','demo-v7-existing-104'],['DEMO-041','demo-v7-existing-041']]){
  const t=db.tickets.find(t=>t.id===ticketId);if(!t)continue;
  t.email={mailboxId:'uk',threadId,customerMatch:'Existing conversation — order ownership unverified',candidateCustomerIds:[t.customerId],orderVerified:false,needsReview:false,unread:0,replyAttention:false};
  const id='demo-v7-original-'+ticketId;v.messages.push({key:JSON.stringify(['uk',id]),id,mailboxId:'uk',threadId,ticketId:t.id,customerId:t.customerId,from:db.customers.find(c=>c.id===t.customerId)?.email||'maya.demo@example.com',subject:t.subject,text:'Historical conversation reference (demo).',receivedAt:t.received,recordedAt:when,direction:'inbound',state:'Linked',unread:false,needsReview:false,simulated:true});
 }
 for(const name of ['new-inquiry','known-customer','french-inquiry','ambiguous-customer','existing-reply','closed-reply'])receiveEmail(db,demoEmailScenario(name,when),u,when);
 v.emailInitialized=true;return v;
}
export const sampleEmailScenario=demoEmailScenario;
export const EMAIL_SCENARIOS=Object.freeze(['new-inquiry','duplicate-notification','known-customer','french-inquiry','ambiguous-customer','existing-reply','closed-reply','auto-reply','domestic']);
