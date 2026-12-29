import {normalPhone} from './catalog.js?v=v74-20261229-md1';
import {BRAND,STORES,storeById,hasGrant,permitted,v7Log} from './v7-config.js?v=v74-20261229-md1';

const copy=value=>structuredClone(value);
const email=value=>String(value||'').trim().replace(/^mailto:/i,'').toLowerCase();
// Formatting equivalence only: never guess a country code or match a suffix.
const phone=value=>{const raw=String(value||'').trim();if(!/^(?:\+|00)[\d\s().-]+$/.test(raw))return '';const digits=normalPhone(raw);return digits?'+'+digits:'';};
const timestamp=value=>{const n=Date.parse(value);if(!Number.isFinite(n))throw Error('Use a valid date for this demo action.');return new Date(n).toISOString();};
const day=(at,days)=>new Date(Date.parse(at)+days*86400000).toISOString();
const inScope=(db,user,store)=>permitted(db,user,'shopifyRead',{country:store.country});
const requireRead=(db,user)=>{const current=db.users.find(u=>u.id===user?.id);if(!hasGrant(db,current,'read')||!hasGrant(db,current,'shopifyRead'))throw Error('This role cannot look up Shopify customer or order information.');return current;};
// If the case product is blank, the agent may still have selected one or
// more catalogue items in the questions. A comparison may use any of them.
const matchingItem=(ticket,line)=>{
 if(ticket.productId)return ticket.productId===line.portalProductId;
 const selected=(ticket.questions||[]).flatMap(q=>q.productIds||[]).filter(Boolean);
 return !selected.length||selected.includes(line.portalProductId);
};
const eligibleLine=line=>line.eligible===true&&line.brand===BRAND;
const trustedOrder=(order,store)=>order.storeId===store.id&&order.sourceDomain===store.domain;
export const historyAvailable=(order,shop)=>shop.readAllOrders||Date.parse(order.createdAt)>=Date.parse(shop.lastCheckedAt)-60*86400000;
const localMatches=(db,customer)=>db.customers.filter(c=>{
 const e=email(customer.email),p=phone(customer.phone);
 return (e&&[c.email,...(c.aliases||[])].some(value=>email(value)===e))||(p&&phone(c.phone)===p);
});
// Reuse the same contact equivalence in downstream verified-order workflows.
// IDs only: this helper does not disclose contact records to a new audience.
export const shopifyCustomerMatchIds=(db,customer)=>localMatches(db,customer).map(c=>c.id);

export const normalizeShopifyOrderReference=value=>String(value||'').trim().replace(/^#/,'').toLowerCase();
// One current purchase context for every order-dependent workflow. Historical
// links remain available for audit, but do not count as current verification.
export function verifiedShopifyContext(db,ticket){
 const link=ticket?.shopifyLink,store=storeById(link?.storeId);
 const order=db.v7?.orders?.find(o=>o.id===link?.orderId&&o.storeId===link?.storeId);
 const line=order?.lines?.find(l=>l.id===link?.lineId&&l.productId===link?.productId);
 const result={link,store,order,line,valid:false,reason:'Verify the current Shopify order, customer and affected item before continuing.'};
 if(!link||!store||!order||!line)return result;
 if(ticket.brand&&ticket.brand!==BRAND)return result;
 if(link.invalidatedAt){result.reason='The previous Shopify verification needs review after a protected correction. Re-verify the current purchase.';return result;}
 const shop=db.v7?.shops?.find(s=>s.id===store.id&&s.domain===store.domain);
 if(shop?.status!=='Ready'){result.reason='Restore Shopify source access and verify the current order before continuing.';return result;}
 if(!Number.isFinite(Date.parse(link.verifiedAt))||!trustedOrder(order,store)||link.sourceDomain!==store.domain||ticket.country!==store.country||link.portalCustomerId!==ticket.customerId||(order.customer?.portalCustomerId&&order.customer.portalCustomerId!==ticket.customerId)||link.sourceCustomerId!==order.customer?.id||order.customerDataStatus==='Redacted'||link.sourceVersion!==order.version||link.portalProductId!==line.portalProductId||link.handle!==line.handle||!eligibleLine(line))return result;
 const customer=db.customers.find(c=>c.id===ticket.customerId),matches=order.customer?localMatches(db,order.customer):[],evidence=String(link.identityEvidence||'').trim();
 if(!customer||(matches.length&&!matches.some(c=>c.id===customer.id))||((!matches.length||matches.length>1||!order.customer?.id)&&!evidence)){result.reason='Verify the current customer identity and record guest or ambiguous-order evidence before continuing.';return result;}
 if(ticket.order&&normalizeShopifyOrderReference(ticket.order)!==normalizeShopifyOrderReference(order.name)){result.reason='The ticket order differs from its Shopify verification. Re-verify the corrected order.';return result;}
 const verifiedCaseProduct=Object.hasOwn(link,'caseProductId')?link.caseProductId:line.portalProductId;
 if((ticket.productId&&ticket.productId!==verifiedCaseProduct)||!matchingItem(ticket,line)){result.reason='The affected product changed after verification. Re-verify the selected Shopify item.';return result;}
 return {...result,valid:true,reason:''};
}
export function invalidateShopifyLink(db,ticket,user,reason,at=new Date().toISOString()){
 const link=ticket?.shopifyLink;if(!link)return false;
 const when=timestamp(at),note=String(reason||'').trim();if(!note)throw Error('Record why the purchase verification needs review.');
 const before=copy(link);link.invalidatedAt=when;link.invalidatedBy=user?.id||'system';link.invalidationReason=note;
 (ticket.shopifyHistory??=[]).push({at:when,actorId:user?.id||'system',action:'Verification invalidated',reason:note,before,after:copy(link)});
 for(const review of db.v7.reviews||[]){if(review.ticketId!==ticket.id||review.type!=='product')continue;
  if(['Queued locally','Paused after reopen','Paused for customer reply'].includes(review.status)){review.status='Paused for purchase correction';review.pauseReason=note;review.pausedAt=when;(review.history??=[]).push({at:when,actorId:user?.id||'system',actor:user?.name||'Purchase verification',status:review.status,text:'Local request paused after a purchase correction. No provider cancellation was attempted.'});}
  else if(['Submitted to Judge.me (demo)','Submission outcome unknown'].includes(review.status))review.vendorCheckRequired=true;
 }
 v7Log(db,ticket,user,'Shopify verification needs review',note+' Previous source evidence is retained.',when);return true;
}

export function initShopify(db,at=new Date().toISOString()){
 const now=timestamp(at);db.v7??={};db.v7.audit??=[];
 if(db.v7.shops&&db.v7.orders)return db.v7;
 db.v7.shopifyClock=now;
 db.v7.shops=STORES.map(s=>({...s,mode:'Synthetic demo',canonicalHost:null,accessConfigured:false,setupStatus:'Canonical Shopify host and account access need confirmation',status:s.id==='fr'?'Unavailable':'Ready',readAllOrders:s.id!=='us',lastCheckedAt:now,lastAttemptAt:now,lastError:s.id==='fr'?'France lookup is temporarily unavailable in this demo.':'',refreshHistory:[]}));
 const customer=(id,portalId,name,mail,tel)=>({id,portalCustomerId:portalId,name,email:mail,phone:tel});
 const maya=customer('shopify-demo-customer-uk-maya','CUS-104','Maya Rao','maya.demo@example.com','+44 7700 900001');
 const oliver=customer('shopify-demo-customer-uk-oliver','CUS-208','Oliver Reed','oliver.demo@example.com','+44 7700 900002');
 const zara=customer('shopify-demo-customer-us-zara','CUS-309','Zara Ali','zara.demo@example.com','+1 202 555 0103');
 const product=(store,number,portalId,title,handle,quantity=1)=>({id:`line-${store}-${number}-1`,productId:`shopify-demo-product-${store}-${handle}`,portalProductId:portalId,title,sku:portalId,handle:`demo-phoenix-${handle}`,quantity,brand:BRAND,eligible:true});
 const order=(store,number,c,days,lines,extra={})=>({id:`shopify-demo-${store}-${number}`,storeId:store,name:`#${number}`,sourceDomain:storeById(store).domain,currency:storeById(store).currency,customer:copy(c),lines,createdAt:day(now,-days),fulfilledAt:day(now,-Math.max(0,days-2)),sourceUpdatedAt:day(now,-1),lastCheckedAt:now,version:1,paymentStatus:'Paid',paymentBalance:{goods:150,shipping:12,remaining:162,lineLimits:lines.map((l,i)=>({lineId:l.id,amount:lines.length===1?150:i===0?125:25})),currency:storeById(store).currency,reflectedReferences:[],basis:'Synthetic captured balance after discount and tax, including eligible delivery'},fulfillmentStatus:'Fulfilled',customerDataStatus:'Available',cancelled:false,refunded:false,synthetic:true,...extra});
 db.v7.orders=[
  order('uk','1001',maya,12,[product('uk','1001','SKU-1','Phoenix gravity water filter · 8 litres','gravity-8l'),{...product('uk','1001','SKU-4','Replacement tap','replacement-tap'),id:'line-uk-1001-2'}]),
  order('us','1001',zara,10,[product('us','1001','SKU-3','Phoenix gravity water filter · 6 litres','gravity-6l')]),
  order('uk','1002',oliver,18,[product('uk','1002','SKU-2','Carbon cartridge set','carbon-cartridge')]),
  order('uk','0900',maya,120,[product('uk','0900','SKU-2','Carbon cartridge set','carbon-cartridge')]),
  order('us','0800',zara,120,[product('us','0800','SKU-3','Phoenix gravity water filter · 6 litres','gravity-6l')]),
  order('uk','1005',customer('shopify-demo-customer-uk-household',null,'Hart household','household.demo@example.com','+44 7700 900005'),7,[product('uk','1005','SKU-1','Phoenix gravity water filter · 8 litres','gravity-8l')]),
  order('uk','1004',customer(null,null,'Guest customer','guest.demo@example.com',''),9,[product('uk','1004','SKU-2','Carbon cartridge set','carbon-cartridge')]),
  order('us','1003',customer('shopify-demo-customer-us-redacted',null,null,null,null),8,[product('us','1003','SKU-1','Phoenix gravity water filter · 8 litres','gravity-8l')],{customerDataStatus:'Redacted'}),
  order('fr','1001',customer('shopify-demo-customer-fr-camille',null,'Camille Martin','camille.demo@example.com','+33 6 00 00 00 01'),11,[product('fr','1001','SKU-1','Phoenix gravity water filter · 8 litres','gravity-8l')]),
  order('uk','1999',maya,5,[{...product('uk','1999','DOMESTIC-EXCLUDED','Out-of-scope domestic item','excluded'),brand:'RAMA',eligible:false}])
 ];
 return db.v7;
}

export function searchShopify(db,user,query,storeId='all'){
 user=requireRead(db,user);
 const raw=String(query||'').trim(),q=email(raw),p=phone(raw);
 if(storeId!=='all'&&!storeById(storeId))throw Error('Select one of the three configured Phoenix stores.');
 const requested=STORES.filter(s=>storeId==='all'||s.id===storeId);
 if(storeId!=='all'&&!inScope(db,user,requested[0]))throw Error('This store is outside your assigned market.');
 const scoped=requested.filter(s=>inScope(db,user,s));
 const errors=[],coverage=[],stores=[],rows=[];
 for(const store of scoped){
  const shop=db.v7.shops.find(s=>s.id===store.id&&s.domain===store.domain);
  if(!shop)continue;
  stores.push(copy(shop));
  coverage.push({storeId:store.id,domain:store.domain,history:shop.readAllOrders?'All demo history':'Last 60 days only',readAllOrders:shop.readAllOrders,lastCheckedAt:shop.lastCheckedAt,status:shop.status,setupStatus:shop.setupStatus});
  if(shop.status!=='Ready'){errors.push({storeId:store.id,domain:store.domain,code:shop.status==='Access limited'?'ACCESS_LIMITED':shop.status==='Disconnected'?'DISCONNECTED':'UNAVAILABLE',message:shop.lastError||'Lookup is not available for this store.',lastCheckedAt:shop.lastCheckedAt});continue;}
  if(!raw)continue;
  for(const order of db.v7.orders.filter(o=>trustedOrder(o,store)&&historyAvailable(o,shop))){
   const lines=order.lines.filter(eligibleLine);if(!lines.length)continue;
   const matchedBy=[];
   if(email(order.customer.email)===q&&q.includes('@'))matchedBy.push('email');
   if(p&&phone(order.customer.phone)===p)matchedBy.push('phone');
   if([order.id,order.name,order.name.replace(/^#/,'')].some(value=>String(value).toLowerCase()===raw.toLowerCase()))matchedBy.push('order');
   if(!matchedBy.length)continue;
   const matches=order.customerDataStatus==='Redacted'?[]:localMatches(db,order.customer);
   rows.push({...copy(order),lines:copy(lines),matchedBy,localCustomerIds:matches.map(c=>c.id),ticketIds:db.tickets.filter(t=>matches.some(c=>c.id===t.customerId)&&permitted(db,user,'read',t)).map(t=>t.id),identityState:order.customerDataStatus==='Redacted'?'Access limited':!order.customer.id?'Guest order':matches.length>1?'Multiple customer matches':matches.length===1?'Customer match to review':'No linked CS customer'});
  }
 }
 return {query:raw,rows,stores,errors,coverage,simulation:true,needsCountryCode:!!raw&&/^[\d\s().-]+$/.test(raw)&&!p&&!rows.length};
}

export function linkShopifyOrder(db,ticketId,user,v,at=new Date().toISOString()){
 user=requireRead(db,user);
 const ticket=db.tickets.find(t=>t.id===ticketId);
 if(!ticket||!permitted(db,user,'read',ticket)||!permitted(db,user,'work',ticket))throw Error('This role cannot attach an order to this ticket.');
 const now=timestamp(at);
 if(ticket.version!==v.baseVersion)throw Error('The ticket changed. Review the latest ticket before linking an order.');
 const store=storeById(v.storeId),shop=db.v7.shops.find(s=>s.id===v.storeId);
 if(!store||!inScope(db,user,store)||shop?.domain!==store.domain)throw Error('Select a configured store within your assigned market.');
 if(ticket.brand!==BRAND||ticket.country!==store.country)throw Error('The order store does not match this ticket brand and market.');
 if(shop.status!=='Ready')throw Error('Refresh or restore store access before confirming this order.');
 const order=db.v7.orders.find(o=>o.id===v.orderId&&trustedOrder(o,store));
 if(!order||!historyAvailable(order,shop))throw Error('This order is outside the available store history.');
  const orderReference=value=>String(value||'').trim().replace(/^#/,'').toLowerCase();
  const approved=db.requests?.some(r=>r.ticketId===ticket.id&&r.status==='Approved');
  if(ticket.order&&orderReference(ticket.order)!==orderReference(order.name))throw Error('The source order differs from the existing ticket order. Review the ticket order through a separate correction before linking.');
  if(approved&&!String(ticket.order||'').trim())throw Error('An approved service request has no verified order reference. Review its scope before attaching a source order.');
 if(!Number.isInteger(v.sourceVersion)||order.version!==v.sourceVersion)throw Error('The source order changed or its reviewed version is missing. Search again before confirming it.');
 if(order.customerDataStatus==='Redacted')throw Error('Customer data is unavailable. Restore access before linking this order.');
 const line=order.lines.find(l=>l.id===v.lineId&&eligibleLine(l));
 if(!line)throw Error('Select an eligible Phoenix product from this source order.');
 const allocation=db.refunds?.find(r=>r.ticketId===ticket.id&&r.status!=='Rejected'&&
  (r.currency!==order.currency||orderReference(r.order)!==orderReference(order.name)||r.sourceOrder&&
   (r.sourceOrder.orderId!==order.id||r.sourceOrder.storeId!==store.id||ticket.shopifyLink?.lineId&&ticket.shopifyLink.lineId!==line.id)));
 if(allocation)throw Error('Keep the original refund '+allocation.id+' linked to its verified purchase, currency and item. Open a separate ticket for a different purchase.');
  if(approved&&ticket.productId&&ticket.productId!==line.portalProductId)throw Error('The selected product differs from the approved service scope. Review that scope before linking.');
 const customer=db.customers.find(c=>c.id===ticket.customerId);
 if(!customer||v.customerId!==ticket.customerId)throw Error('Confirm the current ticket customer, not another customer.');
 if(v.confirmed!==true||v.identityConfirmed!==true||v.productConfirmed!==true)throw Error('Confirm the customer identity, selected product and order link explicitly.');
 if(order.customer.portalCustomerId&&order.customer.portalCustomerId!==customer.id)throw Error('This order belongs to a different customer. Do not merge customers here.');
 const matches=localMatches(db,order.customer),evidence=String(v.identityEvidence||'').trim();
 if(matches.length&& !matches.some(c=>c.id===customer.id))throw Error('The source contact matches another customer. Review identity separately.');
 if((!matches.length||matches.length>1||!order.customer.id)&&!evidence)throw Error('Record how the guest or ambiguous customer identity was checked.');
 if(ticket.shopifyLink){
  const old=ticket.shopifyLink;
  if(!old.invalidatedAt&&old.storeId===store.id&&old.orderId===order.id&&old.lineId===line.id&&old.portalCustomerId===customer.id&&old.sourceVersion===order.version&&old.caseProductId===(ticket.productId||''))return {link:copy(old),duplicate:true};
  if(!String(v.reason||'').trim())throw Error('Explain why the verified order link is being changed.');
  if(!old.invalidatedAt&&(old.storeId!==store.id||old.orderId!==order.id||old.lineId!==line.id))throw Error('Use Correct order link for independent review before changing a verified order or item.');
  if(old.invalidatedAt&&!ticket.order&&old.orderId!==order.id)throw Error('Use Correct order link to verify the new source independently.');
  if(old.invalidatedAt&&ticket.approvedLineId&&ticket.approvedLineId!==line.id)throw Error('Select the independently approved order item for verification.');
  if(old.invalidatedAt&&!ticket.approvedLineId&&old.orderId===order.id&&old.lineId!==line.id)throw Error('Use Correct order link for independent review before changing the verified item.');
  const sameVerifiedScope=old.invalidatedAt&&old.storeId===store.id&&old.orderId===order.id&&old.lineId===line.id&&old.portalCustomerId===ticket.customerId&&old.sourceVersion===order.version&&old.caseProductId===(ticket.productId||'');
  if(approved&&!sameVerifiedScope)throw Error('An approved service request uses this ticket. Review its scope before replacing the verified order link.');
 }
 if(!matchingItem(ticket,line))throw Error('The Shopify item does not match the affected product on this ticket. Select the matching item or request a product correction first.');
 const link={storeId:store.id,sourceDomain:store.domain,orderId:order.id,orderName:order.name,lineId:line.id,productId:line.productId,portalProductId:line.portalProductId,handle:line.handle,sourceCustomerId:order.customer.id,portalCustomerId:customer.id,currency:order.currency,fulfilledAt:order.fulfilledAt,sourceUpdatedAt:order.sourceUpdatedAt,sourceVersion:order.version,verifiedAt:now,verifiedBy:user.id,identityEvidence:evidence,reason:String(v.reason||'').trim(),synthetic:true,snapshot:{customer:copy(order.customer),line:copy(line),currency:order.currency,paymentStatus:order.paymentStatus,fulfillmentStatus:order.fulfillmentStatus,lastCheckedAt:order.lastCheckedAt}};
 link.caseProductId=ticket.productId||'';
 const before=ticket.shopifyLink?copy(ticket.shopifyLink):null;
 ticket.shopifyLink=link;delete ticket.approvedLineId;
 (ticket.shopifyHistory??=[]).push({at:now,actorId:user.id,before,after:copy(link)});
 v7Log(db,ticket,user,'Shopify order linked',`${store.name} ${order.name} · ${line.title}. Customer and product confirmed; Shopify is unchanged.`,now);
 return {link:copy(link),duplicate:false};
}

export function refreshShopify(db,user,storeId,outcome='ready',at=new Date().toISOString()){
 user=db.users.find(u=>u.id===user?.id);
 if(!hasGrant(db,user,'integrationsManage'))throw Error('Only an integration administrator can change the simulated store connection.');
 const store=storeById(storeId),shop=db.v7.shops.find(s=>s.id===storeId);
 if(!store||!shop||shop.domain!==store.domain)throw Error('Select one of the three configured Phoenix stores.');
 if(!['ready','unavailable','redacted','disconnected','history-limited','history-all'].includes(outcome))throw Error('Select a supported demo refresh outcome.');
 const now=timestamp(at),before={status:shop.status,readAllOrders:shop.readAllOrders,lastCheckedAt:shop.lastCheckedAt};
 if(Date.parse(now)<Date.parse(shop.lastAttemptAt||shop.lastCheckedAt))throw Error('A newer store refresh has already been recorded. The older result was not applied.');
 shop.lastAttemptAt=now;
 if(outcome==='ready'||outcome==='history-limited'||outcome==='history-all'){
  shop.status='Ready';shop.lastError='';shop.lastCheckedAt=now;
  if(outcome==='history-limited')shop.readAllOrders=false;
  if(outcome==='history-all')shop.readAllOrders=true;
  for(const order of db.v7.orders.filter(o=>trustedOrder(o,store)&&historyAvailable(o,shop)))order.lastCheckedAt=now;
 }else{
  shop.status={unavailable:'Unavailable',redacted:'Access limited',disconnected:'Disconnected'}[outcome];
  shop.lastError={unavailable:'Store lookup failed. Previously checked data may be stale.',redacted:'Customer-data access is unavailable. This is not a no-match result.',disconnected:'Store access needs reconnection. Canonical Shopify host and account access remain unconfigured.'}[outcome];
 }
 const after={status:shop.status,readAllOrders:shop.readAllOrders,lastCheckedAt:shop.lastCheckedAt};
 shop.refreshHistory.push({at:now,actorId:user.id,outcome,before,after});
 v7Log(db,null,user,'Shopify demo refresh',`${store.name}: ${shop.status}. Synthetic data only; no Shopify API call.`,now);
 return copy(shop);
}
