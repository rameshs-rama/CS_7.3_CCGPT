// Approved replacement rules. The demo stores reservations on each request.
// The production equivalent needs a lock on each store + order + line + unit.
import {verifiedShopifyContext,normalizeShopifyOrderReference as orderRef} from './shopify-v7.js?v=v74-20261229-md1';
import {STORES} from './v7-config.js?v=v74-20261229-md1';
import {managerMayDecide} from './operations.js?v=v74-20261229-md1';
import {eligibleUser} from './workflow-access.js?v=v74-20261229-md1';

export const samePerson=(db,first,second)=>{
 const key=id=>db.users.find(u=>u.id===id)?.personId||id;
 return !!first&&!!second&&(first===second||key(first)===key(second));
};
export function independentManagers(db,t,requester){
 return db.users.filter(u=>eligibleUser(db,u,'read',t)&&managerMayDecide(u,t)&&!samePerson(db,requester,u.id));
}
export function replacementEvent(r,u,action,at=new Date().toISOString(),detail=''){
 (r.history??=[]).push({at,actorId:u.id,actor:u.name,roles:[...u.roles],action,detail,requestId:r.id,revision:r.revision,country:r.orderSnapshot?.country});
}
export function routeNoReturn(db,t,r,owner,at){
 const requester=db.users.find(u=>u.id===r.requesterId);
 if(!requester)throw Error('Record a named staff requester before routing.');
 const pool=independentManagers(db,t,requester.id);
 if(pool.length&&!pool.some(u=>u.id===owner))throw Error('Choose a different eligible decision owner for the exception.');
 r.escalatedAt=pool.length?null:at;
 r.approverId=r.ownerId=pool.length?owner:'';
 r.owner=pool.find(u=>u.id===owner)?.name||'Escalated · independent reviewer needed';
 replacementEvent(r,requester,pool.length?'Independent review requested':'Escalated for independent review',at,r.owner);
 return r.ownerId;
}

export const repeatReasons=['Defective replacement','Lost shipment','Incorrect product','Other verified exception'];
export const otherUnit='Different purchased unit';
export const linkExisting='Duplicate contact · link existing request';
const ticket=(db,r)=>db.tickets.find(t=>t.id===r.ticketId);
const market=x=>x.storeId||STORES.find(s=>s.country===x.country)?.id||x.country;
const identity=(db,r)=>r.orderSnapshot||ticket(db,r)||{};
const pending=r=>!r.final&&r.status!=='Rejected';
const active=r=>r.kind==='Replacement'&&(r.shipment||!r.supersededBy&&(pending(r)||r.status==='Approved'));
function previousIds(db,r){
 const ids=new Set([r.id]);let id=r.previousId;
 while(id&&!ids.has(id)){const older=db.requests.find(other=>other.id===id);if(!older||older.shipment||older.ticketId!==r.ticketId)break;ids.add(id);id=older.previousId;}
 return ids;
}
export function priorReplacements(db,t,r={}){
 const ignored=previousIds(db,r);
 const ref=orderRef(t.order||t.shopifyLink?.orderName);
 if(!ref&&!t.shopifyLink?.orderId)return [];
 return db.requests.filter(q=>{
  if(!active(q)||q.id===r.id||!q.shipment&&ignored.has(q.id))return false;
  const x=identity(db,q);
  return market(x)===market(t)&&x.brand===t.brand&&
   (!!x.orderId&&x.orderId===t.shopifyLink?.orderId||ref&&orderRef(x.order||x.shopifyLink?.orderName)===ref);
 });
}
function affected(t,r){
 if(r.itemLines?.length)return r.itemLines;
 // A replacement kit can contain several SKUs for one faulty purchased item.
 const productId=t.productId||t.shopifyLink?.portalProductId||r.affectedProduct?.productId;
 if(!productId)return r.replacementLines||[];
 const line=r.replacementLines?.find(i=>i.productId===productId);
 return [{productId,expected:line?.expected||Math.max(1,...(r.replacementLines||[]).map(i=>Number(i.expected)))}];
}
const intersects=(a,b)=>a.some(k=>b.includes(k));
const numbers=(start,qty)=>Array.from({length:qty},(_,i)=>start+i);
const normal=value=>String(value||'').trim();
function claims(db,r){
 if(r.allocation?.length)return r.allocation;
 const t=ticket(db,r)||{};
 return affected(t,r).map(x=>({productId:x.productId,units:numbers(1,x.expected)}));
}
function sourceLines(db,t,r){
 const ctx=verifiedShopifyContext(db,t),ref=orderRef(t.order||t.shopifyLink?.orderName);
 if(!ctx.valid&&(t.shopifyLink||db.tickets.some(other=>other.shopifyLink&&!other.shopifyLink.invalidatedAt&&other.country===t.country&&other.brand===t.brand&&orderRef(other.shopifyLink.orderName)===ref)))
  throw Error('Verify the Shopify order and affected line on this ticket before reserving a replacement.');
 return affected(t,r).map(item=>{
  const qty=Number(item.expected);
  if(!Number.isSafeInteger(qty)||qty<1||qty>999)throw Error('Check the replacement quantity.');
  const matches=(ctx.order?.lines||[]).filter(x=>x.eligible&&x.brand===t.brand&&x.portalProductId===item.productId);
  const line=matches.length===1?matches[0]:matches.find(x=>x.id===ctx.link?.lineId);
  if(ctx.valid&&!line)throw Error('Verify the affected product against one purchased order line before continuing.');
  if(line&&(!Number.isSafeInteger(line.quantity)||line.quantity<qty))throw Error('Replacement quantity exceeds the verified purchased quantity.');
  return {productId:item.productId,lineId:line?.id||'',quantity:qty,purchased:line?.quantity??null};
 });
}
function sameLine(a,b){
 return a.productId===b.productId&&(!a.lineId||!b.lineId||a.lineId===b.lineId);
}
export function replacementPlan(db,t,r,values={}){
 const lines=sourceLines(db,t,r);
 if(!lines.length)throw Error('Select a replacement product.');
 // A later unshipped request cannot take an earlier reservation away.
 const position=db.requests.indexOf(r);
 const prior=priorReplacements(db,t,r).filter(q=>q.shipment||position<0||db.requests.indexOf(q)<position);
 const reason=normal(values.repeatReason),proof=normal(values.repeatEvidence);
 let matched=false;
 const allocation=lines.map(line=>{
  const reserved=r.allocation?.find(c=>sameLine(line,c));
  const reservations=prior.flatMap(q=>claims(db,q).filter(c=>{
   if(!sameLine(line,c))return false;
   // Later shipments on a verified, different purchased unit can complete first.
   return !(reserved&&line.lineId&&line.purchased&&c.lineId===line.lineId&&position>=0&&db.requests.indexOf(q)>position&&!intersects(c.units,reserved.units));
  }).map(c=>({...c,request:q})));
  if(!reservations.length&&!(reserved&&reason===otherUnit))return {...line,units:numbers(1,line.quantity)};
  matched=true;
  if(reservations.some(x=>identity(db,x.request).customerId!==t.customerId))throw Error('Another customer record has this order. Recheck the purchase identity with a manager.');
  if(!reason||reason===linkExisting)throw Error('Existing replacement found. Link the duplicate contact or select a verified exception.');
  if(!proof)throw Error('Record the evidence reference for this unit or repeat shipment.');
  if(reason===otherUnit){
   if(!line.purchased)throw Error('Verify the Shopify purchase quantity before selecting a different unit.');
   const busy=new Set(reservations.flatMap(x=>x.units));
   if(reserved&&reserved.units.length===line.quantity&&new Set(reserved.units).size===line.quantity&&reserved.units.every(i=>Number.isInteger(i)&&i>0&&i<=line.purchased&&!busy.has(i)))return {...line,units:[...reserved.units]};
   const units=[];
   for(let i=1;i<=line.purchased&&units.length<line.quantity;i++)if(!busy.has(i))units.push(i);
   if(units.length<line.quantity)throw Error('No further unreserved units on the verified purchase. Check the existing replacement.');
   return {...line,units};
  }
  if(!repeatReasons.includes(reason))throw Error('Select a recognised repeat reason.');
  const original=reservations.find(x=>x.request.id===values.priorRequestId&&x.request.shipment);
  if(!original||line.quantity>original.units.length)throw Error('Choose the matching earlier shipment and check the quantity.');
  const units=original.units.slice(0,line.quantity);
  if(reservations.some(x=>x.request!==original.request&&intersects(x.units,units)&&(!x.request.shipment||x.request.repeat?.priorRequestId===original.request.id)))
   throw Error('A repeat already exists. Review the current request or latest shipment first.');
  return {...line,units};
 });
 const repeat=matched?{reason,proof}:null;
 if(repeat&&reason!==otherUnit){
  const first=prior.find(x=>x.id===values.priorRequestId);
  Object.assign(repeat,{priorRequestId:first.id,priorShipment:first.shipment.reference});
 }
 return {allocation,repeat};
}

export function reservationIssue(db,r){
 if(r.kind!=='Replacement')return '';
 const t=ticket(db,r);
 if(!t)return 'The associated ticket is missing.';
 try{
  const plan=replacementPlan(db,t,r,{repeatReason:r.repeat?.reason,repeatEvidence:r.repeat?.proof,priorRequestId:r.repeat?.priorRequestId});
  if(r.allocation&&JSON.stringify(r.allocation)!==JSON.stringify(plan.allocation))return 'The reserved units changed. Review the current purchase and submit a fresh request.';
  if(JSON.stringify(plan.repeat)!==JSON.stringify(r.repeat??null))return 'The prior shipment changed. Check the latest replacement history.';
 }catch(error){return error.message;}
 return '';
}
export function linkDuplicate(db,t,id,u,at){
 const existing=priorReplacements(db,t).find(q=>q.id===id);
 if(!existing||identity(db,existing).customerId!==t.customerId)throw Error('Check the existing request and customer identity again.');
 if(!(existing.linkedContacts||[]).some(x=>x.ticketId===t.id)){
  (existing.linkedContacts??=[]).push({ticketId:t.id,at,actorId:u.id});
  replacementEvent(existing,u,'Duplicate contact linked',at,t.id);
 }
 return existing;
}
