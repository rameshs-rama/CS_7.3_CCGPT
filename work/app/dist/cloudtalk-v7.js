import {addContact} from './email-outcomes.js?v=v74-20261229-md1';
import {reviewFlags} from './ai-assist-v7.js?v=v74-20261229-md1';
import {normalPhone as nationalPhone} from './catalog.js?v=v74-20261229-md1';
// CloudTalk Essential workflow demonstration. No network, telephony, credentials or recordings.
import {STORES,v7Log} from './v7-config.js?v=v74-20261229-md1';
import {currentUser,eligibleUser,requireAction} from './workflow-access.js?v=v74-20261229-md1';
import {TaskBook,future} from './operations.js?v=v74-20261229-md1';

export const WRONG_NUMBER_REASONS=['Confirmed wrong number','Spam or automated call','Invalid number','Unrelated enquiry','Other verified reason'];
export const CALL_DISPOSITIONS=['Question answered','Callback required','No answer','Continue in ticket','Wrong number','No further contact requested','Cancelled before connection'];
export const CALL_OUTCOMES=['Agent answered','Customer answered','Completed','No answer','Busy','Failed','Outcome unknown','Cancelled'];
const ACTIVE=['Agent ringing','Customer ringing','In progress','Incoming ringing','Outcome unknown'];
const DONE=['Completed','No answer','Busy','Failed','Missed','Cancelled'];
const str=v=>String(v??'').trim();
const when=v=>{const d=new Date(v);if(!v||!Number.isFinite(+d))throw Error('A valid call time is required.');return d.toISOString();};
const getTicket=(db,id)=>db.tickets.find(t=>t.id===id);
const market=id=>STORES.find(s=>s.id===id);
export function normaliseCallPhone(value){const p=str(value).replace(/[ ()\-.]/g,'');if(!/^\+[1-9]\d{7,14}$/.test(p))throw Error('Enter an international phone number beginning with + and country code (E.164).');const canonical=nationalPhone(p);if(canonical.length<8)throw Error('Check the international phone number.');return '+'+canonical;}
export function initCloudTalk(db){
 db.v7??={};db.v7.audit??=[];db.tasks??=[];db.taskNext??=0;
 db.v7.cloudtalk??={config:{version:1,enabledMarkets:['us'],agentUserId:'U2',providerAgentId:'demo-agent-1',dailyPlanningVolume:50,mode:'Simulation',liveConnected:false},calls:[],events:[],next:0};
 return db.v7.cloudtalk;
}
function read(db,user){const u=currentUser(db,user);if(!eligibleUser(db,u,'read'))throw Error('Shared ticket read permission is required.');return u;}
function enabled(db,id){const s=market(id);if(!s||!initCloudTalk(db).config.enabledMarkets.includes(id))throw Error('This market is not enabled for the call pilot. UK and France each need explicit setup.');return s;}
function mapped(db,user,id){const u=read(db,user),s=enabled(db,id),cfg=initCloudTalk(db).config;if(!eligibleUser(db,u,'work',{country:s.country})||cfg.agentUserId!==u.id||!str(cfg.providerAgentId))throw Error('An active mapped call agent with ticket work permission in this market is required.');return u;}
function owned(db,user,t){const u=requireAction(db,user,'work',t);if(t.workerId!==u.id)throw Error('Start working on this ticket before making or linking a call.');return u;}
function callById(db,id){const c=initCloudTalk(db).calls.find(c=>c.id===id);if(!c)throw Error('Call not found.');return c;}
function writable(db,user,c,{allowTerminal=false}={}){const u=mapped(db,user,c.marketId);if(c.agentUserId!==u.id)throw Error('This call belongs to a different mapped agent.');const t=getTicket(db,c.ticketId);if(t){requireAction(db,u,'work',t,{allowTerminal});if(t.workerId!==u.id)throw Error('Start working on the linked ticket before updating this call.');}return u;}
function fresh(c,version){if(c.version!==version)throw Error('This call changed. Refresh its latest state before continuing.');}
function book(db,u,at){return new TaskBook(db,{clock:()=>at,actor:()=>u});}
function currentTime(c,time){if(new Date(time)<new Date(c.createdAt)||new Date(time)<new Date(c.updatedAt||c.createdAt))throw Error('A call update cannot be earlier than its latest recorded event.');}
function preflightFinish(db,c,u,time,all=false){const preview=structuredClone(db),tasks=book(preview,u,time);for(const t of preview.tasks.filter(t=>t.sourceType==='call'&&t.sourceId===c.id&&(all||t.step==='disposition')))tasks.finish(t,'Preflight call completion');}
export const continuedTaskSnapshot=t=>JSON.stringify([t?.id,t?.ownerId,t?.status,t?.dueAt,t?.title]);
function history(db,c,u,action,at,detail={}){c.history.push({at,actorId:u.id,actor:u.name,action,...detail});c.updatedAt=at;c.version++;v7Log(db,getTicket(db,c.ticketId),u,'Call · '+action,`${c.id} · ${c.direction} · ${c.phone}. Demonstration only; no real call.`,at);}
const contactStop=(db,c)=>initCloudTalk(db).calls.find(x=>x.phone===c.phone&&x.disposition==='No further contact requested');
function task(db,c,u,step,title,at){
 // A new inbound signal is still recorded and reviewed. It cannot itself
 // reverse a previous verified request for no contact.
 const stop=step==='callback'&&contactStop(db,c);
 if(stop){
  c.followupRequired=false;c.followupCompletedAt=at;c.followupOutcome='No callback · no-contact request on '+stop.id;
  const tasks=book(db,u,at);
  for(const t of db.tasks.filter(t=>t.sourceType==='call'&&t.step==='callback'&&t.sourceId===c.id&&t.status==='open'))tasks.finish(t,c.followupOutcome,'cancelled');
  return;
 }
 return book(db,u,at).create({ticketId:c.ticketId||null,sourceType:'call',sourceId:c.id,step,title,ownerId:c.agentUserId,dueAt:future(24,at)});}
function needsWork(db,c){return ACTIVE.includes(c.status)||!c.disposition||c.followupRequired&&!c.followupCompletedAt||db.tasks.some(t=>t.sourceType==='call'&&t.sourceId===c.id&&t.status==='open');}
export function configureCloudTalk(db,user,values,at=new Date().toISOString()){
 const u=read(db,user);if(!eligibleUser(db,u,'integrationsManage'))throw Error('Integration management permission is required.');
 const v=initCloudTalk(db),cfg=v.config,time=when(at);if(values.baseVersion!==cfg.version)throw Error('Call setup changed. Reopen setup.');
 const ids=[...new Set(values.enabledMarkets||[])];if(!ids.includes('us')||ids.some(id=>!market(id)))throw Error('Keep the USA pilot enabled. Only UK and France may be added explicitly.');
 const agent=db.users.find(x=>x.id===values.agentUserId);if(!agent||ids.some(id=>!eligibleUser(db,agent,'work',{country:market(id).country})))throw Error('Choose one active agent with read and work permission for every enabled market.');
 const outstanding=v.calls.filter(c=>needsWork(db,c));
 if(outstanding.some(c=>!ids.includes(c.marketId)))throw Error('Finish outstanding call work before disabling its market.');
 const handover=outstanding.filter(c=>c.agentUserId!==agent.id);
 if(handover.length&&(!values.handoverOutstanding||!str(values.reason)))throw Error('Explicitly hand over outstanding call work with a reason before changing the mapped agent.');
 // Check every affected call before changing any owner or deadline.
 for(const c of handover)currentTime(c,time);
 for(const c of handover){const previousAgentUserId=c.agentUserId;c.originalAgentUserId??=previousAgentUserId;c.agentUserId=agent.id;const tasks=book(db,u,time);for(const item of db.tasks.filter(t=>t.sourceType==='call'&&t.sourceId===c.id&&t.status==='open'))tasks.revise(item,{ownerId:agent.id,dueAt:item.dueAt,reason:str(values.reason)});if(ACTIVE.includes(c.status))c.status='Outcome unknown';history(db,c,u,'Outstanding call work handed over',time,{previousAgentUserId,agentUserId:agent.id,reason:str(values.reason)});}
 const before=structuredClone(cfg);Object.assign(cfg,{agentUserId:agent.id,enabledMarkets:ids,version:cfg.version+1});
 v7Log(db,null,u,'Call setup changed (demo)',`Mapped ${agent.name}; markets ${ids.join(', ')}. No CloudTalk account connected.`,time);v.events.push({at:time,actorId:u.id,type:'Setup',before,after:structuredClone(cfg),handoverReason:str(values.reason)});return cfg;
}
export function callPhoneMatches(db,user,phone){read(db,user);const p=normaliseCallPhone(phone);return db.customers.filter(c=>{try{return normaliseCallPhone(c.phone)===p;}catch{return false;}}).map(c=>({customerId:c.id,name:c.name,email:c.email,phone:c.phone,ticketIds:db.tickets.filter(t=>t.customerId===c.id&&!t.test).map(t=>t.id)}));}
export function startOutboundCall(db,ticketId,user,values={},at=new Date().toISOString()){
 const v=initCloudTalk(db),t=getTicket(db,ticketId);if(!t)throw Error('Select an existing ticket.');const s=STORES.find(s=>s.country===t.country),u=mapped(db,user,s?.id);owned(db,u,t);
 const c=db.customers.find(c=>c.id===t.customerId);if(!c)throw Error('The linked customer is unavailable.');
 const phone=normaliseCallPhone(values.phone||c.phone);if(phone!==normaliseCallPhone(c.phone))throw Error('Use the customer’s recorded phone. Review contact corrections before calling another number.');
 const requestId=str(values.requestId);if(!requestId)throw Error('A local call request identifier is required.');
 const existing=v.calls.find(c=>c.requestId===requestId);if(existing){if(existing.ticketId!==ticketId||existing.phone!==phone||existing.agentUserId!==u.id)throw Error('This request identifier already belongs to another call.');return existing;}
 if(t.version!==values.baseVersion)throw Error('This ticket changed. Review it before calling.');
 if(v.calls.some(c=>c.phone===phone&&['Wrong number','No further contact requested'].includes(c.disposition)))throw Error('This number has a wrong-number or no-further-contact disposition. Review the customer contact before making any new call.');
 if(v.calls.some(c=>(c.phone===phone||c.agentUserId===u.id)&&ACTIVE.includes(c.status)))throw Error('A call is active or its outcome is unknown. Check that call before redialling or starting another agent call.');
 const time=when(at),call={id:'CALL-DEMO-'+(++v.next),callUuid:'local-'+requestId,requestId,direction:'Outbound',marketId:s.id,phone,agentUserId:u.id,providerAgentId:v.config.providerAgentId,ticketId:t.id,customerId:c.id,candidateCustomerIds:[c.id],identityState:'Ticket contact — call does not prove identity',status:'Agent ringing',version:1,createdAt:time,updatedAt:time,history:[],events:[],disposition:'',note:'',followupRequired:false,followupCompletedAt:null,simulated:true};
 v.calls.push(call);task(db,call,u,'disposition','Review call result and record disposition',time);history(db,call,u,'Agent-first call queued',time);return call;
}
const eventFingerprint=event=>JSON.stringify([event.outcome,str(event.note),event.phone||'',event.marketId||'']);
function duplicateEvent(v,eventId,callUuid,fp){const prior=v.events.find(e=>e.eventId===eventId);if(prior&&(prior.callUuid!==callUuid||prior.fingerprint!==fp))throw Error('This event identifier conflicts with a previously recorded call event.');return prior;}
function saveEvent(v,c,eventId,fp,outcome,u,at,note){const e={eventId,callUuid:c.callUuid,fingerprint:fp,outcome,at,actorId:u.id,note};v.events.push(e);c.events.push({...e});}
import {disputeSignal} from './triage-signals.js?v=v74-20261229-md1';
function checkedSafety(c,note){
 if(!reviewFlags(note).safety&&!disputeSignal(note))return false;
 if(!c.ticketId)throw Error('Safety review required. Verify the caller and link a ticket before saving this report.');
 return true;
}
function recordSafety(db,c,u,note,time){
 // A safety update remains actionable even after a completed call. An identical
 // provider replay or disposition must not schedule a second review for it.
 if(c.safetyReviewTaskId&&c.events.some(e=>e.note===note))return;
 const t=getTicket(db,c.ticketId);
 t.priority='High';
 addContact(db,t,u,c.id+' · '+note,time,time);
 c.safetyReviewTaskId=t.pendingContacts.at(-1).escalation.taskId;
}
export function simulateCallEvent(db,id,user,values={},at=new Date().toISOString()){
 const v=initCloudTalk(db),c=callById(db,id),u=writable(db,user,c),time=when(at),eventId=str(values.eventId),outcome=values.outcome,note=str(values.note),fp=eventFingerprint(values);
 if(!eventId)throw Error('A call event identifier is required.');if(duplicateEvent(v,eventId,c.callUuid,fp))return c;fresh(c,values.baseVersion);
 if(!CALL_OUTCOMES.includes(outcome))throw Error('Select a supported simulated call outcome.');
 if(new Date(time)<new Date(c.updatedAt))throw Error('An older event cannot overwrite the latest call state.');
 if(DONE.includes(c.status))throw Error('The final call result is already recorded. Start a separate call if needed.');
 let next;
 if(outcome==='Agent answered'&&c.status==='Agent ringing')next='Customer ringing';
 else if(outcome==='Customer answered'&&['Customer ringing','Incoming ringing'].includes(c.status))next='In progress';
 else if(outcome==='Completed'&&c.status==='In progress')next='Completed';
 else if(outcome==='Cancelled'&&['Agent ringing','Customer ringing','Incoming ringing'].includes(c.status)){if(!note||note.length>2000)throw Error('Record a cancellation reason within 2,000 characters.');next='Cancelled';}
 else if(['No answer','Busy','Failed'].includes(outcome)&&['Agent ringing','Customer ringing','Incoming ringing'].includes(c.status))next=outcome;
 else if(outcome==='Outcome unknown'&&ACTIVE.includes(c.status))next='Outcome unknown';
 else if(c.status==='Outcome unknown'&&['Completed','No answer','Busy','Failed'].includes(outcome)&&note)next=outcome;
 else throw Error(c.status==='Outcome unknown'?'Record a reconciliation note before confirming the unknown result.':'Follow the agent-first call stages before recording this outcome.');
 if(next==='In progress'&&v.calls.some(other=>other.id!==c.id&&other.agentUserId===u.id&&['Agent ringing','Customer ringing','In progress','Outcome unknown'].includes(other.status)))throw Error('Finish or reconcile the current agent call before answering this incoming call. It can remain ringing or be recorded as missed/no answer.');
 const safety=checkedSafety(c,note);
 const beforeStatus=c.status;c.status=next;if(DONE.includes(next)){c.endedAt=time;if(next==='Cancelled'){c.cancelledAt=time;c.cancellationReason=note;}if(next!=='Completed'&&!(next==='Cancelled'&&beforeStatus==='Agent ringing')){c.followupRequired=true;task(db,c,u,'callback','Review unsuccessful call and customer follow-up',time);}}
 if(safety)recordSafety(db,c,u,note,time);
 saveEvent(v,c,eventId,fp,outcome,u,time,note);history(db,c,u,'Simulated '+next,time,{note});return c;
}
export function receiveIncomingCall(db,user,values={},at=new Date().toISOString()){
 const v=initCloudTalk(db),u=mapped(db,user,values.marketId),time=when(at),phone=normaliseCallPhone(values.phone),callUuid=str(values.callUuid),eventId=str(values.eventId),outcome=values.outcome||'Incoming ringing';
 if(!callUuid||!eventId)throw Error('A call UUID and event identifier are required.');if(!['Incoming ringing','Missed'].includes(outcome))throw Error('Use an incoming ringing or missed-call sample.');
 const fp=eventFingerprint({...values,phone,outcome}),prior=v.calls.find(c=>c.callUuid===callUuid);if(duplicateEvent(v,eventId,callUuid,fp))return prior;
 if(prior){if(prior.direction!=='Incoming'||prior.phone!==phone||prior.marketId!==values.marketId||prior.agentUserId!==u.id)throw Error('This call UUID already belongs to another caller or route.');if(prior.status===outcome){saveEvent(v,prior,eventId,fp,outcome,u,time,'Repeated provider event; no new ticket/task');return prior;}if(prior.status!=='Incoming ringing'||outcome!=='Missed')throw Error('An incoming event cannot overwrite the recorded call result.');if(new Date(time)<new Date(prior.updatedAt))throw Error('An older event cannot overwrite the latest call state.');prior.status='Missed';prior.followupRequired=true;prior.endedAt=time;task(db,prior,u,'callback','Return missed customer call',time);saveEvent(v,prior,eventId,fp,outcome,u,time,'');history(db,prior,u,'Missed incoming call',time);return prior;}
 const matches=callPhoneMatches(db,u,phone),call={id:'CALL-DEMO-'+(++v.next),callUuid,direction:'Incoming',marketId:values.marketId,phone,agentUserId:u.id,providerAgentId:v.config.providerAgentId,ticketId:null,customerId:null,candidateCustomerIds:matches.map(m=>m.customerId),identityState:matches.length===1?'One phone match — verify caller':matches.length?'Multiple phone matches — verify caller':'Unknown caller — verify contact',status:outcome,version:1,createdAt:time,updatedAt:time,history:[],events:[],disposition:'',note:'',followupRequired:outcome==='Missed',followupCompletedAt:null,simulated:true};
 v.calls.push(call);saveEvent(v,call,eventId,fp,outcome,u,time,'');task(db,call,u,'disposition','Review caller and record call disposition',time);if(call.followupRequired){call.endedAt=time;task(db,call,u,'callback','Return missed customer call',time);}history(db,call,u,'Incoming sample received',time);return call;
}
export function pendingCallTicket(db,id){
 return id&&db.tickets.find(t=>t.pendingCallId===id);
}
export function validateCallIntake(db,id,user,customer){
 const call=callById(db,id),agent=writable(db,user,call);
 if(call.ticketId||pendingCallTicket(db,id))throw Error('This call already has a ticket. Return to Calls and review the existing ticket.');
 if(customer.country!==market(call.marketId).country)throw Error('The call and customer markets differ. Review the customer before saving a call ticket.');
 const matches=callPhoneMatches(db,agent,call.phone);
 if(matches.length===1&&matches[0].customerId!==customer.id)throw Error('This phone belongs to a different customer. Check the caller before recording this issue.');
}
export function linkCallToTicket(db,id,user,values={},at=new Date().toISOString()){
 const c=callById(db,id),u=writable(db,user,c),t=getTicket(db,values.ticketId),time=when(at);fresh(c,values.baseVersion);if(c.ticketId)throw Error('This call is already linked. Preserve its history and use a separate call for another ticket.');if(!t)throw Error('Choose an existing ticket.');owned(db,u,t);
 if(db.tickets.some(x=>x.pendingCallId===id&&x.id!==t.id))throw Error('Review the pending ticket first. Record a different conversation there before linking this call elsewhere.');
 if(t.pendingCallId&&t.pendingCallId!==id)throw Error('The selected ticket is awaiting another caller verification. Review that call first.');
 if(t.version!==values.ticketVersion)throw Error('The selected ticket changed. Review it before linking.');if(t.country!==market(c.marketId).country)throw Error('The call route and ticket market must match.');if(!values.identityConfirmed)throw Error('Confirm the caller identity and selected ticket.');
 const currentCandidates=callPhoneMatches(db,u,c.phone).map(x=>x.customerId),changedMatch=JSON.stringify([...currentCandidates].sort())!==JSON.stringify([...(c.candidateCustomerIds||[])].sort());
 if(currentCandidates.length===1&&currentCandidates[0]!==t.customerId)throw Error('The selected ticket belongs to another contact. Review the current caller match.');
 const customer=db.customers.find(x=>x.id===t.customerId);if(!customer)throw Error('The selected customer is unavailable.');let matchesPhone=false;try{matchesPhone=normaliseCallPhone(customer.phone)===c.phone;}catch{}
 if((currentCandidates.length!==1||!matchesPhone||changedMatch)&&!str(values.identityEvidence))throw Error('Record identity evidence for an unknown, ambiguous or changed phone match.');
 currentTime(c,time);c.ticketId=t.id;c.customerId=t.customerId;c.linkCandidateCustomerIds=currentCandidates;c.identityCheckedAt=time;c.identityEvidence=str(values.identityEvidence);c.identityState='Explicitly linked by agent';if(t.pendingCallId===id){for(const q of t.questions||[]){if(q.sourceCallId||q.sourceMessageId||q.createdAt!==t.questions[0].createdAt)continue;q.sourceCallId=id;q.history.push({at:time,actorId:u.id,action:'Verified call linked',reason:id});}delete t.pendingCallId;}for(const task of db.tasks.filter(t=>t.sourceType==='call'&&t.sourceId===c.id)){task.ticketId=t.id;task.history.push({at:time,actorId:u.id,actor:u.name,action:'Call explicitly linked to ticket',ticketId:t.id});}history(db,c,u,'Ticket linked',time);book(db,u,time).sync();return c;
}
export function recordCallDisposition(db,id,user,values={},at=new Date().toISOString()){
 const c=callById(db,id),u=writable(db,user,c),time=when(at);fresh(c,values.baseVersion);if(!DONE.includes(c.status))throw Error('Confirm the call outcome before recording its disposition.');if(c.disposition)throw Error('This call disposition is already recorded. Its history is retained.');
 if(!CALL_DISPOSITIONS.includes(values.disposition))throw Error('Choose a call disposition.');if(values.disposition==='Question answered'&&(c.status!=='Completed'||!c.ticketId))throw Error('Question answered requires a completed call linked to the verified ticket.');if(values.disposition==='Continue in ticket'&&!c.ticketId)throw Error('Link the verified ticket before continuing there.');
 if(contactStop(db,c)&&['Callback required','Continue in ticket'].includes(values.disposition))throw Error('A verified no-contact request is in effect. Record the actual result without promising a callback.');
 if(values.disposition==='No answer'&&!['No answer','Missed','Busy','Failed'].includes(c.status))throw Error('Use No answer for an unanswered call.');
 if(values.disposition==='Wrong number'){
  if(!WRONG_NUMBER_REASONS.includes(values.wrongNumberReason))throw Error('Choose a verified reason before cancelling this callback.');
  if(values.confirmWrongNumber!==true)throw Error('Confirm that this callback should stop. No answer alone is not a wrong number.');
 }
 if(values.disposition==='No further contact requested'&&str(values.note).length<3)throw Error('Record evidence of the customer’s no-contact request, such as a call or message reference. A missed call alone is insufficient.');
 if(str(values.note).length>2000)throw Error('Keep the optional call note within 2,000 characters.');
 if(values.disposition==='Cancelled before connection'&&c.status!=='Cancelled')throw Error('Use this disposition only for a call cancelled before connection.');
 const safety=reviewFlags(values.note).safety||disputeSignal(values.note);
 if(safety&&!c.ticketId)throw Error('Safety review required. Verify the caller and link a ticket before saving. Your note will be restored when you reopen the disposition.');
 currentTime(c,time);preflightFinish(db,c,u,time,['Wrong number','No further contact requested'].includes(values.disposition));
 if(values.disposition==='Wrong number'){
  const callback=db.tasks.find(t=>t.sourceType==='call'&&t.sourceId===c.id&&t.step==='callback'&&t.status==='open');
  c.wrongNumber={at:time,actorId:u.id,actor:u.name,wrongNumberReason:values.wrongNumberReason,previousTaskId:callback?.id||'',originalDueAt:callback?.originalDueAt||'',dueAt:callback?.dueAt||'',suppressed:true};
 }
 c.disposition=values.disposition;c.note=str(values.note);const tasks=book(db,u,time);for(const item of db.tasks.filter(t=>t.sourceType==='call'&&t.sourceId===c.id&&t.step==='disposition'))tasks.finish(item,'Call disposition recorded');
 c.followupRequired=c.followupRequired||['Callback required','No answer','Continue in ticket'].includes(c.disposition);
 if(['Wrong number','No further contact requested'].includes(c.disposition)){c.followupCompletedAt=time;c.followupOutcome=c.disposition;for(const cb of db.tasks.filter(t=>t.sourceType==='call'&&t.sourceId===c.id&&t.status==='open'&&t.step==='callback')){
   tasks.finish(cb,c.disposition+(c.wrongNumber?' · '+c.wrongNumber.wrongNumberReason:''),'cancelled');
  }}
 else if(c.followupRequired){task(db,c,u,'callback','Complete agreed call follow-up',time);}
 // A completed call is not a safety decision. Preserve the agent's account and
 // open the same urgent, scoped review as a new customer update on the ticket.
 if(safety)recordSafety(db,c,u,c.note,time);
 history(db,c,u,'Disposition recorded',time,{disposition:c.disposition,note:c.note,...(c.wrongNumber||{})});return c;
}
// Correct only the selected suppression. A separate no-contact instruction
// and another confirmed invalid number stay effective for future dial attempts.
export function correctWrongNumber(db,id,user,values={},at=new Date().toISOString()){
 const c=callById(db,id),u=mapped(db,user,c.marketId),time=when(at);
 const linked=getTicket(db,c.ticketId);
 if(linked){requireAction(db,u,'work',linked);if(linked.workerId!==u.id)throw Error('Start working on the linked ticket before correcting this call.');}
 if(c.wrongNumberCorrection)return c;
 fresh(c,values.baseVersion);currentTime(c,time);
 if(c.disposition!=='Wrong number'||!c.wrongNumber)throw Error('Choose an existing wrong-number disposition.');
 const reason=str(values.correctionReason);
 if(!reason||reason.length>250)throw Error('Enter a short correction reason (up to 250 characters).');
 const same=initCloudTalk(db).calls.filter(x=>x.id!==c.id&&x.phone===c.phone);
 const blocked=same.find(x=>x.disposition==='No further contact requested')||same.find(x=>x.disposition==='Wrong number');
 const tasks=book(db,u,time),prior=tasks.get(c.wrongNumber.previousTaskId);
 if(c.wrongNumber.previousTaskId&&(!prior||prior.sourceId!==id||prior.step!=='callback'||prior.sourceType!=='call'))throw Error('Check the original callback history before making a correction.');
 const active=db.tasks.find(t=>t.status==='open'&&t.sourceType==='call'&&t.step==='callback'&&
   (t.sourceId===id||same.some(x=>x.id===t.sourceId&&x.ticketId===c.ticketId&&x.customerId===c.customerId)));
 const restored=!blocked&&!active&&!!prior;
 const correction={correctionReason:reason,actorId:u.id,actor:u.name,at:time,previousTaskId:prior?.id||'',originalDueAt:prior?.originalDueAt||'',callbackRestored:restored,suppressed:!!blocked};
 if(c.agentUserId!==u.id){
  c.originalAgentUserId??=c.agentUserId;correction.previousAgentUserId=c.agentUserId;c.agentUserId=u.id;
 }
 if(restored){
  tasks.event(prior,'Callback restored',{...correction,cancelledAt:prior.cancelledAt,ownerId:u.id,reason});
  Object.assign(prior,{status:'open',ownerId:u.id,outcome:'',completedAt:null,cancelledAt:null,completionRecordedAt:null,remindAt:time});
  tasks.check();tasks.sync();
 }
 c.wrongNumberCorrection=correction;
 c.followupRequired=!!(restored||(!blocked&&active?.sourceId===id));
 c.disposition=c.followupRequired?'Callback required':'Wrong number corrected';
 c.followupCompletedAt=c.followupRequired?null:time;
 c.followupOutcome=blocked?'No callback · '+blocked.disposition+' on '+blocked.id:
   c.followupRequired?'':active?'Callback already open · '+active.id:'No callback previously due';
 history(db,c,u,'Wrong number corrected',time,{...correction,note:reason+' · '+(c.followupOutcome||'Callback active · '+(prior?.id||active?.id))});
 return c;
}
export function canContinueCallIn(db,c,t){
 // Only a customer-facing task may accept a callback. A case review or
 // waiting for a reply does not establish a commitment to contact the caller.
 const contact=t?.questionId||/^(?:Contact|Call|Email|Reply|Send|Share|Confirm (?:delivery|refund)|Call follow-up)\b/i.test(t?.title||'');
 return !!contact&&!!c.ticketId&&t?.ticketId===c.ticketId&&t.sourceType==='ticket'&&t.step==='followup'&&t.status==='open'&&
  eligibleUser(db,db.users.find(u=>u.id===t.ownerId),'work',getTicket(db,c.ticketId));
}
export function completeCallFollowup(db,id,user,values={},at=new Date().toISOString()){
 const c=callById(db,id),u=writable(db,user,c),time=when(at);fresh(c,values.baseVersion);if(!c.disposition||!c.followupRequired||c.followupCompletedAt)throw Error('Record the call disposition and select an outstanding follow-up.');
 if(values.callbackCallId&&values.continuedTaskId)throw Error('Select either a completed callback or a continued ticket task, not both.');
 const callback=initCloudTalk(db).calls.find(x=>x.id===values.callbackCallId),nextTask=db.tasks.find(t=>t.id===values.continuedTaskId);
 if(callback){if(callback.id===c.id||callback.direction!=='Outbound'||callback.phone!==c.phone||callback.status!=='Completed'||!callback.disposition||callback.ticketId!==c.ticketId||new Date(callback.createdAt)<new Date(c.createdAt))throw Error('Choose a later completed and wrapped-up callback for this caller and ticket.');}
 else if(nextTask){if(values.continuedTaskState&&values.continuedTaskState!==continuedTaskSnapshot(nextTask))throw Error('The receiving task changed. Review its owner, action and deadline before continuing.');if(!canContinueCallIn(db,c,nextTask))throw Error('Choose an open ticket follow-up with an eligible owner.');if(!values.continuedTaskAccepted||!str(values.continuationNote)||str(values.continuationNote).length>500)throw Error('Confirm that the selected task covers this call and record a short continuation note within 500 characters.');}
 else throw Error('Select the completed callback or an open ticket follow-up that continues this work.');
 const safety=nextTask&&checkedSafety(c,values.continuationNote);
 currentTime(c,time);preflightFinish(db,c,u,time,true);
 if(nextTask){book(db,u,time).check();const sourceTasks=db.tasks.filter(t=>t.sourceType==='call'&&t.sourceId===c.id&&t.status==='open'),due=sourceTasks.map(t=>t.dueAt).filter(Boolean).sort((a,b)=>new Date(a)-new Date(b))[0],before={title:nextTask.title,dueAt:nextTask.dueAt,ownerId:nextTask.ownerId},note=str(values.continuationNote);nextTask.callObligations??=[];for(const item of sourceTasks)nextTask.callObligations.push({callId:c.id,sourceTaskId:item.id,sourceTitle:item.title,sourceDueAt:item.dueAt,sourceOriginalDueAt:item.originalDueAt,sourceOwnerId:item.ownerId,sourceFirstMissedAt:item.firstMissedAt,sourceOwnerAtFirstMiss:item.ownerAtFirstMiss,acceptedAt:time,acceptedBy:u.id,acceptanceNote:note});if(due&&new Date(due)<new Date(nextTask.dueAt)){nextTask.dueAt=due;nextTask.remindAt=future(-1,due);const q=nextTask.questionId&&getTicket(db,c.ticketId).questions?.find(q=>q.taskId===nextTask.id);if(q){q.dueAt=due;q.history.push({at:time,actorId:u.id,action:'Earlier call commitment',reason:note,dueAt:due});}}nextTask.title='Call follow-up '+c.id+' · '+nextTask.title;nextTask.history.push({at:time,actorId:u.id,actor:u.name,action:'Call follow-up accepted',callId:c.id,before,after:{title:nextTask.title,dueAt:nextTask.dueAt,ownerId:nextTask.ownerId},reason:note});book(db,u,time).check();c.continuedTaskId=nextTask.id;}
 if(safety)recordSafety(db,c,u,str(values.continuationNote),time);
 c.followupCompletedAt=time;c.followupOutcome=callback?'Completed callback '+callback.id:'Continued in '+nextTask.id;book(db,u,time).finishSource('call',c.id,c.followupOutcome);history(db,c,u,'Follow-up accounted for',time,{callbackCallId:callback?.id||'',continuedTaskId:nextTask?.id||''});return c;
}
export function cloudTalkResolutionIssue(db,ticketId){const pending=db.tickets?.find(t=>t.id===ticketId)?.pendingCallId;if(pending)return 'Review and link the incoming call or record why this ticket is unrelated before resolution.';const calls=(db.v7?.cloudtalk?.calls||[]).filter(c=>c.ticketId===ticketId);for(const c of calls){if(ACTIVE.includes(c.status))return `Call ${c.id} is active or its outcome is unknown. Reconcile it before resolution.`;if(!c.disposition)return `Record the disposition for call ${c.id} before resolution.`;if(c.followupRequired&&!c.followupCompletedAt)return `Complete or hand over the follow-up for call ${c.id} before resolution.`;}return '';}
export function listCalls(db,user){read(db,user);return initCloudTalk(db).calls;}
export function callExportRows(db,user){const u=read(db,user);if(!eligibleUser(db,u,'export'))throw Error('Export permission is required.');return initCloudTalk(db).calls.map(c=>({...structuredClone(c),market:market(c.marketId)?.name,agent:db.users.find(u=>u.id===c.agentUserId)?.name,callMode:'Demonstration only — no actual calls',tasks:structuredClone(db.tasks.filter(t=>t.sourceType==='call'&&t.sourceId===c.id))}));}
