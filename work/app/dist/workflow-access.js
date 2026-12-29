// Shared owner and lifecycle guards for the synthetic review session.
import {managerMayDecide} from './operations.js?v=v74-20261229-md1';

export const hasGrant=(db,u,grant,roles=db.roles)=>!!u?.roles?.some(id=>roles.find(r=>r.id===id)?.grants.includes(grant));
export const userInScope=(u,t)=>!!u&&(u.roles.some(r=>['super','head'].includes(r))||['All markets','All warehouses'].includes(u.scope)||!!t?.country&&u.scope===t.country);
export const eligibleUser=(db,u,grant,t,roles=db.roles)=>u?.status==='Active'&&hasGrant(db,u,'read',roles)&&hasGrant(db,u,grant,roles)&&(!t||userInScope(u,t));

// Proposed-role validation above intentionally accepts a proposed user object.
// Mutating services must instead resolve the current stored account each time.
export function currentUser(db, supplied){
 const current=db.users.find(u=>u.id===supplied?.id);
 if(!current||current.status!=='Active')throw Error('An active staff account is required.');
 return current;
}
export function requireAction(db,supplied,grant,t,{allowTerminal=false}={}){
 const current=currentUser(db,supplied);
 if(!eligibleUser(db,current,grant,t))throw Error('Your current role and country scope do not permit this action. Ask an eligible team member to continue.');
 if(t&&!allowTerminal)assertActiveWork(t);
 return current;
}
export function initialiseTicketActors(db){
 const unique=name=>{const rows=db.users.filter(u=>u.name===name);return rows.length===1?rows[0].id:'';};
 const channels=db.masters?.['Query Channels']||[];
 for(const record of [...(db.requests||[]),...(db.returns||[]),...(db.disputes||[])]){
  if(!record.ownerId)record.ownerId=unique(record.owner);
 }
 for(const t of db.tickets){
  if(!t.channelId){
   const candidates=channels.filter(c=>c.name===t.channel);
   const prior=channels.filter(c=>c.aliases?.includes(t.channel));
   t.channelId=candidates.length===1?candidates[0].id:!candidates.length&&prior.length===1?prior[0].id:'';
  }
  if(t.ownerId===undefined)t.ownerId=unique(t.owner);
  if(t.workerId===undefined)t.workerId=t.worker?unique(t.worker):'';
 }
}

export function taskOwnerEligible(db,u,task,roles=db.roles){
 if(!u||u.status!=='Active'||!hasGrant(db,u,'read',roles))return false;
 const ticket=db.tickets.find(t=>t.id===task.ticketId);
 const parcel=!ticket&&db.unmatched?.find(p=>p.id===task.sourceId);
 const scope=ticket||(parcel?{country:parcel.warehouse}:null);
 if(scope&&!userInScope(u,scope))return false;
 if(task.sourceType==='review')return hasGrant(db,u,'reviewSend',roles);
 if(task.sourceType==='return'&&task.step==='date-check'){
  const r=db.returns.find(r=>r.id===task.sourceId);
  return !!r&&managerMayDecide(u,scope)&&userInScope(u,{country:r.warehouse})&&u.id!==r.dateChecks?.find(c=>c.status==='Pending')?.actorId;
 }
 if(task.sourceType==='call'){
  const call=db.v7?.cloudtalk?.calls.find(c=>c.id===task.sourceId),country=({us:'United States',uk:'United Kingdom',fr:'France'})[call?.marketId];
  return !!call&&db.v7.cloudtalk.config.agentUserId===u.id&&hasGrant(db,u,'work',roles)&&userInScope(u,{country});
 }
 if(task.sourceType==='request'&&task.step==='decision'){
  const r=db.requests.find(q=>q.id===task.sourceId);
  if(r?.kind==='Replacement'&&r.condition==='Replace without a return'){
   const submitted=db.users.find(x=>x.id===r.requesterId);
   if(!submitted||submitted.id===u.id||(submitted.personId||submitted.id)===(u.personId||u.id))return false;
  }
 }
 if(['request','waiver','refund'].includes(task.sourceType)&&task.step==='decision')return !!scope&&managerMayDecide(u,scope);
 if(task.step==='email-escalation')return !!scope&&managerMayDecide(u,scope)&&hasGrant(db,u,'work',roles);
 if(task.step==='email-initial-classification')return hasGrant(db,u,'work',roles)&&hasGrant(db,u,'emailSend',roles);
 if(task.step==='classification'||task.title==='Classify customer issue')return !!scope&&managerMayDecide(u,scope)&&hasGrant(db,u,'work',roles);
 if(task.sourceType==='waiver'&&task.step==='information')return hasGrant(db,u,'work',roles)||hasGrant(db,u,'logistics',roles);
 if(['customer-update','rejection','remedy','alternative'].includes(task.step)||task.sourceType==='refund'&&task.step==='information')return hasGrant(db,u,'work',roles);
 if(task.sourceType==='refund')return hasGrant(db,u,'finance',roles);
 if(task.sourceType==='dispute')return hasGrant(db,u,'dispute',roles);
 if(['return','parcel'].includes(task.sourceType)||task.step==='fulfil')return hasGrant(db,u,'logistics',roles);
 return hasGrant(db,u,'work',roles);
}

export const terminalTicket=t=>['Resolved','Closed'].includes(t.status);
export function assertActiveWork(t){
 if(terminalTicket(t))throw Error('Reopen this ticket using Change status before adding a follow-up or requesting a service action.');
}
export function assertCommitmentEditor(t,u){
 if(t?.handover)throw Error('Complete or decline the pending takeover before changing the status, owner or deadline.');
 if((t?.workerId||t?.worker)&&u?.id!==t.workerId)throw Error('Request takeover from the current agent before changing the status, owner or deadline.');
}
export function validateTicketStatus(db,u,t,next,note){
 if(!eligibleUser(db,u,'work',t))throw Error('Ticket update permission within this country is required.');
 if(!['Open','In progress','Waiting for customer','Waiting for return','Waiting for finance','Resolved','Closed'].includes(next))throw Error('Choose a supported ticket status.');
 if(!note?.trim())throw Error('Record a reason for the status change.');
 if(terminalTicket(t)&&!['Resolved','Closed'].includes(next)&&!hasGrant(db,u,'assign'))throw Error('Assign and reopen tickets permission is required to reopen this ticket.');
 if(t.status==='Closed'&&next==='Resolved')throw Error('Reopen the ticket before recording a new resolution.');
 if(['Resolved','Closed'].includes(next)&&(t.categoryId==='CAT-15'||t.category==='Needs classification'))throw Error('Ask an authorised manager to classify the customer issue before resolving or closing.');
 if(!terminalTicket(t)&&!['Resolved','Closed'].includes(next))assertCommitmentEditor(t,u);
 if(['Resolved','Closed'].includes(next)){
  if((t.workerId||t.worker)&&t.workerId!==u.id)throw Error('Request takeover from the active agent before resolving or closing.');
  if(t.marketIntake?.some(x=>!x.acknowledgedAt))throw Error('Acknowledge the archive referral before closing.');
  if(t.handover)throw Error('Review the pending takeover before resolving or closing.');
  if(t.unreviewedContact)throw Error('Review the latest customer update before resolving or closing.');
 }
 
 
}
export function reopenTicket(t){
 if(!terminalTicket(t))return false;
 if(t.resolvedAt)t.previousResolutions=[...(t.previousResolutions||[]),t.resolvedAt];
 t.resolvedAt=null;
 return true;
}
