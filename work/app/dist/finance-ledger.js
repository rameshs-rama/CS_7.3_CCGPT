// Manual authorisations and external-result records. Never sends money.
import {storeById} from './v7-config.js?v=v74-20261229-md1';
import {inspectionSatisfied} from './rma-waivers.js?v=v74-20261229-md1';
import {managerMayDecide,stamp} from './operations.js?v=v74-20261229-md1';
import {eligibleUser} from './workflow-access.js?v=v74-20261229-md1';
import {verifiedShopifyContext,normalizeShopifyOrderReference} from './shopify-v7.js?v=v74-20261229-md1';

// Approved internal rules. The fixture only records simulated external outcomes.
export const REFUND_ROUTES=['Standard','Inspected items only','Earlier entitlement','Discretionary early refund'];
const storeKey=(country,brand,order)=>JSON.stringify([country,brand,normalizeShopifyOrderReference(order)]);
// References are captured when work is opened. A mutable support ticket ID is never a payment identity.
function identity(db,row){
 const saved=row.orderSnapshot||row,t=ticketFor(db,row)||row,source=saved.sourceOrder;
 const norm=normalizeShopifyOrderReference(saved.orderReference??(saved.order||source?.orderName||t.order||(!t.shopifyLink?.invalidatedAt&&t.shopifyLink?.orderName)||''));
 return {store:source?.storeId||saved.storeId,sourceId:source?.orderId||saved.sourceOrderId||saved.orderId,
  key:norm?storeKey(saved.country||t.country,saved.brand||t.brand,norm):null};
}
export function samePayment(db,a,b){
 const l=identity(db,a),r=identity(db,b);
 if(l.store&&r.store&&l.store!==r.store)return false;
 if(l.sourceId&&r.sourceId&&l.sourceId!==r.sourceId)return false;
 return !!l.key&&l.key===r.key;
}
// The demo has one capture per market/brand/order, including manual records.
// A real connector must supply the immutable payment ID per capture.
function paymentIdentifier(db,row){return identity(db,row).key;}
function priorVerifiedPurchase(db,record){
 const purchases=db.tickets.filter(t=>t.shopifyLink&&samePayment(db,t,record))
   .map(t=>verifiedShopifyContext(db,t)).filter(c=>c.valid);
 if(!purchases.length)return null;
 return purchases[0].order;
}
// A manual reference may point at a purchase verified elsewhere. Never let
// a manual receipt replace that authority, including during a store outage.
function purchaseConflict(db,row){
 const t=ticketFor(db,row)||row;
 if(verifiedShopifyContext(db,t).valid)return '';
 const seen=db.tickets.some(other=>{
  const matches=link=>link?.orderId&&samePayment(db,row,{
   country:storeById(link.storeId)?.country||other.country,brand:other.brand,
   order:link.orderName||other.order,storeId:link.storeId,sourceOrderId:link.orderId
  });
  return matches(other.shopifyLink)||other.shopifyHistory?.some(event=>matches(event.before)||matches(event.after));
 });
 const bound=sourceForRefund(db,row)||row.authorization?.sourceEvidence?.source?.orderId||
  db.refunds?.some(x=>x.sourceOrder&&samePayment(db,x,row));
 return seen||bound?'This payment matches a Shopify order. Verify the Shopify order, customer and item on this ticket before continuing. Finance evidence cannot replace the verified balance.':'';
}
function capturedBalance(db,d){
 const related=(db.refunds||[]).filter(r=>r.status!=='Rejected'&&samePayment(db,d,r));
 const order=(d.sourceOrderId&&db.v7?.orders?.find(o=>o.id===d.sourceOrderId&&o.storeId===d.storeId))||priorVerifiedPurchase(db,d);
 const sources=related.map(r=>refundSource(db,r)).filter(Boolean);
 const source=order?.paymentBalance||sources.find(s=>s.source==='Shopify demo')||sources[0];
 const prior=(db.disputes||[]).filter(x=>x.id!==d.id&&x.bankCredit&&samePayment(db,d,x));
 const currency=source?.currency||related[0]?.currency||prior[0]?.currency||'';
 const previous=cents(prior[0]?.capturedAmount||0);
 const ceiling=source?boundedTotal(cents(source.goods),cents(source.shipping)):previous;
 const reflected=new Set((source?.reflectedReferences||[]).map(s=>String(s).toLowerCase()));
 const claims=[...prior.map(x=>({amount:x.bankCredit,reference:x.externalReference})),
  ...related.flatMap(r=>(r.attempts||[]).filter(a=>a.result!=='Failed'&&!a.creditDisputeId))];
 const paid=claims.reduce((n,x)=>n+cents(x.amount),0);
 const pending=claims.filter(x=>!reflected.has(String(x.reference).toLowerCase())).reduce((n,x)=>n+cents(x.amount),0);
 return {currency,ceiling:ceiling/100,source,paid,pending,conflict:[...related,...prior,...sources].some(x=>x.currency&&x.currency!==currency)};
}
export function creditEvidence(db,d){
 const {currency,ceiling}=capturedBalance(db,d);
 return {currency,capturedAmount:ceiling||'',providerPaymentId:paymentIdentifier(db,d)};
}
export function validateCredit(db,d,amount,values){
 const providerPaymentId=paymentIdentifier(db,d);
 const {currency:expected,ceiling,source,paid,pending,conflict}=capturedBalance(db,d);
 const currency=String(values.currency||expected||'').trim().toUpperCase();
 if(!providerPaymentId||!d.externalReference)throw Error('Verify the original payment and provider reference before recording a credit.');
 if(conflict||!/^[A-Z]{3}$/.test(currency)||expected&&currency!==expected)throw Error('Currency differs from the original payment. Keep the hold until Finance reconciles the evidence.');
 const cap=cents(values.capturedAmount||ceiling),credit=cents(amount);
 if(!cap||ceiling&&cap!==cents(ceiling)||paid+credit>cap||source&&pending+credit>cents(source.remaining))throw Error('The bank credit and prior payments exceed or conflict with the verified captured amount. Keep this case open for Finance reconciliation.');
 return {providerPaymentId,currency,capturedAmount:cap/100};
}
function paymentCases(db,r){return (db.disputes||[]).filter(d=>samePayment(db,d,r));}
function refundRoute(db,t,q,values,at){
 const type=values.route||'Standard';
 if(!REFUND_ROUTES.includes(type))throw Error('Select a valid payment route.');
 const route={type,market:t.country};
 const ctx=verifiedShopifyContext(db,t);
 if(ctx.valid){
  const items=type==='Inspected items only'?db.returns?.find(x=>x.requestId===q?.id)?.items?.filter(i=>i.lineId===values.lineId):q?.itemLines;
  if(items?.length)route.lines=items.map(i=>{
   const options=ctx.order.lines.filter(l=>l.eligible&&l.portalProductId===i.productId&&l.brand===t.brand);
   if(options.length!==1)throw Error('Match this refund to one verified purchase line for each returned SKU.');
   const line=options[0],quantity=Number(type==='Inspected items only'?values.quantity:i.expected);
   if(!Number.isSafeInteger(quantity)||quantity<1||quantity>line.quantity)throw Error('Check the quantity against the verified purchase line.');
   return {lineId:line.id,productId:i.productId,quantity};
  });
  else route.lines=[{lineId:ctx.line.id,productId:ctx.line.portalProductId,quantity:ctx.line.quantity}];
 }
 if(type==='Standard')return route;
 const replacement=q?.kind==='Replacement'&&q.itemLines?.length;
 if(q?.kind!=='Return'&&!(type==='Discretionary early refund'&&(replacement||q?.kind==='Cancellation')))throw Error('Select an approved return for this payment route.');
 if(q.kind==='Cancellation'&&q.stop==='Already dispatched')throw Error('Cancellation is no longer possible. Review the alternative return before requesting payment.');
 const ret=db.returns?.find(x=>x.requestId===q.id);
 if(type==='Inspected items only'){
  const line=ret?.items?.find(i=>i.lineId===values.lineId);
  const qty=Number(values.quantity);
  if(!line||!Number.isInteger(qty)||qty<1||qty>line.received||!inspectionSatisfied(ret)||ret.hold||ret.dateChecks?.some(c=>c.status==='Pending'))throw Error('Select a physically received and inspected quantity.');
  return {...route,lineId:line.lineId,item:line.name,quantity:qty,receiptId:ret.id,productId:line.productId};
 }
 const routeProof=text(values.routeProof,'Record eligible items and quantities, supporting proof and the reason for early release.');
 if(type==='Discretionary early refund')return {...route,routeProof};
 const basis=text(values.basis,'Choose a verified basis for the earlier entitlement.');
 if(!['Verified dispatch proof','Verified receipt','Merchant collection','Other verified obligation'].includes(basis)||!values.dueBy||!Number.isFinite(Date.parse(stamp(values.dueBy))))throw Error('Select the verified basis and applicable customer deadline. A label alone is not dispatch proof.');
 const dueBy=stamp(values.dueBy);
 return {...route,routeProof,basis,dueBy};
}
export function refundSource(db,r){
 const t=ticketFor(db,r),ctx=verifiedShopifyContext(db,t),entry=ledger(db,r);
 const prior=ctx.valid?null:priorVerifiedPurchase(db,r);
 const o=ctx.valid?ctx.order:(prior&&t?.customerId===prior.customer?.portalCustomerId?prior:null);
 const auto=o?.paymentBalance;
 if(auto)return {...auto,source:'Shopify demo',orderId:o.id,updatedAt:o.lastCheckedAt,blocked:!!o.refunded||['Refunded','Voided','Unpaid'].includes(o.paymentStatus)};
 if(entry?.manualBalance)return entry.manualBalance;
 return null;
}
export function verifyRefundSource(db,r,user,{goods,shipping,proof,at,baseVersion}){
 const u=actor(db,user),t=writable(db,r),l=ledger(db,r);
 if(!db.refunds.includes(r)||!l||!granted(db,u,'finance',t))throw Error('Finance permission in this market is required.');
 const known=purchaseConflict(db,r);if(known)throw Error(known);
 if(r.status!=='Pending decision'||r.final||u.id===r.approverId||refundSource(db,r)?.source==='Shopify demo')throw Error('Open a pending allocation that needs a manual balance check.');
 if(baseVersion!==undefined&&r.version!==baseVersion)throw Error('Refund changed. Reopen the latest record.');
 const issue=refundScopeIssue(db,r);if(issue)throw Error(issue);
 const g=cents(goods),s=cents(shipping),limit=boundedTotal(g,s);
 if(!limit)throw Error('Verify a positive payment ceiling from the original receipt.');
 const reference=text(proof,'Record the payment reference and prior refund evidence.');
 const credits=paymentCases(db,r).filter(d=>d.bankCredit);
 if(credits.some(d=>d.currency!==r.currency||cents(d.capturedAmount||0)!==limit))throw Error('Reconcile this payment against the currency and original captured amount on the bank credit before continuing.');
 const source={source:'Finance evidence',goods:g/100,shipping:s/100,remaining:limit/100,proof:reference,actorId:u.id,actor:u.name,at,currency:r.currency};
 // Stage the proof on the proposal. A rejection must not alter a prior approved ceiling.
 r.proposedBalance=source;
 audit(r,u,at,'Finance verified the source ceiling',{evidence:reference,balance:source});
 return r;
}
function currentSource(db,r){const src=refundSource(db,r);return src?.source==='Shopify demo'?src:r.proposedBalance||src;}
function exceedsLineLimits(db,rows,source){
 if(source.source!=='Shopify demo')return false;
 const order=db.v7?.orders?.find(o=>o.id===source.orderId);
 const remaining=new Map((source.lineLimits||[]).map(x=>[x.lineId,cents(x.amount)]));
 if(!order||remaining.size!==(source.lineLimits||[]).length)return true;
 // Narrow allocations reserve first. Later promises can only consume unused, in-scope goods.
 const allocations=rows.map(x=>{
  const t=ticketFor(db,x),link=t?.shopifyLink;
  const product=link?.portalProductId||t?.productId;
  const matching=order.lines.filter(l=>l.portalProductId===product&&l.eligible);
  const lineId=link?.lineId||(matching.length===1?matching[0].id:null);
  return {amount:cents(x.goods),items:x.release?.lines||[{lineId,productId:product}]};
 }).sort((a,b)=>a.items.length-b.items.length);
 for(const {amount,items} of allocations){
  let due=amount;
  for(const item of items){
   if(!due)break;
   const sourceLines=order.lines.filter(l=>l.id===item.lineId&&l.portalProductId===item.productId);
   if(sourceLines.length!==1||!remaining.has(item.lineId))return true;
   const purchased=sourceLines[0].quantity,qty=item.quantity??purchased;
   if(!Number.isSafeInteger(qty)||!Number.isSafeInteger(purchased)||qty<1||qty>purchased)return true;
   const cap=cents(source.lineLimits.find(x=>x.lineId===item.lineId).amount);
   const applied=Math.min(due,remaining.get(item.lineId),Math.floor(cap*qty/purchased));
   remaining.set(item.lineId,remaining.get(item.lineId)-applied);due-=applied;
  }
  if(due)return true;
 }
 return false;
}
function otherServiceHold(db,r){
 const t=ticketFor(db,r);
 // A shipping-only correction has independent amount evidence and its own manager approval.
 if(!cents(r.goods)&&cents(r.shipping)&&r.reason&&r.evidence&&!r.requestId)return '';
 const cancellation=db.requests?.find(q=>q.kind==='Cancellation'&&q.id!==r.requestId&&q.status==='Approved'&&q.final&&!q.supersededBy&&
  samePayment(db,q,r)&&!(q.stop==='Stopped before dispatch'&&q.cancel==='Confirmed cancelled')&&
  !(r.requestId&&q.execution?.alternativeRequestId===r.requestId));
 if(cancellation)return 'Refund on hold. Review cancellation '+cancellation.id+'. Link its approved request or the alternative return before payment.';
 const selected=r.release?.lines?.map(item=>item.productId)||[r.release?.productId||t?.shopifyLink?.portalProductId].filter(Boolean);
 const other=db.requests?.find(q=>{
  if(q.id===r.requestId||q.status==='Rejected'||!['Return','Replacement'].includes(q.kind)||q.kind==='Replacement'&&!q.itemLines?.length||!samePayment(db,q,r))return false;
  if(q.supersededBy&&db.requests.some(x=>x.id===q.supersededBy&&x.status==='Approved'))return false;
  const ret=db.returns?.find(x=>x.requestId===q.id),lines=ret?.items||q.itemLines||[];
  if(!lines.length)return true;
  return lines.some(i=>(!selected.length||!i.productId||selected.includes(i.productId))&&
   (!ret||ret.hold||!inspectionSatisfied(ret)||ret.dateChecks?.some(c=>c.status==='Pending')||i.received<i.expected));
 });
 return other?'Refund on hold. Check the outstanding return '+other.id+' on '+other.ticketId+'. Use its linked refund or seek an independent early release on that request.':'';
}
export function refundLimit(db,r){
 const source=currentSource(db,r);if(!source)return null;
 const rows=db.refunds.filter(x=>x.status!=='Rejected'&&(x.ledgerId===r.ledgerId||samePayment(db,x,r)));
 const attempts=rows.flatMap(x=>x.attempts||[]).filter(x=>x.result!=='Failed');
 const included=new Set((source.reflectedReferences||[]).map(x=>String(x).toLowerCase()));
 const sum=vals=>vals.reduce((n,x)=>n+x,0);
 const goods=sum(rows.map(x=>cents(x.goods))),shipping=sum(rows.map(x=>cents(x.shipping)));
 const committed=sum(attempts.map(a=>cents(a.amount)));
 const pending=sum(attempts.filter(a=>!a.creditDisputeId&&(!a.reference||!included.has(a.reference.toLowerCase()))).map(a=>cents(a.amount)));
 const creditRecords=paymentCases(db,r).filter(d=>d.bankCredit);
 const credited=sum(creditRecords.filter(d=>!included.has(String(d.externalReference).toLowerCase())).map(d=>cents(d.bankCredit)));
 const original=boundedTotal(cents(source.goods),cents(source.shipping));
 const unallocated=sum(openBankCredits(db,r).map(entry=>cents(entry.available)));const available=Math.max(0,Math.min(original-committed-unallocated,cents(source.remaining)-pending-credited));
 const other=sum(rows.filter(x=>x!==r).map(x=>cents(refundBalance(x).available)));
 const excess=exceedsLineLimits(db,rows,source);
 const sourceConflict=creditRecords.some(d=>d.currency!==r.currency||d.providerPaymentId!==paymentIdentifier(db,r)||cents(d.capturedAmount||0)!==original);
 const issue=sourceConflict?'Reconcile the original payment, currency and captured amount with all prior credits.':excess?'The selected item exceeds its verified discounted payment limit.':source.blocked||source.currency!==r.currency?'This payment is unavailable or has a different currency.':goods>cents(source.goods)||shipping>cents(source.shipping)||goods+shipping-committed>available?'The allocations exceed the verified remaining balance, discounted goods or eligible shipping. Review prior credits and reservations.':'';
 return {source,issue:purchaseConflict(db,r)||issue,remaining:available/100,otherAuthorisations:other/100,available:Math.max(0,available-other)/100};
}
function verifyLimit(db,r,u,checkedBalance){
 const known=purchaseConflict(db,r);if(known)throw Error(known);
 const limit=refundLimit(db,r);
 if(!limit)throw Error('Finance must verify the original payment and previous refunds before a manager can approve.');
 const conflict=otherServiceHold(db,r);if(conflict)throw Error(conflict);
 const q=db.requests?.find(x=>x.id===r.requestId);
 if(q?.kind==='Cancellation'&&(q.stop==='Already dispatched'||q.execution?.outcome==='Not possible after dispatch'))throw Error('Cancellation is no longer possible. Use a linked alternative return for this refund.');
 if(limit.issue){
  const existingCredit=openBankCredits(db,r).reduce((n,c)=>n+cents(c.available),0);
  if(!existingCredit||!limit.issue.startsWith('The allocations exceed')||limit.source.currency!==r.currency||cents(r.goods)>cents(limit.source.goods)||cents(r.shipping)>cents(limit.source.shipping)||cents(refundBalance(r).available)>cents(limit.available)+existingCredit)throw Error(limit.issue);
 }
 if(limit.source.source==='Finance evidence'&&(limit.source.actorId===u.id||!checkedBalance))throw Error('A different manager must confirm the Finance evidence and remaining balance.');
 return limit;
}
// Bank reimbursement is a settlement record, never a merchant-initiated refund.
export function openBankCredits(db,r){
 const source=currentSource(db,r);
 if(!source||source.blocked||source.currency!==r.currency)return [];
 const original=boundedTotal(cents(source.goods),cents(source.shipping));
 return paymentCases(db,r).filter(d=>cents(d.capturedAmount||0)===original&&d.status==='Provider confirmed closed'&&d.settlement==='Customer credited'&&d.currency===r.currency&&d.providerPaymentId===paymentIdentifier(db,r)&&d.capturedAmount>=d.bankCredit).map(d=>{
  const used=db.refunds.flatMap(x=>x.attempts||[]).filter(a=>a.creditDisputeId===d.id).reduce((n,a)=>n+cents(a.amount),0);
  return {id:d.id,reference:d.externalReference,available:Math.max(0,cents(d.bankCredit)-used)/100};
 }).filter(x=>x.available>0);
}
export function applyBankCredit(db,r,user,{disputeId,amount,proof,at}){
 const u=actor(db,user),t=writable(db,r);
 if(!granted(db,u,'finance',t)||!db.refunds.includes(r))throw Error('Finance permission in this market is required.');
 if(pendingPaymentCheck(db,r))throw Error('Verify the reported payment dispute before allocating a bank credit.');
 if(!r.final||r.status!=='Approved'||r.authorization?.scope!==refundScope(r)||refundScopeIssue(db,r))throw Error('Review the approved allocation and order before applying an existing credit.');
 const conflict=otherServiceHold(db,r);if(conflict)throw Error(conflict);
 const limit=refundLimit(db,r);
 if(!limit||limit.source.currency!==r.currency||limit.issue&&!limit.issue.startsWith('The allocations exceed'))throw Error('Recheck the purchase and authorised goods before allocating a bank credit.');
 const entry=openBankCredits(db,r).find(x=>x.id===disputeId),due=refundBalance(r);
 const n=cents(amount),verified=text(proof,'Verify the original payment and amount credited by the bank.');
 if(!entry||n<=0||n>cents(entry.available)||n>cents(due.available)||refundOrderBalance(db,r).reserved)throw Error('Reconcile pending attempts and choose only the verified outstanding credit.');
 const id='CREDIT-'+(++db.next);
 const a={id,creditDisputeId:disputeId,amount:n/100,result:'Succeeded',reference:id,proof:verified,refundId:r.id,ledgerId:r.ledgerId,authorisedScope:r.authorization.scope,recordedBy:u.name,actorId:u.id,at,history:[{action:'Existing bank credit allocated',at,actor:u.name,disputeId,proof:verified}]};
 r.attempts.push(a);r.attempt=a;r.paid=refundBalance(r).paid;audit(r,u,at,'Existing bank credit applied without payment',{disputeId,amount:a.amount,proof:verified});
 return a;
}

// A complaint is a temporary hold only. A confirmed dispute uses the normal
// ledger controls. Without a verified order, hold the same customer's plausible
// matches in this market until Finance identifies the original payment.
export function pendingPaymentCheck(db,r){
 const ticket=ticketFor(db,r)||r;
 return (db.tasks||[]).find(task=>{
  if(task.status!=='open'||task.step!=='verify-payment'||!task.paymentReview)return false;
  const p=task.paymentReview;
  if(p.ticketIds.includes(ticket.id)||samePayment(db,p,r))return true;
  return p.ticketIds.some(id=>{
   const linked=db.tickets.find(x=>x.id===id);
   return !!linked&&(samePayment(db,linked,r)||!identity(db,linked).key&&ticket.customerId&&linked.customerId===ticket.customerId&&linked.country===ticket.country&&linked.brand===ticket.brand);
  });
 });
}
export function paymentHold(db,r){
 const pending=pendingPaymentCheck(db,r);if(pending)return 'Refund on hold. Finance must verify the reported payment dispute in '+pending.id+' before any further credit.';
 const known=purchaseConflict(db,r);if(known)return known;
 const crossTicket=otherServiceHold(db,r);if(crossTicket)return crossTicket;
 const conflict=paymentCases(db,r).find(d=>d.status!=='Provider confirmed closed'||!d.settlement||d.bankCredit&&(d.currency!==r.currency||d.providerPaymentId!==paymentIdentifier(db,r)||!(d.capturedAmount>=d.bankCredit)));
 if(conflict)return 'Refund on hold. Finance must reconcile '+(conflict.kind||'dispute')+' '+conflict.id+' with the original payment. Keep the bank deadline and customer updates active.';
 if(openBankCredits(db,r).length)return 'A bank credit is available. Check it against outstanding obligations before recording a separate refund.';
 const limit=refundLimit(db,r);
 if(!limit)return 'Finance payment evidence is missing.';
 if(limit.issue)return limit.issue;
 const q=db.requests.find(q=>q.id===r.requestId);
 if(!q&&db.requests.some(x=>x.kind==='Return'&&x.ticketId===r.ticketId&&!x.supersededBy&&x.status!=='Rejected'&&x.refundTreatment!=='No refund due'))return 'Link the applicable approved return to this allocation before releasing payment.';
 if(q?.kind==='Cancellation'){
  if(q.stop==='Already dispatched'||q.execution?.outcome==='Not possible after dispatch')return 'Cancellation is no longer possible. Check the linked alternative return before payment.';
  if(q.stop!=='Stopped before dispatch'||q.cancel!=='Confirmed cancelled'){
   if(r.release?.type!=='Discretionary early refund'||!r.release.routeProof?.trim()||!r.authorization?.earlyApproved||r.authorization.actorId===r.requesterId)return 'Confirm the warehouse stop and order cancellation before payment or request an independent early release decision.';
  }
 }
 if(q?.kind==='Return'||q?.kind==='Replacement'&&q.condition!=='Replace without a return'){
  const ret=db.returns?.find(x=>x.requestId===q.id);
  const route=r.release||{type:'Standard'};
  if(['Earlier entitlement','Discretionary early refund'].includes(route.type)){
   if(!r.authorization?.earlyApproved||r.authorization.actorId===r.requesterId)return 'A separate independent early release decision is required.';
  }else{
   if(!ret||!ret.items?.length||ret.hold||ret.dateChecks?.some(c=>c.status==='Pending')||!inspectionSatisfied(ret))return 'Wait for a matched receipt and acceptable warehouse inspection or request an independent earlier release decision.';
   if(route.type==='Inspected items only'){
    const line=ret.items.find(i=>i.lineId===route.lineId&&i.productId===route.productId);
    if(ret.id!==route.receiptId||!line||line.received<route.quantity)return 'Recheck the approved inspected quantity.';
   }else if(ret.items.some(i=>i.received<i.expected))return 'Physical quantities still missing. A return waiver alone cannot release funds. Complete receipt or request an independent earlier release decision.';
  }
 }
 return '';
}
function providerEventTime(values,a,db,r){
 const recorded=Date.parse(stamp(values.at)),time=stamp(values.occurredAt||values.at),actual=Date.parse(time);
 const start=a?.occurredAt?Date.parse(a.occurredAt):a?.at?Date.parse(a.at):null;
 if(!Number.isFinite(actual)||!Number.isFinite(recorded)||actual>recorded||start!==null&&(!Number.isFinite(start)||actual<start))throw Error('Record the actual confirmation time between the original attempt and now. Leave blank for now.');
 if(!a){
  const purchase=verifiedShopifyContext(db,ticketFor(db,r)).order;
  const min=[r.authorization?.at,purchase?.createdAt].filter(Boolean).map(dt=>Date.parse(stamp(dt)));
  if(!r.authorization?.at||(purchase&&!purchase.createdAt)||min.some(dt=>!Number.isFinite(dt)||actual<dt))throw Error('A new provider event cannot predate the purchase or manager approval. Check the time or refer older evidence to Finance for reconciliation.');
 }
 return time;
}
function captureExternalEvidence(db,r,a,user,values){
 const u=actor(db,user),t=writable(db,r),src=r.sourceOrder;
 if(!granted(db,u,'finance',t)||!db.refunds.includes(r)||!src||t.shopifyLink?.orderId!==src.orderId||t.shopifyLink?.storeId!==src.storeId||t.customerId!==r.customerId||t.brand!==r.brand||t.shopifyLink.invalidatedAt||r.authorization?.scope!==refundScope(r))throw Error('Finance must check the original payment identity and source.');
 if(!['Pending','Outcome unknown'].includes(a.result)||!REFUND_RESULTS.includes(values.result)||!a.reference||values.reference&&values.reference!==a.reference||values.amount!=null&&cents(values.amount)!==cents(a.amount))throw Error('Use the pending attempt, its original reference and exact amount.');
 const proof=text(values.proof,'Record the confirmation evidence.');
 const time=providerEventTime(values,a,db,r);
 const entry={reference:a.reference,amount:a.amount,currency:r.currency,reportedResult:values.result,occurredAt:time,proof,recordedAt:values.at,actorId:u.id,actor:u.name};
 (a.reconciliationEvidence??=[]).push(entry);a.awaitingVerification=true;
 audit(r,u,values.at,'Evidence received - awaiting verification',entry);
 return a;
}

export const REFUND_RESULTS=['Outcome unknown','Pending','Succeeded','Failed'];
const text=(v,m)=>{const s=String(v??'').trim();if(!s)throw Error(m);return s;};
const copy=v=>structuredClone(v);
export function cents(value){const s=String(value??'').trim();if(!/^\d+(?:\.\d{1,2})?$/.test(s))throw Error('Use a non-negative amount with no more than two decimal places.');const n=Math.round(Number(s)*100);if(!Number.isSafeInteger(n)||n>10000000000)throw Error('Enter a valid amount.');return n;}
const actor=(db,u)=>{const current=db.users.find(x=>x.id===u?.id);if(!current||current.status!=='Active')throw Error('An active current user is required.');return current;};
const granted=(db,u,g,t)=>eligibleUser(db,u,g,t);
const ticketFor=(db,r)=>db.tickets.find(t=>t.id===r.ticketId);
const writable=(db,r)=>{const t=ticketFor(db,r);if(!t||['Closed','Resolved'].includes(t.status))throw Error('Reopen the ticket before recording a new finance action.');return t;};
const work=(db,u,t)=>{if(!granted(db,u,'work',t)&&!granted(db,u,'finance',t))throw Error('CS or Finance permission within this ticket market is required.');};
const audit=(r,u,at,action,detail={})=>{r.version=(r.version||1)+1;r.history.push({at,actorId:u.id,actor:u.name,action,...copy(detail)});};
const MAX_CENTS=10000000000;
const boundedTotal=(...amounts)=>{const n=amounts.reduce((sum,value)=>sum+value,0);if(!Number.isSafeInteger(n)||n>MAX_CENTS)throw Error('The combined refund or shared order total exceeds the supported amount.');return n;};
const legacyOrderKey=(db,t)=>JSON.stringify([t.customerId,t.brand,t.country||ticketFor(db,t)?.country||'',normalizeShopifyOrderReference(t.order)]);
const sourceKey=s=>JSON.stringify(['shopify',s.storeId,s.orderId]);
const sourceSnapshot=c=>({storeId:c.store.id,orderId:c.order.id,orderName:c.order.name,currency:c.order.currency,country:c.store.country,sourceVersion:c.order.version});
const sourceForRefund=(db,r)=>r.sourceOrder||ledger(db,r)?.sourceOrder||null;
export function refundOrderContext(db,t){const c=verifiedShopifyContext(db,t);return {order:c.valid?c.order.name:String(t.order||'').trim(),currency:c.valid?c.order.currency:'',verified:c.valid,issue:t.shopifyLink&&!c.valid?c.reason:'',source:c.valid?sourceSnapshot(c):null};}
function orderKey(db,r){
 const saved=sourceForRefund(db,r);if(saved)return sourceKey(saved);
 const t=r.ticketId?ticketFor(db,r):r,c=verifiedShopifyContext(db,t);
 if(c.valid&&(!r.ticketId||legacyOrderKey(db,r)===legacyOrderKey(db,t)))return sourceKey(sourceSnapshot(c));
 return legacyOrderKey(db,r);
}
const members=(db,r)=>db.refunds.filter(x=>x.ledgerId===r.ledgerId&&x.status!=='Rejected');
const ledger=(db,r)=>db.refundLedgers?.find(x=>x.id===r.ledgerId);
export const refundScope=r=>JSON.stringify({release:r.release||null,ticketId:r.ticketId,customerId:r.customerId,brand:r.brand,order:r.order,sourceOrder:r.sourceOrder||null,requestId:r.requestId||'',requestRevision:r.requestRevision||null,currency:r.currency,goods:cents(r.goods),shipping:cents(r.shipping),ledgerId:r.ledgerId||'',proposedOrderCap:r.proposedOrderCap??null});
export const refundDecisionToken=r=>JSON.stringify([r.version||1,r.revision,r.status,r.requestedScope,r.ledgerBaseVersion]);
export function refundBalance(r){const total=cents(r.goods)+cents(r.shipping),paid=(r.attempts||[]).filter(a=>a.result==='Succeeded').reduce((s,a)=>s+cents(a.amount),0),reserved=(r.attempts||[]).filter(a=>['Pending','Outcome unknown'].includes(a.result)).reduce((s,a)=>s+cents(a.amount),0);return {total:total/100,paid:paid/100,reserved:reserved/100,available:Math.max(0,total-paid-reserved)/100};}
export function refundOrderBalance(db,r){const l=ledger(db,r),rows=members(db,r);const paid=rows.reduce((s,x)=>s+cents(refundBalance(x).paid),0),reserved=rows.reduce((s,x)=>s+cents(refundBalance(x).reserved),0);return {total:l?.cap??refundBalance(r).total,paid:paid/100,reserved:reserved/100,available:Math.max(0,cents(l?.cap??refundBalance(r).total)-paid-reserved)/100,allocations:rows.length,version:l?.version||1};}
export function findOrderRefund(db,t){return db.refunds.find(r=>r.status!=='Rejected'&&(orderKey(db,r)===orderKey(db,t)||legacyOrderKey(db,r)===legacyOrderKey(db,t)));}
export function refundExportRows(db,rows=db.refunds){return rows.map(r=>({...copy(r),sharedOrderBalance:refundOrderBalance(db,r),orderLedger:copy(ledger(db,r)||null)}));}
function identityIssue(db,r){
 const t=ticketFor(db,r);if(!t||t.customerId!==r.customerId||t.brand!==r.brand)return 'The ticket customer, brand or order changed. Review the refund scope before proceeding.';
 // A shared order key groups allocations. It must never rewrite the purchase
 // verification that was in force for a different ticket's authorisation.
 const c=refundOrderContext(db,t),saved=r.sourceOrder,shared=ledger(db,r)?.sourceOrder;
 if(shared&&c.source&&sourceKey(shared)!==sourceKey(c.source))return 'The verified source order differs from this shared ledger. Review the order before proceeding.';
 if(c.issue)return 'The verified order link changed or is no longer current. Reverify it before a new finance action.';
 if(saved&&(!c.source||sourceKey(c.source)!==sourceKey(saved)))return 'The verified source order changed. The original refund ledger and payment history remain unchanged.';
 if(!saved&&legacyOrderKey(db,r)!==legacyOrderKey(db,{...t,order:c.order}))return 'The ticket customer, brand or order changed. Review the refund scope before proceeding.';
 if(c.currency&&r.currency!==c.currency||saved&&r.currency!==saved.currency)return 'Use the verified Shopify order currency; the refund currency does not match its source.';
 return '';
}
export function refundScopeIssue(db,r){const issue=identityIssue(db,r);if(issue)return issue;if(r.requestId){const q=db.requests.find(x=>x.id===r.requestId);if(!q||q.ticketId!==r.ticketId||q.revision!==r.requestRevision||q.supersededBy||q.status!=='Approved'||!q.final)return 'The linked service approval is no longer current. Review its scope before proceeding.';}return '';}
function service(db,t,id){const q=id?db.requests.find(x=>x.id===id):null;if(id&&(!q||q.ticketId!==t.id||q.supersededBy||!q.final||q.status!=='Approved'))throw Error('Select a current approved service request for this ticket.');return q;}
function manager(db,u,t){return !!u&&granted(db,u,'read',t)&&managerMayDecide(u,t);}
function ledgerReady(db,r){if(members(db,r).some(x=>!x.final))throw Error('Finish the other refund decision for this order before continuing.');if(refundOrderBalance(db,r).reserved)throw Error('Reconcile pending or unknown attempts for this order before revising or adding an allocation.');}
function proposedCap(db,r,total){return boundedTotal(...members(db,r).filter(x=>x!==r).map(x=>boundedTotal(cents(x.goods),cents(x.shipping))),total)/100;}
function ledgerEvent(l,u,at,action,detail){l.history.push({at,actorId:u.id,actor:u.name,action,...copy(detail)});l.version++;}
export function initialiseFinance(db){
 db.refundLedgers ||= [];
 for(const r of db.refunds){if(r.ledgerId)continue;const t=ticketFor(db,r);if(!r.attempts){r.order=t?.order||'';r.customerId=t?.customerId;r.brand=t?.brand;r.requestId='';r.status='Approved';r.final=true;r.revision=1;r.requesterId='U2';r.history ||= [];r.attempts=[];if(r.paid)r.attempts.push({id:r.id+'-IMPORTED-PAID',amount:r.paid,result:'Succeeded',proof:'Imported verified paid balance from the synthetic source; earlier attempt details unavailable.',reference:'',imported:true});if(r.attempt)r.attempts.push(r.attempt);r.sourceHistoryIncomplete=true;}
  r.version ||= 1;r.ledgerId='LEDGER-'+r.id;const cap=refundBalance(r).total;r.proposedOrderCap=cap;r.ledgerBaseVersion=1;db.refundLedgers.push({id:r.ledgerId,key:orderKey(db,r),currency:r.currency,cap,version:1,history:[]});r.requestedScope=refundScope(r);r.authorization={scope:refundScope(r),actor:'Imported approved authorisation',actorId:null,at:null,note:'Imported sample authorisation; earlier decision history unavailable.'};
 }
}
export function requestRefund(db,user,{ticketId,requestId='',currency,goods,shipping,reason,evidence,approverId,ledgerId='',ledgerVersion,at,...routeValues}){
 const u=actor(db,user),t=writable(db,{ticketId});work(db,u,t);const context=refundOrderContext(db,t);if(context.issue)throw Error('Reverify the Shopify order link before requesting a refund.');
 const known=purchaseConflict(db,t);if(known)throw Error(known);
 const order=text(context.order,'Link and verify the customer order before requesting a refund.'),cur=text(currency,'Enter the order currency.').toUpperCase();if(!/^[A-Z]{3}$/.test(cur))throw Error('Use the three-letter order currency, for example GBP.');if(context.currency&&cur!==context.currency)throw Error('Use the verified Shopify order currency: '+context.currency+'.');
 const g=cents(goods),s=cents(shipping),total=boundedTotal(g,s);if(total<=0)throw Error('The requested refund must be greater than zero.');const existing=findOrderRefund(db,t);let l;
 if(existing){if(!ledgerId||ledgerId!==existing.ledgerId)throw Error('A refund authorisation already exists for this customer, brand and order. Open its shared order ledger to add a reviewed ticket allocation.');l=ledger(db,existing);if(!l||ledgerVersion!==l.version)throw Error('The order ledger changed. Refresh before adding an allocation.');if(existing.currency!==cur)throw Error('Use the existing order ledger currency.');if(l.sourceOrder&&context.source&&sourceKey(l.sourceOrder)!==sourceKey(context.source))throw Error('The verified order differs from the shared ledger. Review the order first.');if(members(db,existing).some(x=>x.ticketId===ticketId&&(!requestId||x.requestId===requestId)))throw Error('This ticket or service already has a refund allocation. Review its amount / service link; separate allocations require distinct approved service requests.');ledgerReady(db,existing);if(!requestId)throw Error('A further ticket allocation requires its own current approved service request.');}
 const paids=paymentCases(db,{ticketId:t.id,order,brand:t.brand,country:t.country}).filter(d=>d.bankCredit);
 if(paids.some(d=>d.currency!==cur))throw Error('Use the original payment currency. Finance must reconcile the prior bank credit first.');
 const q=service(db,t,requestId);if(!q&&db.requests.some(x=>x.kind==='Return'&&x.ticketId===t.id&&!x.supersededBy&&x.status!=='Rejected'&&x.refundTreatment!=='No refund due'))throw Error('Link the applicable approved return before requesting payment.');if(q&&db.refunds.some(r=>r.status!=='Rejected'&&r.requestId===q.id))throw Error('This approved service request already has a refund allocation.');
 const approver=db.users.find(x=>x.id===approverId);if(!manager(db,approver,t))throw Error('Select an eligible manager for this ticket market.');
 if(!db.users.some(x=>granted(db,x,'finance',t)))throw Error('Assign an eligible Finance owner first.');const note=text(reason,'Explain the refund request.'),proof=text(evidence,'Record evidence of the order amount and refund eligibility.');
 if(u.id===approver.id)throw Error('Assign a different authorised manager. Self-approval is not permitted.');const release=refundRoute(db,t,q,routeValues,at);
 const cap=l?proposedCap(db,{ledgerId:l.id},total):total/100;
 const id='RF-'+(++db.next);if(!l){l={id:'LEDGER-'+id,key:orderKey(db,t),sourceOrder:context.source,currency:cur,cap:0,version:1,history:[]};(db.refundLedgers ||= []).push(l);}else if(context.source&&!l.sourceOrder&&members(db,existing).every(x=>{
  const related=ticketFor(db,x),verified=related&&refundOrderContext(db,related).source;
  return verified&&sourceKey(verified)===sourceKey(context.source);
 })){l.sourceOrder=copy(context.source);l.key=sourceKey(context.source);ledgerEvent(l,u,at,'Verified source order bound to existing ledger',{sourceOrder:copy(context.source)});}
 const r={id,ticketId,order,release,sourceOrder:context.source,country:t.country,customerId:t.customerId,brand:t.brand,revision:1,version:1,ledgerId:l.id,ledgerBaseVersion:l.version,requestId:q?.id||'',requestRevision:q?.revision||null,currency:cur,goods:g/100,shipping:s/100,paid:0,status:'Pending decision',final:false,reason:note,evidence:proof,requesterId:u.id,approverId,requestedAt:at,attempts:[],history:[]};r.proposedOrderCap=cap;r.requestedScope=refundScope(r);audit(r,u,at,'Refund allocation requested',{scope:r.requestedScope,proposedOrderCap:r.proposedOrderCap,reason:note,evidence:proof});db.refunds.push(r);return r;
}
export function decideRefund(db,r,user,{decision,note,decisionToken,at,checkedBalance=false,earlyApproved=false}){
 const u=actor(db,user),t=writable(db,r);if(!manager(db,u,t))throw Error('An eligible Country Manager, Head of CS or Super Admin must decide this refund.');if(r.final||r.status!=='Pending decision')throw Error('Open the current undecided refund request.');
 if(r.requesterId===u.id)throw Error('A different authorised manager must decide this refund. Self-approval is not permitted.');
 if(decisionToken!==refundDecisionToken(r))throw Error('The displayed refund decision changed. Refresh and review its current revision, scope and amount.');
 if(!['Approve','Reject','Need information'].includes(decision))throw Error('Choose a valid decision.');const why=text(note,'Record a decision note or question.'),l=ledger(db,r);if(!l||l.version!==r.ledgerBaseVersion||refundScope(r)!==r.requestedScope)throw Error('The amount, order ledger or linked scope changed after submission. Refresh and review.');
 // A changed external service link must not prevent a manager rejecting or questioning a proposal.
 if(decision==='Approve'){const issue=refundScopeIssue(db,r);if(issue)throw Error(issue);if(cents(r.proposedOrderCap)!==cents(proposedCap(db,r,boundedTotal(cents(r.goods),cents(r.shipping)))))throw Error('The order allocations changed. Review the total again.');const nextGrant=refundBalance(r).paid===refundBalance(r).total?'work':'finance';if(!db.users.some(x=>eligibleUser(db,x,nextGrant,t)))throw Error('Assign an eligible '+(nextGrant==='finance'?'Finance':'CS')+' owner before approving this refund.');}
 if(decision==='Approve'){
  verifyLimit(db,r,u,checkedBalance);
  if(['Earlier entitlement','Discretionary early refund'].includes(r.release?.type)&&!earlyApproved)throw Error('Review the items, evidence and applicable deadline. Explicit approval for early payment is required.');
 }
 r.status={Approve:'Approved',Reject:'Rejected','Need information':'Need information'}[decision];r.final=decision!=='Need information';r.decisionNote=why;
 if(decision==='Reject'&&r.amendment){const proposed=refundScope(r),proposal={revision:r.revision,reason:r.reason,evidence:r.evidence,approverId:r.approverId,requesterId:r.requesterId,requestedAt:r.requestedAt,scope:proposed};
  Object.assign(r,r.amendment.before);r.status='Approved';r.final=true;audit(r,u,at,'Refund revision rejected; prior authorisation retained',{note:why,proposed,proposal});delete r.amendment;return r;}
 if(decision==='Approve'){
  // A newly verified second ticket cannot bind an existing manual ledger
  // while its proposal is pending or rejected.
  if(r.sourceOrder&&!l.sourceOrder){l.sourceOrder=copy(r.sourceOrder);l.key=sourceKey(r.sourceOrder);ledgerEvent(l,u,at,'Verified source order bound on approval',{sourceOrder:copy(r.sourceOrder)});}
  if(r.proposedBalance){if(refundSource(db,r)?.source!=='Shopify demo')l.manualBalance=copy(r.proposedBalance);delete r.proposedBalance;}
  r.authorization={scope:refundScope(r),sourceEvidence:copy(refundLimit(db,r)),earlyApproved:!!earlyApproved,checkedBalance:!!checkedBalance,actorId:u.id,actor:u.name,roles:[...u.roles],at,note:why};const before=l.cap;l.cap=r.proposedOrderCap;ledgerEvent(l,u,at,'Order cap and allocation approved',{refundId:r.id,before,cap:l.cap,scope:r.requestedScope});}
 audit(r,u,at,'Refund decision',{decision:r.status,note:why,scope:refundScope(r)});if(decision==='Approve')delete r.amendment;return r;
}
export function reviseRefund(db,r,user,{goods,shipping,requestId=r.requestId,reason,evidence,approverId,baseVersion,at,...routeValues}){
 const u=actor(db,user),t=writable(db,r);work(db,u,t);if(baseVersion!==undefined&&baseVersion!==r.version)throw Error('The refund changed. Refresh before submitting this revision.');if(r.status!=='Approved'||!r.final)throw Error('Finish the current decision before requesting a revision.');ledgerReady(db,r);const identity=identityIssue(db,r);if(identity)throw Error(identity);
 const known=purchaseConflict(db,r);if(known)throw Error(known);
 const q=service(db,t,requestId);if(r.requestId&&!q)throw Error('Select the current approved service revision; an existing service link cannot be removed.');if(q&&q.id!==r.requestId&&refundBalance(r).paid>0){
  // Only a successor of the same service can carry an existing payment.
  // A standalone payment may never be reassigned to a later unrelated promise.
  let prior=db.requests.find(x=>x.id===r.requestId&&x.ticketId===t.id);
  const seen=new Set();
  while(prior&&prior.id!==q.id&&!seen.has(prior.id)){
   seen.add(prior.id);
   prior=db.requests.find(x=>x.id===prior.supersededBy&&x.ticketId===t.id);
  }
  if(prior?.id!==q.id)throw Error('Keep verified payments on their original allocation. Request a separate refund for this service.');
 }
 if(q&&members(db,r).some(x=>x!==r&&x.requestId===q.id))throw Error('This service approval already has an allocation.');
 const release=refundRoute(db,t,q,routeValues,at);const b=refundBalance(r),g=cents(goods),s=cents(shipping),total=boundedTotal(g,s),cap=proposedCap(db,r,total);if(total<cents(b.paid)||total<=0)throw Error('The revised total cannot be below the amount already paid.');const recover=r.sourceHistoryIncomplete&&!currentSource(db,r)&&b.available>0&&r.attempts.some(a=>a.result==='Failed');if(!recover&&g===cents(r.goods)&&s===cents(r.shipping)&&(q?.id||'')===r.requestId&&(q?.revision||null)===(r.requestRevision||null)&&JSON.stringify(release)===JSON.stringify(r.release||{type:'Standard',market:t.country}))throw Error('Change the amount or select the current approved service revision.');
 const approver=db.users.find(x=>x.id===approverId);if(!manager(db,approver,t))throw Error('Select an eligible manager.');const note=text(reason,'Explain the refund revision.'),proof=text(evidence,'Record order and refund eligibility evidence.'),l=ledger(db,r);
 if(u.id===approver.id)throw Error('Select a different authorised manager. Self-approval is not permitted.');const before=Object.fromEntries(['release','proposedBalance','revision','goods','shipping','requestId','requestRevision','proposedOrderCap','authorization','requestedScope','reason','evidence','approverId','requesterId','requestedAt','decisionNote','ledgerBaseVersion'].map(key=>[key,r[key]]));
 const revision=1+r.history.reduce((highest,h)=>Math.max(highest,h.proposal?.revision||0),r.revision||1);
 r.amendment={before,at};Object.assign(r,{release,goods:g/100,shipping:s/100,requestId:q?.id||'',requestRevision:q?.revision||null,reason:note,evidence:proof,approverId,requesterId:u.id,requestedAt:at,decisionNote:'',revision,status:'Pending decision',final:false,ledgerBaseVersion:l.version});r.proposedOrderCap=cap;r.requestedScope=refundScope(r);audit(r,u,at,'Refund amount / scope revision requested',{before:r.amendment.before,scope:r.requestedScope,note,evidence:proof});return r;
}
export function answerRefund(db,r,user,{note,at}){const u=actor(db,user),t=writable(db,r);work(db,u,t);if(r.final||r.status!=='Need information')throw Error('This refund is not awaiting information.');const answer=text(note,'Provide the requested information.');r.status='Pending decision';audit(r,u,at,'Information supplied',{note:answer});}
function checkedAttempt(db,r,user,values,existing){
 const u=actor(db,user),t=writable(db,r);if(!granted(db,u,'finance',t))throw Error('Finance permission for this ticket market is required to record an external result.');if(r.status!=='Approved'||!r.final||r.authorization?.scope!==refundScope(r))throw Error('A manager must approve this exact amount and scope before an external attempt can be recorded.');
 // Reconciliation of an existing reserved attempt cannot change its identity or amount.
 const issue=existing?identityIssue(db,r):refundScopeIssue(db,r);if(issue)throw Error(issue);
 if(existing&&values.amount!=null&&cents(values.amount)!==cents(existing.amount))throw Error('Do not change the original amount.');
 if(existing?.awaitingVerification&&['Succeeded','Failed'].includes(values.result)&&existing.reconciliationEvidence?.some(e=>['Succeeded','Failed'].includes(e.reportedResult)&&e.reportedResult!==values.result)&&!values.conflictChecked)throw Error('Investigate contradictory results and confirm the final provider evidence before settlement.');
 const proof=text(values.proof,'Record meaningful verification evidence; spaces alone are not evidence.');if(!REFUND_RESULTS.includes(values.result))throw Error('Select a verified provider outcome.');const reference=String(values.reference||existing?.reference||'').trim();if(!existing&&!reference)throw Error('Record the external attempt reference so retries have distinct identities.');if(reference&&db.refunds.some(x=>(x.attempts||[]).some(a=>a!==existing&&a.reference?.toLowerCase()===reference.toLowerCase())))throw Error('This external attempt reference is already recorded. Update its existing attempt.');if(existing?.reference&&reference!==existing.reference)throw Error('The external attempt identity cannot change. Record another attempt only after this one is confirmed failed.');if(existing&&['Succeeded','Failed'].includes(existing.result))throw Error('This attempt has a final verified result and cannot be overwritten. Its history is retained.');
 const amount=existing?cents(existing.amount):cents(values.amount);if(amount<=0)throw Error('The external attempt amount must be greater than zero.');const rows=members(db,r),other=rows.flatMap(x=>x.attempts||[]).filter(a=>a!==existing);if(!existing&&other.some(a=>['Pending','Outcome unknown'].includes(a.result)))throw Error('Resolve the pending or unknown attempt for this order before recording another attempt.');if(!existing&&rows.some(x=>!x.final))throw Error('Finish the pending order allocation decision before recording another attempt.');
 const used=attempts=>attempts.filter(a=>['Succeeded','Pending','Outcome unknown'].includes(a.result)).reduce((s,a)=>s+cents(a.amount),0);if(used(r.attempts.filter(a=>a!==existing))+amount>cents(r.goods)+cents(r.shipping)||used(other)+amount>cents(ledger(db,r)?.cap??0))throw Error('This attempt exceeds the remaining authorised amount or shared order cap. No additional refund may be recorded.');if(!existing){const hold=paymentHold(db,r);if(hold)throw Error(hold);const limit=refundLimit(db,r);if(amount>cents(limit.available))throw Error('Payment exceeds the available source balance after reserved funds.');}
 return {amount:amount/100,result:values.result,reference,proof,occurredAt:providerEventTime(values,existing,db,r),recordedAt:values.at};
}
export function recordRefundAttempt(db,r,user,values){const u=actor(db,user),v=checkedAttempt(db,r,u,values),a={id:'ATT-'+(++db.next),...v,refundId:r.id,ledgerId:r.ledgerId,authorisedScope:r.authorization.scope,recordedBy:u.name,actorId:u.id,at:values.at,history:[]};a.history.push({at:values.at,actorId:u.id,actor:u.name,...v});r.attempts.push(a);r.attempt=a;r.paid=refundBalance(r).paid;audit(r,u,values.at,'External attempt recorded',{attemptId:a.id,...v});return a;}
export function updateRefundAttempt(db,r,a,user,values){const u=actor(db,user);if(!r.attempts.includes(a))throw Error('Open an attempt belonging to this refund.');if(db.v7?.shops?.some(s=>s.id===r.sourceOrder?.storeId&&s.status==='Unavailable'))return captureExternalEvidence(db,r,a,u,values);const v=checkedAttempt(db,r,u,values,a),before={result:a.result,reference:a.reference,proof:a.proof};a.history ||= [];a.history.push({at:values.at,actorId:u.id,actor:u.name,before,...v});Object.assign(a,v,{awaitingVerification:false});r.attempt=a;r.paid=refundBalance(r).paid;audit(r,u,values.at,'External result verified',{attemptId:a.id,before,...v});return a;}
export function refundRequirementIssue(db,r,treatment=r.refundTreatment){
 if(!['No refund due','Refund required'].includes(treatment))return 'Review refund eligibility and select No refund due or Refund required.';
 if(treatment==='No refund due')return '';
 const t=ticketFor(db,r);
 // A too-late cancellation can point to its one explicitly selected return.
 // Otherwise only this exact approved request and revision can cover the promise.
 const alternative=r.kind==='Cancellation'&&r.execution?.alternativeRequestId
  ?db.requests.find(q=>q.id===r.execution.alternativeRequestId&&q.ticketId===r.ticketId&&q.kind==='Return'&&q.status==='Approved'&&q.final&&!q.supersededBy):null;
 const matched=!!t&&db.refunds.some(f=>f.ticketId===t.id&&f.status!=='Rejected'&&f.requestId&&
  (orderKey(db,f)===orderKey(db,t)||!f.sourceOrder&&legacyOrderKey(db,f)===legacyOrderKey(db,t))&&
  [r,alternative].some(q=>q&&f.requestId===q.id&&f.requestRevision===q.revision));
 return matched?'':'Create a linked refund authorisation for the promised refund before confirming this remedy. Select this approved request in Logistics > Refunds.';
}
export function refundResolutionIssue(db,id){for(const q of db.requests.filter(x=>x.ticketId===id&&!x.supersededBy&&x.status==='Approved'&&x.refundTreatment)){const issue=refundRequirementIssue(db,q);if(issue)return issue;}for(const r of db.refunds.filter(x=>x.ticketId===id)){if(r.status==='Rejected')continue;if(!r.attempts){if(r.paid<r.goods+r.shipping)return 'The promised refund is not confirmed in full. Keep the finance task open.';continue;}if(!r.final||r.status!=='Approved')return 'A refund authorisation is still awaiting a decision or information.';const issue=refundScopeIssue(db,r);if(issue)return issue;if(r.authorization?.scope!==refundScope(r))return 'The refund scope no longer matches its authorisation.';const b=refundBalance(r);if(b.paid!==b.total||b.reserved)return 'The promised refund is not confirmed in full. Keep the finance task open.';const order=refundOrderBalance(db,r);if(cents(order.paid)+cents(order.reserved)>cents(order.total))return 'The shared order cap needs Finance review.';}return '';}
