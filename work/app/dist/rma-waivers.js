// Separate collection exceptions. A waiver never changes physical receipt quantities.
import {managerMayDecide,stamp} from './operations.js?v=v74-20261229-md1';
import {currentUser,eligibleUser,requireAction,userInScope} from './workflow-access.js?v=v74-20261229-md1';

export const allReturnWaivers=db=>db.returns.flatMap(r=>(r.waivers||[]));
export const returnScope=r=>JSON.stringify({id:r.id,requestId:r.requestId,items:r.items.map(i=>({lineId:i.lineId,productId:i.productId,expected:i.expected}))});
const applicable=(r,w)=>w.status==='Approved'&&w.scope===returnScope(r)&&!!w.actorId&&!!w.decidedAt;
export const returnBalance=r=>r.items.map(i=>{const approved=(r.waivers||[]).filter(w=>applicable(r,w)).reduce((n,w)=>n+(w.lines.find(l=>l.lineId===i.lineId)?.quantity||0),0),waived=Math.min(approved,Math.max(0,i.expected-i.received));return {...i,approvedWaived:approved,waived,remaining:Math.max(0,i.expected-i.received-waived)};});
export const returnOutstanding=r=>!!pendingReceiptCheck(r)||!!r.hold||returnBalance(r).some(i=>i.remaining>0);
const receiptScope=r=>JSON.stringify(r.items.map(i=>({lineId:i.lineId,received:i.received})));
export const inspectionSatisfied=r=>!r.items.some(i=>i.received>0)||(r.condition==='Inspected — acceptable'&&(!r.inspectionScope||r.inspectionScope===receiptScope(r)));
export const waiverSnapshot=r=>JSON.stringify({scope:returnScope(r),received:r.items.map(i=>i.received),receiptVersion:r.receiptVersion||0,condition:r.condition||'',hold:r.hold||'',approved:(r.waivers||[]).filter(w=>applicable(r,w)).map(w=>({id:w.id,lines:w.lines}))});
export const waiverPending=w=>['Pending decision','Need information'].includes(w.status);
export const waiverDecisionToken=w=>JSON.stringify([w.version||1,w.status,w.scope,w.snapshot,w.history?.length||0]);
const hasGrant=(db,u,g,t)=>eligibleUser(db,u,g,t);
const eligibleManager=(db,u,t)=>eligibleUser(db,u,'read',t)&&managerMayDecide(u,t);
function currentReturn(db,r,receiptOnly=false){
 const t=db.tickets.find(t=>t.id===r.ticketId),req=db.requests.find(x=>x.id===r.requestId);
 if(!t||['Resolved','Closed'].includes(t.status))throw Error('Reopen the ticket in the CS workspace before recording new return activity.');
 // The effective approved RMA is still the source for physical scans while a change is pending.
 // This exception does not permit a waiver, a dispatch or a financial release.
 const pending=receiptOnly&&req?.supersededBy&&db.requests.find(x=>x.id===req.supersededBy&&x.ticketId===r.ticketId&&x.previousId===req.id&&!x.final&&!x.supersededBy);
 const heldForRevision=pending&&r.hold==='Revision '+pending.revision+' awaits approval';
 if(!req||req.status!=='Approved'||!req.final||((r.hold||req.supersededBy)&&!heldForRevision))throw Error('A current approved RMA without a scope hold is required.');
 return {t,req};
}
export function initialiseReturnHistory(r){
 if(!r.receiptHistory)r.receiptHistory=[{type:'Imported snapshot',at:null,actor:null,note:'Earlier receipt event history is unavailable.',items:r.items.map(i=>({...i})),proof:r.proof||'',condition:r.condition||'Not recorded',receivedAt:r.receivedAt||null}];
 r.waivers ||= [];r.receiptVersion ||= 0;
}
export function requestReturnWaiver(db,r,u,{id,lines,reason,evidence,ownerId,dueAt,at}){
 const {t,req}=currentReturn(db,r);
 u=currentUser(db,u);
 if(!hasGrant(db,u,'work',t)&&!hasGrant(db,u,'logistics',t))throw Error('CS or Logistics permission within this country is required to request a waiver.');
 if((r.waivers||[]).some(waiverPending))throw Error('An undecided waiver already exists. Review or withdraw it first.');
 if(!id||allReturnWaivers(db).some(w=>w.id===id))throw Error('Use a unique waiver reference.');
 if(!reason?.trim()||!evidence?.trim())throw Error('Record the collection waiver reason and supporting evidence.');
 if(!eligibleManager(db,db.users.find(x=>x.id===ownerId),t))throw Error('Select an eligible manager to decide this waiver.');
 if(!Number.isFinite(new Date(stamp(dueAt)).getTime())||new Date(stamp(dueAt))<=new Date(at))throw Error('Choose a future decision deadline.');
 const balances=returnBalance(r),seen=new Set(),selected=[];
 for(const l of lines){const item=balances.find(i=>i.lineId===l.lineId),q=Number(l.quantity);if(!item||seen.has(l.lineId)||!Number.isSafeInteger(q)||q<0||q>item.remaining)throw Error('Waive only whole quantities still due back on each existing line.');seen.add(l.lineId);if(q)selected.push({lineId:item.lineId,productId:item.productId,name:item.name,sku:item.sku,quantity:q,expected:item.expected,received:item.received,remainingAtRequest:item.remaining});}
 if(!selected.length)throw Error('Select at least one outstanding item to waive.');
 initialiseReturnHistory(r);
 const w={id,returnId:r.id,rma:r.rma,ticketId:r.ticketId,requestId:req.id,revision:req.revision,scope:returnScope(r),snapshot:waiverSnapshot(r),lines:selected,reason:reason.trim(),evidence:evidence.trim(),requesterId:u.id,requestedBy:u.name,requestedAt:at,ownerId,dueAt:stamp(dueAt),status:'Pending decision',history:[{action:'Requested',actorId:u.id,actor:u.name,at,reason:reason.trim(),evidence:evidence.trim()}]};r.waivers.push(w);return w;
}
export function decideReturnWaiver(db,r,w,u,{result,note,confirmed=false,decisionToken,at}){
 const {t,req}=currentReturn(db,r);
 u=currentUser(db,u);
 if(pendingReceiptCheck(r))throw Error('Review the pending early arrival before deciding this waiver.');
 if(!eligibleManager(db,u,t))throw Error('An eligible Country Manager, Head of CS or Super Admin must decide this waiver.');
 if(!(r.waivers||[]).includes(w)||w.status!=='Pending decision')throw Error('Open the current pending waiver.');
 if(decisionToken!==undefined&&decisionToken!==waiverDecisionToken(w))throw Error('The waiver information changed. Reopen and review the latest response before deciding.');
 if(!['Approve','Reject','Need information'].includes(result)||!note?.trim())throw Error('Choose a decision and record a decision note.');
 if(w.scope!==returnScope(r)||w.snapshot!==waiverSnapshot(r)||w.requestId!==req.id||w.revision!==req.revision)throw Error('The return changed since this waiver was requested. Withdraw it and submit a fresh request using the current quantities.');
 if(result==='Approve'&&!confirmed)throw Error('Explicitly approve waiving collection of the quantities shown.');
 w.status={Approve:'Approved',Reject:'Rejected','Need information':'Need information'}[result];w.version=(w.version||1)+1;
 w.history.push({action:w.status,actorId:u.id,actor:u.name,roles:[...u.roles],at,note});
 if(result!=='Need information')Object.assign(w,{actorId:u.id,actor:u.name,roles:[...u.roles],decidedAt:at,decisionNote:note});
 return w;
}
export function answerReturnWaiver(db,r,w,u,{note,ownerId,dueAt,at}){
 const {t,req}=currentReturn(db,r);
 u=currentUser(db,u);
 if(!hasGrant(db,u,'work',t)&&!hasGrant(db,u,'logistics',t))throw Error('CS or Logistics permission within this country is required.');
 if(w.status!=='Need information'||!(r.waivers||[]).includes(w))throw Error('This waiver is not awaiting information.');
 if(w.snapshot!==waiverSnapshot(r)||w.revision!==req.revision)throw Error('The return changed. Withdraw this request and submit a fresh waiver.');
 if(!note?.trim()||!eligibleManager(db,db.users.find(x=>x.id===ownerId),t)||new Date(stamp(dueAt))<=new Date(at)||!Number.isFinite(new Date(stamp(dueAt)).getTime()))throw Error('Record the information, an eligible decision owner and a future deadline.');
 Object.assign(w,{status:'Pending decision',ownerId,dueAt:stamp(dueAt),version:(w.version||1)+1});w.history.push({action:'Information supplied',actorId:u.id,actor:u.name,at,note});return w;
}
export function withdrawReturnWaiver(db,r,w,u,{note,at}){
 if(pendingReceiptCheck(r))throw Error('Review the pending early arrival before requesting a collection waiver.');
 const {t}=currentReturn(db,r);u=currentUser(db,u);if(!hasGrant(db,u,'work',t)&&!hasGrant(db,u,'logistics',t)&&!eligibleManager(db,u,t))throw Error('CS, Logistics or manager authority within this country is required.');
 if(!(r.waivers||[]).includes(w)||!waiverPending(w)||!note?.trim())throw Error('Only an undecided waiver can be withdrawn, with a reason.');
 w.status='Withdrawn';w.version=(w.version||1)+1;w.history.push({action:'Withdrawn',actorId:u.id,actor:u.name,at,note});
}
export const pendingReceiptCheck=r=>r?.dateChecks?.find(c=>c.status==='Pending');
export const warehouseTimeZone=country=>({'United Kingdom':'Europe/London','United States':'America/New_York',France:'Europe/Paris',India:'Asia/Kolkata'})[country]||'UTC';
export function receiptWindow(db,r,receivedAt,at){
 const t=db.tickets.find(x=>x.id===r.ticketId),link=t?.shopifyLink;
 const orderDate=db.v7?.orders?.find(o=>link?.orderId===o.id&&link.storeId===o.storeId)?.createdAt||t?.orderCreatedAt||r.orderCreatedAt;
 const occurred=stamp(receivedAt),date=Date.parse(occurred),cutoff=Date.parse(r.registeredAt||t?.created||'');
 if(!Number.isFinite(date)||!Number.isFinite(Date.parse(at))||date>Date.parse(at))throw Error('Receipt time must be valid and cannot be in the future.');
 if(r.receivedAt&&date<Date.parse(r.receivedAt))throw Error('This cumulative receipt cannot predate the previous receipt.');
 if(orderDate&&date<Date.parse(orderDate))throw Error('Receipt date cannot predate the order. Check the date or record an unmatched parcel.');
 // Match the minute precision of the demo input. No blind allowance across a minute boundary.
 const early=Math.floor(date/60000)<Math.floor(cutoff/60000);
 return {occurred,early,orderDate,cutoff:Number.isFinite(cutoff)?new Date(cutoff).toISOString():null};
}
function validatePhysicalReceipt(r,{quantities,condition,proof}){
 if(!Array.isArray(quantities)||quantities.length!==r.items.length||quantities.some((q,n)=>!Number.isSafeInteger(q)||q<r.items[n].received||q>r.items[n].expected)||!quantities.some(q=>q>0))throw Error('Record valid cumulative physical quantities, with at least one item received.');
 if(!proof?.trim()||!['Inspected — acceptable','Damaged — review required'].includes(condition))throw Error('Record receipt evidence and the inspection outcome for all received items.');
}
function receiptPermissions(db,r,u){
 const {t}=currentReturn(db,r,true);u=requireAction(db,u,'logistics',t);
 if(!r.warehouse||!userInScope(u,{country:r.warehouse}))throw Error('Warehouse receipt permission within this RMA warehouse is required. Ask its authorised logistics team to record the receipt.');
 return u;
}
export function queueReceiptCheck(db,r,staff,v){
 const u=receiptPermissions(db,r,staff),{t}=currentReturn(db,r,true);
 if(pendingReceiptCheck(r))throw Error('A receipt is already awaiting a supervisor check.');
 validatePhysicalReceipt(r,v);
 const {occurred,early,orderDate}=receiptWindow(db,r,v.receivedAt,v.at);
 if(!early)throw Error('This scan is within the receipt window. Save it as a normal receipt.');
 if(!v.reference?.trim())throw Error('Record a tracking or parcel reference to match this early arrival.');
 const manager=db.users.find(x=>x.id===v.ownerId);
 if(!eligibleManager(db,manager,t)||manager.id===u.id||!userInScope(manager,{country:r.warehouse}))throw Error('Choose another in-scope supervisor to check this historical parcel.');
 if(!(Date.parse(stamp(v.due))>Date.parse(v.at)))throw Error('Choose a future deadline.');
 const entry={status:'Pending',actor:u.name,actorId:u.id,at:v.at,receivedAt:occurred,warehouseTimeZone:warehouseTimeZone(r.warehouse),reference:v.reference.trim(),proof:v.proof.trim(),quantities:[...v.quantities],condition:v.condition,ownerId:v.ownerId,due:stamp(v.due),scope:waiverSnapshot(r),orderDate:orderDate||null};
 (r.dateChecks??=[]).push(entry);return entry;
}
export function decideReceiptCheck(db,r,staff,{entry,result,note,at,orderDate}){
 const {t}=currentReturn(db,r,true),u=currentUser(db,staff);
 if(!entry||entry!==pendingReceiptCheck(r))throw Error('Open the current receipt exception.');
 if(!eligibleManager(db,u,t)||!userInScope(u,{country:r.warehouse})||entry.actorId===u.id)throw Error('A different in-scope supervisor must decide this receipt exception.');
 if(!note?.trim()||!['Match','Reject'].includes(result))throw Error('Record the supervisor decision and matching evidence.');
 if(!(Date.parse(at)>=Date.parse(entry.at)))throw Error('Check the time of the supervisor decision.');
 let superseded=[];
 if(result==='Match'){
  const {orderDate:source}=receiptWindow(db,r,entry.receivedAt,at);
  const purchase=source||entry.orderDate||orderDate&&stamp(orderDate);
  if(!purchase||!(Date.parse(purchase)<=Date.parse(entry.receivedAt)))throw Error('Verify an order date on or before the physical receipt. Reject an impossible date.');
  if(entry.scope!==waiverSnapshot(r))throw Error('The RMA changed. Reject this exception and capture the current quantities.');
  validatePhysicalReceipt(r,entry);
  const submitter=receiptPermissions(db,r,db.users.find(x=>x.id===entry.actorId));
  superseded=appendPhysicalReceipt(r,submitter,{...entry,at,occurred:entry.receivedAt,recordedAt:entry.at,note:'Historical match authorised by '+u.name+' · '+entry.reference+' · '+note.trim()});
  entry.orderDate=purchase;
 }
 Object.assign(entry,{status:result==='Match'?'Matched':'Rejected',decidedAt:at,decidedById:u.id,decidedBy:u.name,note:note.trim()});
 return superseded;
}
export function recordReturnReceipt(db,r,u,v){
 u=receiptPermissions(db,r,u);
 if(pendingReceiptCheck(r))throw Error('Review the pending early arrival before recording another receipt.');
 validatePhysicalReceipt(r,v);
 const {occurred,early}=receiptWindow(db,r,v.receivedAt,v.at);
 if(early)throw Error('Receipt predates registration. Correct the date or request supervisor review. Quantities are unchanged.');
 return appendPhysicalReceipt(r,u,{...v,occurred,recordedAt:v.at,note:''});
}
function appendPhysicalReceipt(r,u,{quantities,condition,proof,occurred,at,recordedAt,note}){
 initialiseReturnHistory(r);const before=r.items.map(i=>({...i}));
 r.items.forEach((i,n)=>i.received=quantities[n]);Object.assign(r,{condition,proof:proof.trim(),receivedAt:occurred,receiptVersion:r.receiptVersion+1});r.inspectionScope=receiptScope(r);
 r.receiptHistory.push({type:'Warehouse receipt / inspection',at:recordedAt||at,receivedAt:occurred,warehouseTimeZone:warehouseTimeZone(r.warehouse),note,actorId:u.id,actor:u.name,before,items:r.items.map(i=>({...i})),proof:r.proof,condition});
 const superseded=r.waivers.filter(waiverPending);for(const w of superseded){w.status='Superseded by receipt';w.history.push({action:'Superseded by receipt',actorId:u.id,actor:u.name,at,note:'Receipt or inspection changed. Request a new waiver against the current balance.'});}
 return superseded;
}
export function returnWaiverIssue(db,ticketId){
 const returns=db.returns.filter(r=>r.ticketId===ticketId);
 if(returns.some(r=>(r.waivers||[]).some(waiverPending)))return 'A return waiver is still awaiting a decision or information.';
 if(returns.some(r=>(r.waivers||[]).some(w=>w.status==='Approved'&&(w.scope!==returnScope(r)||!w.customerNotice))))return 'Review the approved return waiver and record the customer update before resolving.';
 if(returns.some(r=>!inspectionSatisfied(r)))return 'Complete an acceptable inspection of the items actually received before resolving.';
 return '';
}
