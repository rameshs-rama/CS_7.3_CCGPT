import {historicalProof} from './intake-history.js?v=v74-20261229-md1';
import {outsideProof,addContact} from './email-outcomes.js?v=v74-20261229-md1';
import {reviewFlags} from './ai-assist-v7.js?v=v74-20261229-md1';

// Manual email has no provider receipt. One reference can cover a group of
// immediate answers. Never invent a sent email or change its attribution.
export const emailIntake=t=>t.channelId==='QUE-1'||/^e-?mail$/i.test(t.channel||'');
export function proofPanel({field,sel,local,now},draft={}){
 return '<div id="manual-proof" class="wide callout" hidden><strong>How was the customer answered?</strong>'+
 '<p class="field-hint">One reference covers these immediate answers. If you have not replied yet, choose Follow-up.</p><div class="form-grid">'+
 sel('Replied by','answerChannel',['Email','Phone','Chat','In person'],draft.answerChannel||'Email')+
 field('Reply time (IST)','answerTime',draft.answerTime||local(now()),'datetime-local')+
 field('Sent message, call or chat reference','answerRef',draft.answerRef||'','text','maxlength="250" placeholder="Paste the reply reference"')+
 '</div></div>';
}
export function showProof(host,t,rows){
 const shown=emailIntake(t)&&rows.some(x=>x.status==='Answered');
 host.hidden=!shown;
 host.querySelectorAll('input,select').forEach(el=>el.disabled=!shown);
}
export function manualProof(t,form,at){
 const values=Object.fromEntries(new FormData(form));
 if(!values.answerRef?.trim())throw Error('Enter the reply reference for the answered questions or select Follow-up.');
 const proof=outsideProof({reference:values.answerRef,contactAt:values.answerTime,channel:values.answerChannel,confirmed:true},t.received,at);
 return historicalProof(t,values,proof,'Immediate reply recorded');
}
export function attachProof(t,prepared,form,u,at){
 const answered=prepared.filter(q=>q.immediate);
 if(!emailIntake(t)||!answered.length)return;
 const proof=manualProof(t,form,at);
 for(const q of answered){
  q.answeredAt=proof.at;
  q.history.push({action:'Outside answer recorded',actorId:u.id,at,reason:[proof.channel,proof.at,proof.reference,proof.historicalReason].filter(Boolean).join(' · ')});
   if(proof.historicalReason)q.history.at(-1).historicalReason=proof.historicalReason;
 }
}
import {disputeSignal} from './triage-signals.js?v=v74-20261229-md1';
export function holdSafety(db,t,u,text,at,occurredAt=t.received||at){
 if(!reviewFlags(text).safety&&!disputeSignal(text))return;
 t.priority='High';
 addContact(db,t,u,text,occurredAt,at);
}
