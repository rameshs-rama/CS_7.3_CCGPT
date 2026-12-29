import {serviceIdentity,returnQuantityIssue,serviceIdentityIssue,cancellationExecuted} from './service-identity.js?v=v74-20261229-md1';
import {emailResolutionIssue} from './email-resolution.js?v=v74-20261229-md1';
import {cloudTalkResolutionIssue} from './cloudtalk-v7.js?v=v74-20261229-md1';
// Rules shared by the review UI and lifecycle tests. Records stay in this demo tab.
import {currentRequests,scopeConfirmed,managerMayDecide} from './operations.js?v=v74-20261229-md1';
import {returnOutstanding,inspectionSatisfied,returnWaiverIssue} from './rma-waivers.js?v=v74-20261229-md1';
import {refundResolutionIssue,refundRequirementIssue} from './finance.js?v=v74-20261229-md1';
import {cancellationResolutionIssue} from './cancellations.js?v=v74-20261229-md1';
import {requireAction} from './workflow-access.js?v=v74-20261229-md1';
import {disputeResolutionIssue} from './disputes.js?v=v74-20261229-md1';
import {samePerson,reservationIssue,replacementEvent} from './replacement-controls.js';
export {managerMayDecide,returnOutstanding};

export const REPLACEMENT_PATHS=['Return first, then replace','Replace now, return later','Replace without a return'];
export const replacementPath=r=>r.condition==='Approved advance replacement'?REPLACEMENT_PATHS[1]:r.condition==='Warehouse receipt required'?REPLACEMENT_PATHS[0]:r.condition;
export const noReturn=r=>r.kind==='Replacement'&&replacementPath(r)===REPLACEMENT_PATHS[2];
export const scopeKey=r=>JSON.stringify({id:r.id,revision:r.revision,kind:r.kind,path:replacementPath(r),inbound:r.itemLines,outbound:r.replacementLines,orderSnapshot:r.orderSnapshot,exception:r.exceptionReason||'',requesterId:r.requesterId,allocation:r.allocation,repeat:r.repeat});
export const waiverApproved=r=>noReturn(r)&&r.status==='Approved'&&r.final&&!r.supersededBy&&r.waiver?.requestId===r.id&&r.waiver?.revision===r.revision&&r.waiver?.scope===scopeKey(r)&&!!r.waiver?.actorId&&r.requesterId!==r.waiver.actorId&&!!r.waiver?.at&&!!r.waiver?.reason;

export function validateReplacementScope(db,r,previous){
 if(r.kind!=='Replacement')return;
 if(!REPLACEMENT_PATHS.includes(replacementPath(r)))throw Error('Choose a replacement arrangement.');
 if(!r.replacementLines?.length)throw Error('Select the replacement products and quantities to send.');
 if(noReturn(r)){
  if(!r.exceptionReason?.trim())throw Error('Explain why the customer does not need to return the faulty item.');
  if(r.itemLines.length)throw Error('A no-return request must not include items expected back.');
  // Existing physical return obligations are not silently removed by a new request.
  let prior=previous;
  while(prior){if(db.returns.some(x=>x.requestId===prior.id))throw Error('An RMA already exists for this request. Open that return and choose Request remaining return waiver to preserve its receipt and approval history.');prior=db.requests.find(x=>x.id===prior.previousId);}
 }else if(!r.itemLines?.length)throw Error('Select the products and quantities expected back.');
}

export function submissionIssue(db,r){
 const identity=serviceIdentityIssue(db,r);if(identity)return identity;
 if(r.submittedScope&&r.submittedScope!==scopeKey(r))return 'The submitted items or quantities changed. Verify the items and submit a new revision.';
 return '';
}
export const serviceDecisionSnapshot=r=>JSON.stringify({scope:scopeKey(r),revision:r.revision,status:r.status,final:!!r.final,supersededBy:r.supersededBy||'',decisionVersion:r.decisionVersion||0});
export function assertServiceDecision(db,r,u,{expectedSnapshot}={}){
 const t=db.tickets.find(t=>t.id===r?.ticketId);
 if(!t||!db.requests.includes(r))throw Error('Open the current undecided request.');
 u=requireAction(db,u,'read',t);
 if(!managerMayDecide(u,t))throw Error('An eligible Country Manager, Head of CS or Super Admin must approve this request.');
 if(noReturn(r)&&(!db.users.some(a=>a.id===r.requesterId)||samePerson(db,r.requesterId,u.id))){
  replacementEvent(r,u,'Self-review refused',undefined,'Different staff member required');
  throw Error('No-return exceptions require a different eligible manager. This request stays pending for independent review.');
 }
 if(!expectedSnapshot||expectedSnapshot!==serviceDecisionSnapshot(r))throw Error('This request changed since the decision form opened. Review the current revision and decision state.');
 const issue=submissionIssue(db,r);if(issue)throw Error(issue);
 if(r.status!=='Pending decision'||r.final||r.supersededBy)throw Error('Open the current pending decision request.');
 return u;
}
export function approveScope(db,r,u,{waiverConfirmed=false,repeatConfirmed=false,reason,at,expectedSnapshot}){
 u=assertServiceDecision(db,r,u,{expectedSnapshot});
 if(!reason?.trim())throw Error('Record a decision note.');
 const quantityIssue=returnQuantityIssue(db,r);if(quantityIssue)throw Error(quantityIssue);
 validateReplacementScope(db,r,db.requests.find(x=>x.id===r.previousId));
 if(noReturn(r)&&!waiverConfirmed)throw Error('Explicitly approve the no-return exception for this request and revision.');
 const reserve=reservationIssue(db,r);
 if(reserve){replacementEvent(r,u,'Reservation refused',at,reserve);throw Error(reserve);}
 if(r.repeat&&!repeatConfirmed)throw Error('Acknowledge the earlier replacement, quantity and evidence before approving.');
 if(r.repeat)r.repeatApproval={actorId:u.id,at,priorShipment:r.repeat.priorShipment,reason:r.repeat.reason};
 r.orderSnapshot??=serviceIdentity(db,db.tickets.find(t=>t.id===r.ticketId));
 r.approvedScope=scopeKey(r);
 if(r.kind==='Replacement')replacementEvent(r,u,'Approved replacement',at,reason);
 if(noReturn(r))r.waiver={requestId:r.id,revision:r.revision,scope:r.approvedScope,actorId:u.id,actor:u.name,roles:[...u.roles],at,reason:r.exceptionReason,decisionNote:reason};
}

export function dispatchIssue(db,r){
 if(!r||r.kind!=='Replacement'||r.status!=='Approved'||!r.final||r.supersededBy)return 'A current approved replacement request is required.';
 const t=db.tickets.find(t=>t.id===r.ticketId);if(!t||['Resolved','Closed'].includes(t.status))return 'Reopen this ticket before recording dispatch.';
 if(r.approvedScope!==scopeKey(r))return 'The scope changed after approval. Submit a new revision for approval.';
 const issue=submissionIssue(db,r);if(issue)return issue;
 if(r.shipment)return 'This approved replacement has already been dispatched.';
 const reserve=reservationIssue(db,r);if(reserve)return reserve;
 if(r.repeat&&(!r.repeatApproval?.actorId||r.repeatApproval.priorShipment!==r.repeat.priorShipment||r.repeatApproval.reason!==r.repeat.reason))return 'Recheck the earlier shipment and seek fresh approval.';
 if(noReturn(r)&&samePerson(db,r.requesterId,r.waiver?.actorId))return 'A different manager must approve this exception.';
 if(noReturn(r))return waiverApproved(r)?'':'An explicit manager-approved no-return exception is required.';
 const ret=db.returns.find(x=>x.requestId===r.id);
 if(!ret)return 'Register the RMA first so the return has an owner and a follow-up.';
 if(ret.dispatch)return 'This approved replacement has already been dispatched.';
 if(ret.hold)return 'This return scope is on hold.';
 if(replacementPath(r)===REPLACEMENT_PATHS[0]&&(returnOutstanding(ret)||!inspectionSatisfied(ret)))return 'Receive or obtain a manager waiver for every outstanding item, and record an acceptable inspection of actual receipts before dispatch.';
 return '';
}

export function recordShipment(db,r,u,{reference,proof,destination,at,dispatchKey}){
 u=requireAction(db,u,'logistics',db.tickets.find(t=>t.id===r.ticketId));
 const replay=String(dispatchKey||'').trim();
 if(replay&&r.shipment?.dispatchKey===replay&&r.shipment.reference===reference?.trim()&&r.shipment.proof===proof?.trim()&&destination&&r.shipment.actorId===u.id&&r.shipment.scope===scopeKey(r))return r.shipment;
 if(replay&&db.requests.some(q=>q.shipment?.dispatchKey===replay))throw Error('Dispatch key already used. Check the recorded shipment.');
 const issue=dispatchIssue(db,r);if(issue){replacementEvent(r,u,'Dispatch refused',at,issue);throw Error(issue);}
 const ref=reference?.trim();if(!ref||!proof?.trim()||!destination)throw Error('Record the shipment reference, dispatch evidence and destination check.');
 const key=ref.toLowerCase();
 if(db.requests.some(x=>x.shipment?.reference.toLowerCase()===key)||db.returns.some(x=>x.dispatch?.trim().toLowerCase()===key))throw Error('This shipment reference is already recorded.');
 r.shipment={dispatchKey:replay||r.id+'/'+r.revision,priorShipment:r.repeat?.priorShipment,allocation:r.allocation,requestId:r.id,revision:r.revision,scope:scopeKey(r),reference:ref,proof:proof.trim(),lines:r.replacementLines.map(i=>({...i})),actorId:u.id,actor:u.name,at};
 const ret=db.returns.find(x=>x.requestId===r.id);
 replacementEvent(r,u,'Dispatched',at,ref);
 if(ret)Object.assign(ret,{dispatch:ref,dispatchLines:r.shipment.lines.map(i=>({...i})),dispatchEvidence:proof,dispatchedAt:at});
 return r.shipment;
}

export function remedyIssue(db,r,treatment=r?.refundTreatment){
 if(!r||r.supersededBy||r.status!=='Approved'||!r.final)return 'Select the current approved request and revision.';
 if(r.kind==='Return'&&r.refundTreatment==='Refund required'&&treatment!=='Refund required')return 'A recorded refund promise cannot be removed. Complete the linked refund through Finance.';
 const ret=db.returns.find(x=>x.requestId===r.id);
 if(r.kind==='Replacement'){
  if(r.approvedScope!==scopeKey(r))return 'The replacement scope changed after approval.';
  if(noReturn(r)&&!waiverApproved(r))return 'The no-return exception must be approved for this exact scope.';
  if(!noReturn(r)&&(!ret||ret.hold))return 'Register the required RMA and clear any scope hold first.';
  const s=r.shipment;
  if(!s||s.requestId!==r.id||s.revision!==r.revision||s.scope!==scopeKey(r))return 'Record the approved replacement dispatch before confirming delivery.';
 }else if(!ret||returnOutstanding(ret)||!inspectionSatisfied(ret))return 'Settle the return balance by receipt or manager waiver, and inspect actual receipts before confirming this remedy.';
 return '';
}

export function resolutionIssue(db,id,openTasks=[]){
 const captured=db.tickets?.find(t=>t.id===id);
 if(captured?.marketIntake?.some(x=>!x.acknowledgedAt))return 'The archive lead or backup must acknowledge incoming referrals first.';
 if(captured?.unreviewedContact)return 'Review the latest incoming customer update before closing.';
 if(captured?.handover)return 'Review the pending takeover before closing.';
 if(captured?.email?.unread)return 'Open Email conversation, capture any new questions and mark the conversation reviewed before closure.';
 if(captured?.questions?.some(q=>q.status!=='Answered'))return 'Answer every outstanding question before resolving or closing this ticket.';
 const pendingMail=emailResolutionIssue(db,id);if(pendingMail)return pendingMail;
 const callIssue=cloudTalkResolutionIssue(db,id);if(callIssue)return callIssue;
 const disputeIssue=disputeResolutionIssue(db,id);if(disputeIssue)return disputeIssue;
 const financeIssue=refundResolutionIssue(db,id);if(financeIssue)return financeIssue;
 if(db.returns.some(x=>x.ticketId===id&&returnOutstanding(x)))return 'The return has outstanding quantities or a scope hold. Record the actual outcome first.';
 const waiverIssue=returnWaiverIssue(db,id);if(waiverIssue)return waiverIssue;
 const requests=currentRequests(db,id);
 for(const r of requests.filter(r=>r.kind==='Return'&&r.status==='Approved'&&scopeConfirmed(r))){const issue=refundRequirementIssue(db,r);if(issue)return issue;}
 // An imported rejected amendment cannot erase a cancellation that already took effect.
 for(const r of db.requests.filter(r=>r.ticketId===id&&r.kind==='Cancellation'&&r.status==='Approved'&&(!r.supersededBy||cancellationExecuted(r)||r.refundTreatment==='Refund required'))){const issue=cancellationResolutionIssue(db,r);if(issue)return issue;}
 if(requests.some(r=>!r.final))return 'A service request is still awaiting a decision or information.';
 if(requests.some(r=>['Replacement','Return'].includes(r.kind)&&r.status==='Approved'&&(!scopeConfirmed(r)||remedyIssue(db,r))))return 'Verify the remedy for each current approved request and revision.';
 if(openTasks.some(x=>x.sourceType!=='review'||x.step!=='stop-invitation'))return 'Complete the outstanding follow-ups before resolving. Open Follow-ups to see the remaining actions.';
 return '';
}
