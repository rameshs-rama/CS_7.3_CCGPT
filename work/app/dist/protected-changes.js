// Simulated maker/checker workflow. No payment values or credentials are accepted.
import {normalPhone,normalEmail,contactMatches} from './catalog.js?v=v74-20261229-md1';
import {correctionEmail} from './cs-records.js?v=v74-20261229-md1';
import {requireAction,eligibleUser} from './workflow-access.js?v=v74-20261229-md1';
import {invalidateShopifyLink,normalizeShopifyOrderReference as orderRef} from './shopify-v7.js?v=v74-20261229-md1';
import {samePerson} from './replacement-controls.js';
const find=(rows,id)=>rows?.find(x=>x.id===id);
const text=value=>String(value||'').replace(/[\p{Cf}\p{Cc}]/gu,' ').trim();
const activeReview=r=>['Pending review','Finance verification'].includes(r.status);
const identity=c=>[c.id,c.version,c.email,c.phone,c.name,c.country,c.mergedInto,c.financialReference];
const cleanOrder=value=>String(value||'').replace(/[\p{Cf}\p{Cc}]/gu,'').trim();
const context=(db,r)=>({
 c:find(db.customers,r.customerId),t:find(db.tickets,r.ticketId),other:find(db.customers,r.otherId)
});
function event(r,u,action,at,note=''){
 (r.history??=[]).push({at,actorId:u?.id,actor:u?.name,roles:[...(u?.roles||[])],action,note});
}
export const correctionNames={email:'Customer email',phone:'Identity phone',order:'Order number',orderItem:'Shopify order item',financial:'Refund identity reference',merge:'Merge reviewed records',undoMerge:'Undo reviewed merge'};
export function mergeHistory(db,customerId){
 const c=find(db.customers,customerId);
 const primary=c?.mergedInto||customerId;
 const group=[primary,...db.customers.filter(x=>x.mergedInto===primary).map(x=>x.id)];
 // Read-through association keeps every existing ticket, order and payment ID intact.
 return db.tickets.filter(x=>group.includes(x.customerId)&&!x.test);
}
function recordStamp(db,r){
 const {c,t,other}=context(db,r);
 const rights=other?db.tickets.filter(x=>[other.id,c.id].includes(x.customerId)&&!x.test).map(x=>[x.id,x.customerId,x.version]):[];
 return JSON.stringify([identity(c),other&&identity(other),rights,t&&[t.id,t.order,t.version,t.customerId,t.shopifyLink?.orderId,t.shopifyLink?.lineId,t.shopifyLink?.sourceVersion,t.shopifyLink?.invalidatedAt]]);
}
const proposal=r=>JSON.stringify([r.id,r.customerId,r.otherId,r.ticketId,r.field,r.before,r.after,r.plan,r.reason,r.source,r.requestedById,r.baseVersion,r.needsFinance,r.createdAt]);
function fields(db,r){
 const {c,t,other}=context(db,r);
 if(!c||c.mergedInto&&!t&&r.field!=='undoMerge')throw Error('Review the surviving customer record first.');
 if(r.field==='email')return [c.email,correctionEmail(db,c,r.after)];
 if(r.field==='phone'){
  const candidate=contactMatches(db,r.after);
  if(!candidate.valid||!candidate.phone||!/^(?:\+|00)/.test(r.after))throw Error('Use a valid international mobile number starting with + or 00.');
  if(normalPhone(c.phone)===normalPhone(candidate.phone))throw Error('Enter a different phone number.');
  if(candidate.matches.some(x=>x.id!==c.id))throw Error('That phone already matches another customer. Verify the identity separately.');
  return [c.phone,candidate.phone];
 }
 if(r.field==='financial'){
  if(!/^[a-z][a-z0-9_-]{2,63}$/i.test(r.after)||/\d{8}/.test(r.after))throw Error('Use a synthetic reference such as REF-DEMO-1. Never enter account or card details.');
  if(c.financialReference===r.after||db.customers.some(x=>x.id!==c.id&&x.financialReference===r.after))throw Error('Use a new, verified reference specific to this customer.');
  return [c.financialReference||'',r.after];
 }
 if(r.field==='order'||r.field==='orderItem'){
  if(!t||t.customerId!==c.id)throw Error('Review the ticket customer again.');
  const current=t.order||t.shopifyLink?.orderName||'';
  if(r.field==='orderItem'){
   const o=db.v7?.orders?.find(x=>x.id===t.shopifyLink?.orderId&&t.shopifyLink?.storeId===x.storeId);
   if(!o||o.version!==t.shopifyLink.sourceVersion||orderRef(current)!==orderRef(o.name)||!o.lines.some(x=>x.eligible&&x.brand===t.brand&&x.id===r.after&&x.id!==t.shopifyLink.lineId))
    throw Error('Choose another eligible item on the current verified order.');
   return [t.shopifyLink.lineId,r.after];
  }
  const value=cleanOrder(r.after);
  if(!/[\p{L}\p{N}]/u.test(value)||orderRef(value)===orderRef(current))throw Error('Enter a changed order number.');
  const store=db.v7?.shops?.find(s=>s.country===t.country);
  const matches=db.v7?.orders?.filter(x=>x.storeId===store?.id&&orderRef(x.name)===orderRef(value))||[];
  if(matches.length>1||matches.some(o=>o.customer?.portalCustomerId&&o.customer.portalCustomerId!==c.id))
   throw Error('This purchase conflicts with the selected customer. Verify the order and record before continuing.');
  return [current,value];
 }
 if(r.field==='merge'||r.field==='undoMerge'){
  if(!other||other.id===c.id||other.country!==c.country||!r.plan||!r.source||r.reason.length<8)throw Error('Name a survivor and provide independent evidence and a transfer plan.');
  if(r.field==='merge'){
   if(other.mergedInto||c.mergedInto||db.customers.some(x=>x.mergedInto===other.id))throw Error('One of the records is already linked. Review the existing merge first.');
   if(!['Verified purchase and identity','Independent customer confirmation'].includes(r.source))throw Error('Shared contact details alone cannot authorise a merge.');
   if(c.financialReference&&other.financialReference&&c.financialReference!==other.financialReference)throw Error('Resolve conflicting payment identities with Finance first.');
  }else if(other.mergedInto!==c.id)throw Error('Recheck the current merged records.');
  return r.field==='merge'?[other.id,c.id]:[c.id,other.id];
 }
 throw Error('Select a supported protected change.');
}
function eligible(db,r,u){
 const {c,t}=context(db,r);
 if(!c||!u||!r.requestedById||samePerson(db,r.requestedById,u?.id))return false;
 if(r.status==='Finance verification')return !samePerson(db,r.reviewedById,u.id)&&u.roles.includes('finance')&&eligibleUser(db,u,'finance',t||c);
 return eligibleUser(db,u,'correction',t||c)&&(!['merge','undoMerge'].includes(r.field)||eligibleUser(db,u,'merge',c));
}
export const reviewers=(db,r)=>db.users.filter(u=>eligible(db,r,u));
function referral(db,r,u,at){
 const next=reviewers(db,r)[0];
 r.ownerId=next?.id||'';
 event(r,u,next?'Referred for independent review':'Escalated · independent reviewer needed',at,next?.name||'Assign a different eligible reviewer in User Management.');
}
function financeExposure(db,r){
 if(r.field==='financial')return true;
 if(r.field!=='merge')return false;
 const {c,other}=context(db,r);
 const ids=new Set([c.id,other.id]);
 const tickets=new Set(db.tickets.filter(t=>ids.has(t.customerId)).map(t=>t.id));
 return !!(c.financialReference||other.financialReference||db.refunds?.some(f=>tickets.has(f.ticketId)&&f.status!=='Rejected')||db.disputes?.some(d=>tickets.has(d.ticketId)));
}
export function requestCorrection(db,user,v,at=new Date().toISOString()){
 const field=v.field||'email',merge=['merge','undoMerge'].includes(field);
 const r={field,customerId:v.customerId,ticketId:v.ticketId,otherId:v.otherId,reason:text(v.reason),source:text(v.source||'Customer confirmation'),plan:merge?text(v.plan):undefined,after:text(v.after??v[field])};
 const {t,c}=context(db,r);
 if(!c||v.ticketId&&!t||!!t!==['order','orderItem'].includes(field))throw Error('Select the current customer and ticket.');
 const u=requireAction(db,user,merge?'merge':'work',t||c,{allowTerminal:!t});
 if((t||c).version!==v.baseVersion)throw Error('The record changed. Reopen the correction form.');
 if(!r.reason||!r.source)throw Error('Record a reason and evidence source.');
 if(db.corrections.some(x=>activeReview(x)&&x.field===field&&x.customerId===c.id&&x.ticketId===r.ticketId&&x.otherId===r.otherId))
  throw Error('Another correction is pending for this value. Review or reject it before resubmitting.');
 [r.before,r.after]=fields(db,r);
 if(['email','order','phone'].includes(field))r[field]=r.after;
 Object.assign(r,{id:'CR-'+(++db.next),baseVersion:v.baseVersion,requestedBy:u.name,requestedById:u.id,createdAt:at,status:'Pending review',needsFinance:financeExposure(db,r)});
 r.sourceStamp=recordStamp(db,r);r.proposal=proposal(r);
 event(r,u,'Requested',at,r.reason);referral(db,r,u,at);
 db.corrections.push(r);return r;
}
function apply(db,r,u,at){
 const {c,t,other}=context(db,r);
 const note='Independent correction '+r.id+' · '+r.field;
 if(r.field==='order'||r.field==='orderItem'){
  if(r.field==='order')t.order=r.after;
  t.approvedLineId=r.field==='orderItem'?r.after:'';
  if(t.shopifyLink)invalidateShopifyLink(db,t,u,note,at);
  else {t.lastEditor=u.name;t.version++;}
  (t.events??=[]).push({at,recordedAt:at,actorId:u.id,actor:u.name,type:'Protected correction',text:note+' · please verify the current purchase.'});
  return;
 }
 if(r.field==='email'||r.field==='phone'){
  if(r.field==='email')c.aliases=[...new Set([...(c.aliases||[]),c.email].map(normalEmail).filter(x=>x&&x!==r.after))];
  c[r.field]=r.after;
  for(const item of db.tickets.filter(x=>x.customerId===c.id&&x.shopifyLink&&!x.shopifyLink.invalidatedAt))invalidateShopifyLink(db,item,u,note,at);
 }else if(r.field==='merge'||r.field==='undoMerge'){
  if(r.field==='merge')other.mergedInto=c.id;
  else delete other.mergedInto;
  other.version++;(other.history??=[]).push({at,actorId:u.id,action:note,otherId:c.id});
 }else c.financialReference=r.after;
 c.version++;(c.history??=[]).push({at,actorId:u.id,action:note,otherId:other?.id});
}
export function reviewProtected(db,user,r,v,at=new Date().toISOString()){
 if(!db.corrections.includes(r)||!activeReview(r))throw Error('This correction already has a final decision.');
 const {c,t}=context(db,r),finance=r.status==='Finance verification';
 try{
  const u=requireAction(db,user,finance?'finance':'correction',t||c,{allowTerminal:true});
  if(!text(v.note))throw Error('Record a meaningful decision note.');
  if(!r.requestedById||!eligible(db,r,u))throw Error('A different authorised reviewer is required. Changing roles cannot approve your own request.');
  if(!['Approve','Reject'].includes(v.result)||v.stage!==r.status||v.reviewedById!==u.id)throw Error('The review changed. Reopen it under your own account.');
  if(v.result==='Approve'){
   if(!r.sourceStamp||!r.reason||!r.source||r.proposal!==proposal(r)||recordStamp(db,r)!==r.sourceStamp||!find(db.users,r.requestedById))throw Error('The record or evidence changed. Reject and submit a fresh correction.');
   if(finance&&!eligible(db,{...r,status:'Pending review'},find(db.users,r.reviewedById)))throw Error('The first reviewer is no longer eligible. Seek a fresh review.');
   if(t&&db.refunds?.some(x=>x.ticketId===t.id&&x.status!=='Rejected'))throw Error('Keep this ticket linked to its original refund. Review a different purchase separately.');
   if(t&&db.requests.some(x=>x.ticketId===t.id&&x.status==='Approved'))throw Error('This ticket has an approved remedy. Preserve its original order link.');
   if(t&&db.disputes?.some(x=>x.ticketId===t.id))throw Error('This order is linked to a dispute. Reconcile the payment separately.');
   const [before,after]=fields(db,r);
   if(before!==r.before||after!==r.after||r.needsFinance!==financeExposure(db,r))throw Error('The identity, evidence or payment links changed. Request a fresh review.');
   if(r.needsFinance&&!finance){
    Object.assign(r,{reviewedById:u.id,reviewedAt:at,status:'Finance verification'});
    event(r,u,'Identity checks approved',at,text(v.note));referral(db,r,u,at);return r;
   }
   apply(db,r,u,at);
  }
  Object.assign(r,{status:v.result==='Approve'?'Approved':'Rejected',actor:u.name,actorId:u.id,decidedAt:at,note:text(v.note),ownerId:''});
  if(finance)r.financeReviewerId=u.id;
  event(r,u,r.status,at,r.note);return r;
 }catch(error){
  event(r,find(db.users,user?.id)||user,'Refused',at,error.message);throw error;
 }
}
