// Record the checked customer, store and order once for every submitted revision.
// Older fixture objects without a snapshot are bound by the import or approval step.
import {verifiedShopifyContext} from './shopify-v7.js?v=v74-20261229-md1';

export function serviceText(value) {
 return String(value??'').replace(/[\p{Cf}\p{Cc}]/gu,' ').trim();
}
export function serviceIdentity(db,ticket) {
 const source=verifiedShopifyContext(db,ticket),link=source.valid?source.link:null;
 const order=serviceText(ticket?.order)||serviceText(link?.orderName);
 if(!/[\p{L}\p{N}]/u.test(order))throw Error('Enter a valid order number. Link the correct Shopify order or request an order correction first.');
 if(ticket?.shopifyLink&&!ticket.shopifyLink.invalidatedAt&&!source.valid)throw Error(source.reason);
 return Object.freeze({
  order,customerId:ticket.customerId,brand:ticket.brand,country:ticket.country,
  storeId:link?.storeId||ticket.storeId||ticket.store||'',orderId:link?.orderId||'',
  lineId:link?.lineId||'',productId:ticket.productId||link?.portalProductId||'',sku:ticket.sku||'',
  sourceVersion:link?.sourceVersion??null
 });
}
// Match return SKUs to one purchased line. The product on the ticket may be a different item.
export function returnQuantityIssue(db,request){
 if(!['Return','Replacement'].includes(request.kind)||!request.itemLines?.length)return '';
 const t=db.tickets.find(x=>x.id===request.ticketId),ctx=verifiedShopifyContext(db,t);
 if(!ctx.valid&&t?.shopifyLink&&!t.shopifyLink.invalidatedAt)return ctx.reason;
 const normal=s=>String(s||'').trim().replace(/^#/,'').toLowerCase();
 const known=db.tickets.find(x=>x.shopifyLink&&!x.shopifyLink.invalidatedAt&&x.country===t?.country&&x.brand===t?.brand&&normal(x.shopifyLink.orderName)===normal(t?.order));
 if(!ctx.valid&&known)return 'An existing verified purchase matches this order. Verify the Shopify order on this ticket before requesting this return.';
 if(!ctx.valid)return '';
 const order=ctx.order;
 // A revised scope replaces its predecessor, it does not consume another unit.
 const lineages=new Set([request.id]);let parent=request.previousId;
 while(parent&&!lineages.has(parent)){lineages.add(parent);parent=db.requests.find(q=>q.id===parent)?.previousId;}
 const relevant=q=>{
  if(lineages.has(q.id)||q.status!=='Approved'||!['Return','Replacement'].includes(q.kind))return false;
  const other=q.orderSnapshot||db.tickets.find(x=>x.id===q.ticketId);
  if(!other||other.country!==t.country||other.brand!==t.brand)return false;
  return other.orderId?other.orderId===order.id&&other.storeId===order.storeId:normal(other.order||other.shopifyLink?.orderName)===normal(order.name);
 };
 for(const item of request.itemLines){
  const matches=order.lines.filter(l=>l.eligible&&l.brand===t.brand&&l.portalProductId===item.productId);
  if(matches.length!==1)return 'Verify the returned SKU against one unique item on this order before continuing.';
  const line=matches[0],qty=q=>(q.itemLines||[]).filter(i=>i.productId===item.productId).reduce((n,i)=>n+Number(i.expected),0);
  const committed=db.requests.filter(q=>relevant(q)&&!(q.supersededBy&&db.requests.some(next=>next.id===q.supersededBy&&next.status==='Approved'))).reduce((n,q)=>n+qty(q),0);
  if(!Number.isSafeInteger(line.quantity)||!Number.isSafeInteger(qty(request))||qty(request)<1||qty(request)+committed>line.quantity)return 'Return quantity exceeds the verified purchase for '+line.title+'. Purchased '+line.quantity+', already authorised '+committed+'. Check existing RMAs.';
 }
 return '';
}
export function serviceIdentityIssue(db,request) {
 let current;
 try {current=serviceIdentity(db,db.tickets.find(t=>t.id===request.ticketId));}
 catch(error){return error.message;}
 if(request.orderSnapshot&&JSON.stringify(current)!==JSON.stringify(request.orderSnapshot))
  return 'The order or affected item changed. Check the order, items and quantities again and submit a new revision for approval.';
 return '';
}

export function cancellationExecuted(r){
 return r?.kind==='Cancellation'&&r.status==='Approved'&&
  (r.cancel==='Confirmed cancelled'||r.stop==='Already dispatched'||r.execution?.outcome==='Not possible after dispatch');
}
export const fixedObligation=r=>!!r&&(cancellationExecuted(r)||r.refundTreatment==='Refund required'||r.shipment||r.confirmation);
