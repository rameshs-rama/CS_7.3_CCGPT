import {requireAction,eligibleUser} from './workflow-access.js?v=v74-20261229-md1';
import {managerMayDecide} from './operations.js?v=v74-20261229-md1';

// A service decision is separate from the right to change the customer commitment.
export function assertServiceWorker(db,t,user,version=t.version){
 const u=requireAction(db,user,'work',t);
 if(t.version!==version)throw Error('The ticket changed. Review the latest customer instructions and existing requests before continuing.');
 if((t.worker||t.workerId)&&t.workerId!==u.id)throw Error('Request takeover from '+(t.worker||'the current agent')+' before changing this service request.');
 if(t.handover)throw Error('Review the pending takeover before making a new customer commitment.');
 if(t.unreviewedContact)throw Error('Review the latest customer update on this ticket first.');
 return u;
}
export function transferWorker(db,t,supplied,{action,version,at,successorId,reason}){
 const u=requireAction(db,supplied,'work',t),before=t.workerId||'';
 if(version!==t.version)throw Error('The case changed. Review its latest activity before handing over.');
 if(!t.worker&&!before)throw Error('No worker is active. Open the ticket to start work.');
 const active=u.id===before,current=t.handover;
 let next=before,target=current?.toId,note;
 if(action==='Request'){
  if(active||current)throw Error('Review the current takeover request first.');
  target=u.id;note='Requested by the next available agent';
  t.handover={fromId:before,toId:target,at,reason:note};
 }else if(action==='Supervisor transfer'){
  if(!managerMayDecide(u,t)||!reason?.trim())throw Error('An in-scope manager and a transfer reason are required.');
  if(!eligibleUser(db,db.users.find(x=>x.id===successorId),'work',t)||successorId===before)throw Error('Choose an eligible different agent.');
  target=next=successorId;note=reason.trim();
 }else{
  if(!current||current.fromId!==before)throw Error('This request is no longer current.');
  if(action==='Withdraw'&&u.id===target)note='Requester withdrew';
  else if(action==='Decline'&&active)note='Current agent retained work';
  else if(action==='Accept'&&active){
   if(!eligibleUser(db,db.users.find(x=>x.id===target),'work',t))throw Error('The requesting agent is no longer eligible. Decline or transfer to an eligible agent.');
   next=target;note='Current agent released the case';
  }else throw Error('Only the current agent may release this work.');
 }
 const event={action,fromId:before,requestedBy:current?.toId||target,toId:target,activeId:next,actorId:u.id,reason:note,at};
 (t.handoverHistory??=[]).push(event);
 if(next!==before){t.workerId=next;t.worker=db.users.find(x=>x.id===next).name;}
 if(action!=='Request')delete t.handover;
 t.workNotice={recipients:[...new Set([before,current?.toId,target])].filter(x=>x&&x!==u.id),text:action+' · '+u.name+' · '+note};
 return event;
}
