// Isolated V7 simulation. This module never sends mail or calls Judge.me.
import {BRAND,STORES,hasGrant,permitted,v7Log} from './v7-config.js?v=v74-20261229-md1';
import {resolutionIssue} from './replacements.js?v=v74-20261229-md1';
import {TaskBook} from './operations.js?v=v74-20261229-md1';
import {shopifyCustomerMatchIds,verifiedShopifyContext,historyAvailable} from './shopify-v7.js?v=v74-20261229-md1';

export const REVIEW_RESULTS=['submitted','unknown','failed'];
const terminal=t=>['Resolved','Closed'].includes(t?.status);
const normal=value=>String(value??'').trim().toLowerCase();
const validDate=value=>!!value&&Number.isFinite(Date.parse(value));
const reserved=r=>!['Failed','Cancelled locally','Skipped'].includes(r.status);
const submitted=r=>['Submitted to Judge.me (demo)','Invitation recorded (demo)'].includes(r.status);
const replyNeedsReview=(db,t)=>!!t&&(!!t.email?.needsReview||!!t.email?.unread||!!t.email?.replyAttention||(db.v7.messages||[]).some(m=>m.ticketId===t.id&&m.direction==='inbound'&&m.state!=='Exception'&&m.unread));
const now=at=>{if(!validDate(at))throw Error('A valid activity time is required.');return new Date(at).toISOString();};

export function initReviews(db,at=new Date().toISOString()){
 db.v7??={};db.v7.audit??=[];db.v7.reviews??=[];db.v7.reviewNext??=0;db.v7.reviewSuppressions??=[];
 db.v7.reviewSettings??={};
 for(const s of STORES)db.v7.reviewSettings[s.id]??={storeReviewUrl:'',sampleTarget:true,linkSetupRequired:true};
 db.v7.reviewsInitialisedAt??=now(at);
 return db.v7.reviews;
}
function actor(db,user,t){
 const u=db.users.find(x=>x.id===user?.id);
 if(!u||!hasGrant(db,u,'read')||!permitted(db,u,'reviewSend',t))throw Error('Review request permission within this ticket market is required.');
 return u;
}
function ticket(db,id){const t=db.tickets.find(x=>x.id===id);if(!t)throw Error('The ticket was not found.');return t;}
export function reviewInvitation(db,ticketId,type='store',language){
 const t=ticket(db,ticketId),store=STORES.find(s=>s.id===t.storeId)||STORES.find(s=>s.country===t.country);
 if(!store||!['store','product'].includes(type))throw Error('Confirm the review store and target.');
 const selected=language||store.language;if(!['English','French'].includes(selected))throw Error('Choose English or French for the invitation.');
 const french=selected==='French',product=type==='product';
 return {language:selected,templateId:`phoenix-${type}-${french?'fr':'en'}`,templateVersion:1,sender:store.email,
  subject:french?'Votre avis sur Phoenix Gravity Water Filters':'Your feedback on Phoenix Gravity Water Filters',
  body:french?(product?'Vous pouvez partager un avis honnête sur le produit Phoenix Gravity Water Filters que vous avez acheté. Votre avis est facultatif et ne change pas la résolution de votre demande.':'Vous pouvez partager un avis honnête sur votre expérience avec Phoenix Gravity Water Filters. Votre avis est facultatif et ne change pas la résolution de votre demande.'):(product?'You are welcome to share an honest review of the Phoenix Gravity Water Filters product you purchased. Feedback is optional and does not affect the resolution of your support request.':'You are welcome to share an honest review of your experience with Phoenix Gravity Water Filters. Feedback is optional and does not affect the resolution of your support request.')};
}
const stopPending=r=>r.stopCheck?.status==='Open'||r.stopCheck?.status==='Escalated';
export const optedOut=(customer,storeId)=>!!customer?.reviewOptOut||!!customer?.reviewOptOutStores?.includes(storeId);
const dayEnd=at=>new Date(Math.floor((Date.parse(at)+19800000)/86400000)*86400000+86400000-19800000-1).toISOString();
const stopFlow=(db,u,at)=>new TaskBook(db,{actor:()=>u,clock:()=>at});
const reviewAgent=(db,u,t)=>hasGrant(db,u,'read')&&permitted(db,u,'reviewSend',t);
function beginStopCheck(db,r,u,at){
 if(stopPending(r)||r.stopCheck?.status==='Confirmed')return;
 const t=ticket(db,r.ticketId);
 const owner=[u,...db.users].find(x=>reviewAgent(db,x,t));
 // A preference must still be effective if no local reviews agent is available.
 const ownerId=owner?.id||u.id;
 const dueAt=new Date(Math.min(Date.parse(dayEnd(at)),Date.parse(at)+4*3600000)).toISOString();
 db.tasks??=[];db.taskNext??=db.tasks.length;
 const task=stopFlow(db,u,at).create({ticketId:r.ticketId,sourceType:'review',sourceId:r.id,step:'stop-invitation',title:'Confirm review opt-out · '+r.id,ownerId,dueAt});
 r.stopCheck={invitationId:r.id,status:'Open',taskId:task.id,createdAt:at,ownerId,dueAt};
 r.vendorCheckRequired=true;
 log(db,t,u,r,'Review opt-out recorded. Check pending invitations and reminders with the provider. '+task.id+' opened for '+(owner?.name||'supervisor reassignment')+'.',at);
}
export const STOP_RESULTS=['Stopped or nothing pending','Already sent, future requests stopped','Escalate to review lead'];
export function recordStopCheck(db,id,user,values={},at=new Date().toISOString()){
 const {r,t,u}=get(db,id,user),time=now(at),check=r.stopCheck;
 const task=db.tasks?.find(x=>x.id===check?.taskId&&x.sourceType==='review'&&x.sourceId===r.id&&x.step==='stop-invitation');
 if(check?.invitationId!==r.id||!stopPending(r)||!task||task.status!=='open'||check.taskId!==values.taskId||values.ownerId!==task.ownerId)throw Error('The provider follow-up changed. Open the latest request.');
 if(u.id!==task.ownerId&&!u.roles.some(x=>['super','head','cm'].includes(x)))throw Error('Only the assigned reviewer or an authorised manager can update this check.');
 if(Date.parse(time)<Date.parse(check.checkedAt||check.createdAt)||Date.parse(time)<Date.parse(r.resultAt||r.createdAt))throw Error('Use a time at or after the latest provider update.');
 const proof=String(values.evidence||'').trim(),outcome=values.outcome;
 if(!STOP_RESULTS.includes(outcome)||!proof)throw Error('Choose the provider outcome and record the evidence or escalation reference.');
 const flow=stopFlow(db,u,time),escalate=outcome===STOP_RESULTS[2];
 if(escalate){
  const lead=['head','cm','super'].flatMap(role=>db.users.filter(x=>x.roles.includes(role)&&x.id!==u.id&&reviewAgent(db,x,t)))[0];
  if(!lead)throw Error('No other eligible manager. Keep the check open for reassignment.');
  flow.revise(task,{ownerId:lead.id,dueAt:task.dueAt,reason:'Provider confirmation still outstanding. '+proof});
 }else{
  if(values.confirmed!==true)throw Error('Confirm future invitations and reminders are stopped before closing this check.');
  flow.finish(task,outcome+' · '+proof);
 }
 Object.assign(check,{status:escalate?'Escalated':'Confirmed',ownerId:task.ownerId,dueAt:task.dueAt,actorId:u.id,checkedAt:time,outcome,evidence:proof});
 if(!escalate)check.closedAt=time;
 // A recorded stop never edits the invitation result, undoes consent or claims recall.
 r.vendorCheckRequired=escalate||r.status==='Submission outcome unknown';
 log(db,t,u,r,'Provider opt-out check · '+outcome+' · '+proof+(escalate?' · assigned to '+flow.owner(task.ownerId):' · reminders stopped (demo).'),time);
 return check;
}
function applyStop(db,r,u,when,reason){
 if(['Queued locally','Paused after reopen','Paused for customer reply','Paused for purchase correction'].includes(r.status)){
  r.status='Paused for customer preference';r.pausedAt=when;r.pauseReason=reason;
  log(db,ticket(db,r.ticketId),u,r,'Local request paused because the customer opted out. No provider cancellation was claimed.',when);
 }else if(submitted(r)||r.status==='Submission outcome unknown')beginStopCheck(db,r,u,when);
}
function historicalBlock(db,t,at){
 const order=db.v7.orders?.find(x=>x.id===t.shopifyLink?.orderId&&x.storeId===t.shopifyLink?.storeId);
 const shop=db.v7.shops?.find(x=>x.id===t.shopifyLink?.storeId);
 if(!order||!shop)return '';
 if(shop.status!=='Ready')return 'Restore Shopify source access and verify the current order before continuing.';
 if(shop.readAllOrders===false){
  const clock=validDate(at)&&Date.parse(at)>Date.parse(shop.lastCheckedAt)?at:shop.lastCheckedAt;
  if(!historyAvailable(order,{...shop,lastCheckedAt:clock}))return 'Historical purchase only. This order is outside current Shopify history. Restore access before requesting a product review.';
 }
 return '';
}
function dispatchIssue(db,t,r,at){
 if(db.masters?.Countries?.some(c=>c.name===t.country&&c.active===false))return 'This country is archived. Review invitations are paused.';
 if(r.type!=='product')return '';
 const unavailable=historicalBlock(db,t,at);
 if(unavailable)return unavailable;
 const source=verifiedShopifyContext(db,t);
 if(!source.valid)return source.reason;
 if(source.order.id!==r.orderId||source.line.id!==r.lineId||source.order.version!==r.sourceVersion)return 'Verify the newly linked purchase and prepare a fresh request.';
 if(!validDate(source.order.fulfilledAt)||Date.parse(source.order.fulfilledAt)>Date.parse(at)||ineligibleItem(db,t,source.order,source.line))return 'The product is not eligible for a review. Check fulfilment, cancellation, return and refund status.';
 return '';
}
function ineligibleItem(db,t,o,l){
 if(l.eligible!==true||l.brand!==BRAND||l.cancelled||l.refunded||l.returned||o.cancelled||o.refunded||o.returned)return true;
 if(o.fulfillmentStatus&&!/^fulfilled$/i.test(o.fulfillmentStatus)||/^(refunded|voided)$/i.test(o.paymentStatus||''))return true;
 const tickets=new Set(db.tickets.filter(x=>x.id===t.id||(x.shopifyLink?.storeId===o.storeId&&x.shopifyLink?.orderId===o.id)).map(x=>x.id));
 if((db.returns||[]).some(ret=>tickets.has(ret.ticketId)&&ret.items?.some(i=>i.productId===l.portalProductId&&i.received>0)))return true;
 return (db.refunds||[]).some(ref=>tickets.has(ref.ticketId)&&(Number(ref.paid)>0||ref.attempts?.some(a=>a.result==='Succeeded'))&&(!ref.affectedProduct?.productId||ref.affectedProduct.productId===l.portalProductId));
}
function refreshReviewHold(db,r,t,at){
 const issue=dispatchIssue(db,t,r,at);
 if(r.sendBy&&Date.parse(at)>=Date.parse(r.sendBy)){
  r.reviewHold=issue||'The local request expired without dispatch.';
  r.status='Skipped';r.skippedAt=at;
  log(db,t,null,r,'Skipped at the demo send cutoff. '+r.reviewHold,at);
 }else if((r.reviewHold||'')!==issue){
  r.reviewHold=issue;
  log(db,t,null,r,issue?'Invitation on hold. '+issue:'Source access restored. Eligibility will be checked again before dispatch.',at);
 }
 return issue;
}
export function skipHeldReview(db,id,user,at=new Date().toISOString()){
 const {r,t,u}=get(db,id,user),time=now(at);
 if(r.status!=='Queued locally'||!dispatchIssue(db,t,r,time))throw Error('Only a local request with a current verification hold can be skipped.');
 r.reviewHold=dispatchIssue(db,t,r,time);r.status='Skipped';r.skippedAt=time;
 log(db,t,u,r,'Skipped before dispatch. '+r.reviewHold,time);
 return r;
}
export function recordReviewPreference(db,ticketId,user,values={},at=new Date().toISOString()){
 const when=now(at),t=ticket(db,ticketId),u=actor(db,user,t),c=db.customers.find(c=>c.id===t.customerId);
 if(!c||!permitted(db,u,'reviewSend',{country:c.country||t.country}))throw Error('Review preference permission within the customer market is required.');
 if(values.baseVersion!==(c.reviewPreferenceVersion||0)||values.customerVersion!==(c.version||0))throw Error('The customer or preference changed. Reopen the current details.');
 if(typeof values.reviewOptOut!=='boolean')throw Error('Select the customer review preference.');
 const reason=String(values.reason||'').trim();if(!reason)throw Error('Record the customer instruction or consent evidence.');
 const store=STORES.find(s=>s.country===t.country);
 const scope=values.storeId||'all';
 if(scope!=='all'&&scope!==store?.id)throw Error('Choose all Phoenix stores or this ticket store.');
 if(scope!=='all'&&!values.reviewOptOut&&c.reviewOptOut)throw Error('A Phoenix-wide opt-out is active. Obtain specific permission before changing that preference.');
 const before={reviewOptOut:!!c.reviewOptOut,reviewOptOutStores:[...(c.reviewOptOutStores||[])]},stores=new Set(before.reviewOptOutStores);
 if(scope!=='all'){if(values.reviewOptOut)stores.add(scope);else stores.delete(scope);}
 const after={reviewOptOut:scope==='all'?values.reviewOptOut:before.reviewOptOut,reviewOptOutStores:[...stores]};
 c.reviewOptOutStores=[...after.reviewOptOutStores];
 c.reviewOptOut=after.reviewOptOut;c.reviewPreferenceVersion=(c.reviewPreferenceVersion||0)+1;c.version=(c.version||0)+1;c.updatedAt=when;
 (c.reviewPreferenceHistory??=[]).push({at:when,actorId:u.id,actor:u.name,reason,before,after,storeId:scope});
 if(values.reviewOptOut){
  for(const r of db.v7.reviews||[])if(r.customerId===c.id&&(scope==='all'||scope===r.storeId))applyStop(db,r,u,when,reason);
 }
 v7Log(db,t,u,'Customer review preference',`${scope==='all'?'All Phoenix stores':store.name} · ${values.reviewOptOut?'Do not request reviews':'Review permission recorded'}: ${reason}. Other email and provider restrictions remain in force.`,when);
 return c;
}
function basics(db,t,u,type,at){
 if(db.masters?.Countries?.some(c=>c.name===t.country&&c.active===false))throw Error('This country is archived. Review invitations are paused.');
 actor(db,u,t);
 if(!['store','product'].includes(type))throw Error('Choose a store or product review.');
 if(!terminal(t))throw Error('Resolve the enquiry or complaint before preparing a review invitation.');
 if(replyNeedsReview(db,t))throw Error('Review the new customer reply and confirm the issue is still resolved before preparing a review invitation.');
 if(t.categoryId==='CAT-15'||t.category==='Needs classification')throw Error('Classify the customer issue first.');
 const issue=resolutionIssue(db,t.id,(db.tasks||[]).filter(x=>x.ticketId===t.id&&x.status==='open'));
 if(issue)throw Error(issue);
 if((db.disputes||[]).some(x=>x.ticketId===t.id&&x.status!=='Provider confirmed closed'))throw Error('Record the outstanding dispute outcome first.');
 const c=db.customers.find(x=>x.id===t.customerId);if(!c)throw Error('The customer was not found.');
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email||''))throw Error('A valid customer email is required.');
 const store=t.storeId?STORES.find(x=>x.id===t.storeId):STORES.find(x=>x.country===t.country);
 if(!store||store.country!==t.country)throw Error('Confirm the ticket store and market before requesting a review.');
 if(optedOut(c,store.id)||c.emailOptOut||c.unsubscribed||c.reviewBlocked)throw Error('This customer has opted out or is blocked. A review invitation cannot override that preference.');
 if(db.v7.reviews?.some(r=>r.customerId===c.id&&r.storeId===store.id&&stopPending(r)))throw Error('Complete the provider opt-out follow-up before preparing another invitation.');
 let order=null,line=null,identityVerification=null;
 if(type==='product'){
  const issue=historicalBlock(db,t,at);if(issue)throw Error(issue);
  const context=verifiedShopifyContext(db,t);if(!context.valid)throw Error(context.reason);
  const shop=db.v7.shops?.find(x=>x.id===store.id&&x.domain===store.domain);
  if(shop?.status!=='Ready')throw Error('Restore Shopify source access and review the current order before requesting a product review.');
  const l=t.shopifyLink;order=db.v7.orders?.find(x=>x.id===l?.orderId&&x.storeId===store.id);
  line=order?.lines.find(x=>x.id===l?.lineId&&x.productId===l?.productId);
  if(!validDate(l?.verifiedAt)||!order||!line||!order.customer||order.sourceDomain!==store.domain||l.sourceDomain!==store.domain||order.customerDataStatus==='Redacted'||l.storeId!==store.id||l.portalCustomerId!==c.id||(order.customer.portalCustomerId&&order.customer.portalCustomerId!==c.id)||l.sourceCustomerId!==order.customer.id||l.sourceVersion!==order.version||l.handle!==line.handle||l.portalProductId!==line.portalProductId||!line.handle||!line.productId||!validDate(order.fulfilledAt))throw Error('Verify a current Shopify order, customer and fulfilled product match before requesting a product review.');
  const matches=shopifyCustomerMatchIds(db,order.customer),evidence=String(l.identityEvidence||'').trim();
  // A retained alias is the same verified customer. Guests and ambiguous or
  // unmatched contacts require the explicit evidence captured when linking.
  if((matches.length&&!matches.includes(c.id))||((!matches.length||matches.length>1||!order.customer.id)&&!evidence))throw Error('Verify the current customer identity and record guest or ambiguous-order evidence before requesting a product review.');
  identityVerification={portalCustomerId:c.id,sourceCustomerId:order.customer.id||null,sourceOrderId:order.id,storeId:store.id,sourceVersion:order.version,verifiedAt:l.verifiedAt,verifiedBy:l.verifiedBy||'',evidence,contactBasis:normal(order.customer.email)===normal(c.email)?'Current email':(c.aliases||[]).some(value=>normal(value)===normal(order.customer.email))?'Retained email alias':matches.includes(c.id)?'Verified contact match':'Explicit identity evidence',guest:!order.customer.id};
  if(ineligibleItem(db,t,order,line))throw Error('This order item is not eligible for a product review request.');
 }
 const out={ticketId:t.id,type,storeId:store.id,customerId:c.id,email:normal(c.email),customerName:c.name,orderId:order?.id||'',productId:line?.productId||'',lineId:line?.id||'',productHandle:line?.handle||'',fulfilledAt:order?.fulfilledAt||'',sourceVersion:order?.version??null,identityVerification};
 const suppression=(db.v7.reviewSuppressions||[]).find(s=>s.storeId===store.id&&(s.customerId===c.id||s.email&&[c.email,...(c.aliases||[])].some(value=>normal(value)===normal(s.email)))&&(!s.type||s.type===type)&&(!s.productId||s.productId===out.productId)&&(!s.orderId||s.orderId===out.orderId));
 if(suppression)throw Error(suppression.reason||'The customer or review target is suppressed. Check the recorded preference or existing request.');
 out.targetKey=JSON.stringify([out.storeId,out.customerId,out.type,out.productId,out.orderId]);
 out.scope=JSON.stringify([out.storeId,out.customerId,out.email,out.type,out.orderId,out.lineId,out.productId,out.productHandle,out.sourceVersion,out.identityVerification]);
 return out;
}
export function reviewEligibility(db,ticketId,user,type='store',at){
 try{const t=ticket(db,ticketId),v=basics(db,t,user,type,at),existing=(db.v7.reviews||[]).find(r=>r.targetKey===v.targetKey&&reserved(r));
  if(existing)return {...v,eligible:false,reason:'A review invitation for this customer and target already exists. Open its history before creating another.',existingId:existing.id};
  return {...v,eligible:true,reason:'',baseVersion:t.version,linkSetupRequired:type==='store',providerEligibility:'Not checked — demonstration only'};
 }catch(e){return {eligible:false,reason:e.message,type};}
}
function log(db,t,u,r,text,at){r.history.push({at,actorId:u?.id||'system',actor:u?.name||'Review workflow (demo)',status:r.status,text});v7Log(db,t,u,'Review invitation',text,at);}
export function queueReview(db,ticketId,user,values={},at=new Date().toISOString()){
 const time=now(at),t=ticket(db,ticketId),u=actor(db,user,t);
 if(values.scheduledAt!==undefined)throw Error('Scheduled review requests are not available in this demo.');
 if(validDate(t.resolvedAt)&&Date.parse(time)<Date.parse(t.resolvedAt))throw Error('A review request cannot precede ticket resolution.');
 if(values.baseVersion!==t.version)throw Error('The ticket changed. Refresh and review the latest details before queuing.');
 const e=reviewEligibility(db,ticketId,u,values.type||'store',time);if(!e.eligible)throw Error(e.reason);
 if(values.storeId!==e.storeId)throw Error('Choose the store belonging to this ticket market.');
 if(validDate(e.fulfilledAt)&&Date.parse(e.fulfilledAt)>Date.parse(time))throw Error('The order fulfilment date cannot be in the future.');
 const invitation=reviewInvitation(db,ticketId,e.type,values.language);
 const r={id:'REVIEW-V7-'+(++db.v7.reviewNext),...e,...invitation,status:'Queued locally',createdAt:time,createdBy:u.id,history:[],demo:true,targetUrl:null,linkSetupRequired:e.type==='store',providerSubmissionSupported:e.type==='product',channel:e.type==='store'?'Portal email invitation (demo)':'Judge.me product request (demo)',deliveryStatus:'Not sent — demonstration only',vendorCheckRequired:false};
 if(r.type==='product')r.sendBy=new Date(Date.parse(time)+86400000).toISOString();
 delete r.eligible;delete r.reason;db.v7.reviews.push(r);log(db,t,u,r,'Queued locally for simulation. No email was sent. Honest feedback is optional and does not affect ticket closure.',time);return r;
}
function get(db,id,user){const r=db.v7.reviews.find(x=>x.id===id);if(!r)throw Error('The review invitation was not found.');const t=ticket(db,r.ticketId);return {r,t,u:actor(db,user,t)};}
export function simulateReviewResult(db,reviewId,user,result,at=new Date().toISOString()){
 const time=now(at),{r,t,u}=get(db,reviewId,user),value=typeof result==='string'?result:result?.result;
 const event=typeof result==='object'&&result?.occurredAt?now(result.occurredAt):null;
 if((result?.invitationId&&result.invitationId!==r.id)||(r.stopCheck&&r.stopCheck.invitationId!==r.id))throw Error('Check the original invitation ID before recording a provider result.');
 if(event&&(Date.parse(event)<Date.parse(r.submittedAt||r.createdAt)||Date.parse(event)>Date.parse(time)))throw Error('Check the provider event time against the invitation and entry time.');
 if(Date.parse(time)<Date.parse(r.createdAt))throw Error('The provider outcome cannot precede the queued request.');
 if(!REVIEW_RESULTS.includes(value))throw Error('Choose submitted, unknown or failed. Delivery cannot be simulated as confirmed.');
 if(value==='submitted'&&submitted(r))return r;
 if(r.resultAt&&Date.parse(time)<Date.parse(r.resultAt))throw Error('A newer submission result is already recorded.');
 if(!['Queued locally','Submission outcome unknown'].includes(r.status))throw Error('This invitation cannot be submitted or reconciled from its current state.');
 if(r.status==='Queued locally'){
  const issue=refreshReviewHold(db,r,t,time);if(r.status==='Skipped')throw Error('The demo send cutoff passed. This request was skipped.');if(issue)throw Error(issue);
  if(db.v7.reviews.some(x=>x.id!==r.id&&x.targetKey===r.targetKey&&reserved(x)))throw Error('A review request already exists for this target.');
  const fresh=basics(db,t,u,r.type,time);if(fresh.scope!==r.scope)throw Error('The customer, store or linked product changed. Cancel this local invitation and prepare it again.');
 }
 r.status=value==='submitted'?(r.type==='store'?'Invitation recorded (demo)':'Submitted to Judge.me (demo)'):value==='unknown'?'Submission outcome unknown':'Failed';
 // An unknown submission can be confirmed after opt-out. Keep the first check and issue a new task when coverage is uncertain.
 if(value==='submitted'&&r.stopCheck?.status==='Confirmed'&&(!event||!validDate(r.stopCheck.checkedAt)||Date.parse(event)>=Date.parse(r.stopCheck.checkedAt))){
  (r.previousStopChecks??=[]).push(structuredClone(r.stopCheck));delete r.stopCheck;
  beginStopCheck(db,r,u,time);
  log(db,t,u,r,'Later acceptance needs a fresh provider check. Previous stop evidence retained.',time);
 }
 r.providerResultAt=event;r.resultAt=time;r.vendorCheckRequired=stopPending(r)||value==='unknown'||value==='submitted'&&!terminal(t);r.deliveryStatus='Delivery not confirmed — demonstration only';
 if(value!=='failed')r.submittedAt??=time;
 log(db,t,u,r,value==='submitted'?(r.type==='store'?'Demo store invitation recorded. The real Judge.me store-review link still needs setup; no email was sent.':'Demo product request accepted. No Judge.me API was called and delivery is not confirmed.'):value==='unknown'?'Submission outcome unknown (demo). Check the provider before retrying; another request is blocked.':'Simulated confirmed submission failure. No email was sent.',time);return r;
}
export function pauseReopenedReviews(db,at=new Date().toISOString()){
 const time=now(at),changed=[];
 for(const r of db.v7.reviews){const t=db.tickets.find(x=>x.id===r.ticketId),attention=replyNeedsReview(db,t);if(terminal(t)&&!attention){
   if(r.status==='Queued locally')refreshReviewHold(db,r,t,time);
   continue;
  }
  const reason=terminal(t)?'a customer reply needs review':'the ticket reopened';
  if(r.status==='Queued locally'){r.status=terminal(t)?'Paused for customer reply':'Paused after reopen';r.pauseReason=reason;r.pausedAt=time;log(db,t,null,r,`Local invitation paused because ${reason}. No provider cancellation is claimed.`,time);changed.push(r);}
  else if((submitted(r)||r.status==='Submission outcome unknown')&&!r.vendorCheckRequired&&r.stopCheck?.status!=='Confirmed'){r.vendorCheckRequired=true;log(db,t,null,r,`Review needed after submission (demo): ${reason}. Check the provider manually; no request was recalled.`,time);changed.push(r);}
 }
 return changed;
}
export function cancelLocalReview(db,reviewId,user,at=new Date().toISOString()){
 const time=now(at),{r,t,u}=get(db,reviewId,user);
 if(!['Queued locally','Paused after reopen','Paused for customer reply','Paused for purchase correction','Paused for customer preference'].includes(r.status))throw Error('Only an unsent local invitation can be cancelled here. Check Judge.me for a submitted or unknown request.');
 r.status='Cancelled locally';r.cancelledAt=time;log(db,t,u,r,'Unsent local invitation cancelled. No provider cancellation was attempted.',time);return r;
}
