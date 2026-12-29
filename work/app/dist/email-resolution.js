import {checkAnswerTime} from './intake-history.js?v=v74-20261229-md1';
import {pendingTopics,unansweredMail,pendingEscalations,outsideProof} from './email-outcomes.js?v=v74-20261229-md1';
// A local attempt alone does not establish customer contact. Only the latest
// attempt for this ticket matters. Failed earlier attempts remain in history.
export function pendingEmailAttempt(db,ticketId){
 const last=(db.v7?.outbox||[]).filter(m=>m.ticketId===ticketId).at(-1);
 if(!last||last.status==='Accepted')return null;
 if(last.history?.some(h=>h.action==='Alternative contact confirmed'&&h.actorId&&h.channel&&h.evidence?.trim()))return null;
 return last;
}
export function emailResolutionIssue(db,ticketId){
 const last=pendingEmailAttempt(db,ticketId);
 if(!last&&pendingEscalations(db,ticketId).length)return 'Open Email conversation. A manager must record the escalation decision before closure.';
 if(!last&&unansweredMail(db,ticketId).length)return 'Open Email conversation. Each customer enquiry needs an accepted reply or recorded outside contact. Acknowledgements alone are insufficient.';
 if(!last&&pendingTopics(db,db.tickets.find(t=>t.id===ticketId)).length)return 'Open Email conversation. Record each new question, link an existing question or confirm a courtesy message before closing.';
 return last?'Reply '+last.id+' is '+last.status.toLowerCase()+'. Check the email outbox, retry a failed reply or record verified alternative contact in Email conversation.':'';
}
export function requireAnswerEvidence(db,ticketId,method='',question,external){
 const last=(db.v7?.outbox||[]).filter(m=>m.ticketId===ticketId).at(-1);
 const byEmail=method==='Answered by email';
 const inbound=(db.v7?.messages||[]).filter(m=>m.ticketId===ticketId&&m.direction==='inbound'&&m.state!=='Exception');
 const message=question?.sourceMessageId?inbound.find(m=>m.id===question.sourceMessageId):inbound.filter(m=>m.requiresOutcome).at(-1);
 if(byEmail&&last&&last.status!=='Accepted'&&message?.outcome?.channel!=='Email')throw Error('The latest email is not accepted. Check the outbox or record the actual alternative channel.');
 if(pendingEmailAttempt(db,ticketId))throw Error(emailResolutionIssue(db,ticketId));
 if(question?.sourceMessageId&&!message)throw Error('Review the original customer email before recording an answer.');
 if(message?.requiresOutcome&&!message.outcome)throw Error('No accepted reply for this message. In Email conversation send the answer or record an outside reply with channel, time and reference.');
 if((byEmail||external?.manualEmail)&&!inbound.length&&external){
  const channel=({'Answered by email':'Email','Answered by phone':'Phone','Answered in chat':'Chat','Answer shared with customer':'In person'})[method];
  const proof=outsideProof({...external,channel},db.tickets.find(t=>t.id===ticketId)?.received,external.recordedAt);
  return question?checkAnswerTime(proof,[question]):proof;
 }
 if(byEmail&&message?.outcome?.channel!=='Email')throw Error('No accepted email reply. Check the actual contact channel or record an outside email first.');
 const channels={'Answered by phone':'Phone','Answered in chat':'Chat'};
 if(channels[method]&&message?.outcome&&message.outcome.channel!==channels[method])throw Error('Select the actual contact channel recorded in Email conversation.');
 // A prior email outcome cannot silently settle an unrelated question
 // added later on a call or a different contact. Keep independent channels usable.
 if(question&&!question.sourceMessageId&&message?.outcome){
  if(byEmail)checkAnswerTime(message.outcome,[question]);
  else if(question.sourceCallId)return;
 }
 return message?.outcome;
}
