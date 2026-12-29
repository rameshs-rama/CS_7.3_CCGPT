import test from 'node:test';
import {requestCorrection,reviewProtected} from '../dist/protected-changes.js';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {BRAND} from '../dist/v7-config.js';
import {initShopify,searchShopify,linkShopifyOrder,refreshShopify} from '../dist/shopify-v7.js';

const at='2026-12-10T10:00:00.000Z';
function fixture(){
 const db=seed();db.v7={audit:[]};
 for(const role of db.roles){if(role.grants.includes('read'))role.grants.push('shopifyRead');if(role.id==='super')role.grants.push('integrationsManage');}
 for(const t of db.tickets)t.brand=BRAND;
 initShopify(db,at);
 const ticket={...structuredClone(db.tickets[0]),id:'V7-SHOP-TEST',order:'',status:'Open',events:[],version:1};db.tickets.push(ticket);
 const agent=db.users.find(u=>u.id==='U2'),admin=db.users[0];
 const values={storeId:'uk',orderId:'shopify-demo-uk-1001',lineId:'line-uk-1001-1',baseVersion:ticket.version,sourceVersion:1,customerId:ticket.customerId,confirmed:true,identityConfirmed:true,productConfirmed:true};
 return {db,ticket,agent,admin,values};
}

test('initialisation seeds only confirmed shops and preserves existing demo state',()=>{
 const {db}=fixture();assert.deepEqual(db.v7.shops.map(s=>s.id),['uk','us','fr']);
 assert(db.v7.shops.every(s=>s.canonicalHost===null&&!s.accessConfigured&&s.mode==='Synthetic demo'));
 const before=structuredClone(db.v7);initShopify(db,'2026-12-11T10:00:00Z');assert.deepEqual(db.v7,before);
});
test('exact customer lookup exposes history and excludes unsupported product orders',()=>{
 const {db,agent}=fixture(),before=structuredClone(db);
 const result=searchShopify(db,agent,' MAILTO:MAYA.DEMO@EXAMPLE.COM ','uk');
 assert.deepEqual(result.rows.map(r=>r.name),['#1001','#0900']);assert(result.rows[0].ticketIds.includes('DEMO-104'));
 assert(result.rows.every(r=>r.localCustomerIds.includes('CUS-104')));assert.deepEqual(db,before);
 assert.equal(searchShopify(db,agent,'maya','uk').rows.length,0);
});
test('international phone formatting is equivalent without suffix or country guessing',()=>{
 const {db,agent}=fixture();for(const query of ['+44 (7700) 900001','0044-7700-900001'])assert.equal(searchShopify(db,agent,query,'uk').rows.length,2);
 for(const query of ['7700900001','900001'])assert.equal(searchShopify(db,agent,query,'uk').rows.length,0);
 assert(searchShopify(db,agent,'07700 900001','uk').needsCountryCode);
});
test('duplicate order names remain store scoped and partial outage is explicit',()=>{
 const {db,agent}=fixture(),result=searchShopify(db,agent,'#1001');
 assert.deepEqual(result.rows.map(r=>[r.storeId,r.name,r.currency]),[['uk','#1001','GBP'],['us','#1001','USD']]);
 assert.equal(result.errors[0].storeId,'fr');assert.equal(result.errors[0].code,'UNAVAILABLE');
 assert(result.coverage.find(c=>c.storeId==='us').history.includes('60'));assert(result.simulation);
});
test('limited historical access is not presented as complete or silently bypassed',()=>{
 const {db,agent,ticket,values}=fixture();assert.equal(searchShopify(db,agent,'#0800','us').rows.length,0);
 ticket.country='United States';ticket.customerId='CUS-309';
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,{...values,storeId:'us',orderId:'shopify-demo-us-0800',lineId:'line-us-0800-1',customerId:'CUS-309'},at),/available store history/);
});
test('shared identities, guests and redacted customer data retain distinct states',()=>{
 const {db,agent}=fixture();const household=searchShopify(db,agent,'household.demo@example.com','uk').rows[0];
 assert.equal(household.identityState,'Multiple customer matches');assert.deepEqual(household.localCustomerIds,['CUS-520','CUS-521']);
 assert.equal(searchShopify(db,agent,'#1004','uk').rows[0].identityState,'Guest order');
 const redacted=searchShopify(db,agent,'#1003','us').rows[0];assert.equal(redacted.identityState,'Access limited');assert.equal(redacted.customer.email,null);
});
test('lookup and linkage enforce active role grants and assigned market',()=>{
 const {db,agent,ticket,values}=fixture();const manager=db.users.find(u=>u.id==='U4');
 assert.throws(()=>searchShopify(db,manager,'#1001','us'),/assigned market/);
 assert.deepEqual(searchShopify(db,manager,'#1001').rows.map(r=>r.storeId),['uk']);
 agent.status='Disabled';assert.throws(()=>searchShopify(db,agent,'#1001'),/cannot look up/);
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,values,at),/cannot look up/);
 agent.status='Active';db.roles.find(r=>r.id==='cs').grants=db.roles.find(r=>r.id==='cs').grants.filter(g=>g!=='work');
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,values,at),/cannot attach/);
});
test('stale ticket and stale source versions fail without mutations',()=>{
 const {db,ticket,agent,values}=fixture(),before=structuredClone(db);
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,{...values,baseVersion:0},at),/ticket changed/);
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,{...values,sourceVersion:0},at),/source order changed/);assert.deepEqual(db,before);
});
test('linkage requires current customer and all explicit confirmations',()=>{
 const {db,ticket,agent,values}=fixture(),before=structuredClone(db);
 for(const key of ['confirmed','identityConfirmed','productConfirmed'])assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,{...values,[key]:false},at),/explicitly/);
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,{...values,customerId:'CUS-208'},at),/current ticket customer/);assert.deepEqual(db,before);
});
test('wrong store, wrong customer, foreign source domain and unsupported product are rejected',()=>{
 const {db,ticket,agent,values}=fixture();
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,{...values,storeId:'us'},at),/brand and market/);
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,{...values,orderId:'shopify-demo-uk-1002',lineId:'line-uk-1002-1'},at),/different customer/);
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,{...values,orderId:'shopify-demo-uk-1999',lineId:'line-uk-1999-1'},at),/eligible Phoenix/);
 db.v7.orders.find(o=>o.id===values.orderId).sourceDomain='unapproved.example';
 assert.equal(searchShopify(db,agent,'#1001','uk').rows.length,0);
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,values,at),/available store history/);
});
test('existing order mismatch blocks a source link instead of silently correcting the ticket',()=>{
 const {db,ticket,agent,values}=fixture();ticket.order='UK-501';const before=structuredClone(db);
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,values,at),/existing ticket order/);assert.deepEqual(db,before);
 ticket.order='1001';assert.doesNotThrow(()=>linkShopifyOrder(db,ticket.id,agent,values,at));assert.equal(ticket.order,'1001');
});
test('approved service scope cannot gain an unverified order or a different affected product',()=>{
 const {db,ticket,agent,values}=fixture();db.requests.push({id:'APP-TEST',ticketId:ticket.id,status:'Approved'});
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,values,at),/no verified order reference/);
 ticket.order='#1001';ticket.productId='SKU-2';assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,values,at),/approved service scope/);
});
test('link snapshot and audit preserve service, customer and ticket business fields',()=>{
 const {db,ticket,agent,values}=fixture();const business=structuredClone({customers:db.customers,requests:db.requests,returns:db.returns,refunds:db.refunds});
 const original={order:ticket.order,customerId:ticket.customerId,status:ticket.status,productId:ticket.productId};
 const result=linkShopifyOrder(db,ticket.id,agent,values,at);
 assert(!result.duplicate);assert.equal(result.link.orderName,'#1001');assert.equal(result.link.sourceCustomerId,'shopify-demo-customer-uk-maya');assert.equal(result.link.portalCustomerId,'CUS-104');assert.equal(result.link.currency,'GBP');
 assert.equal(ticket.version,2);assert.equal(ticket.events.at(-1).type,'Shopify order linked');assert.equal(ticket.shopifyHistory.length,1);assert.equal(db.v7.audit.length,1);
 assert.deepEqual({order:ticket.order,customerId:ticket.customerId,status:ticket.status,productId:ticket.productId},original);
 assert.deepEqual({customers:db.customers,requests:db.requests,returns:db.returns,refunds:db.refunds},business);
 result.link.snapshot.customer.email='changed';assert.equal(ticket.shopifyLink.snapshot.customer.email,'maya.demo@example.com');
});
test('repeat confirmation is idempotent and replacement links require a reason',()=>{
 const {db,ticket,agent,values}=fixture();linkShopifyOrder(db,ticket.id,agent,values,at);const before=structuredClone(db);
 assert(linkShopifyOrder(db,ticket.id,agent,{...values,baseVersion:ticket.version},at).duplicate);assert.deepEqual(db,before);
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,{...values,baseVersion:ticket.version,lineId:'line-uk-1001-2'},at),/why.*changed/);
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,{...values,baseVersion:ticket.version,lineId:'line-uk-1001-2',reason:'Unreviewed change.'},at),/independent review/);
 const req=requestCorrection(db,agent,{field:'orderItem',ticketId:ticket.id,customerId:ticket.customerId,after:'line-uk-1001-2',baseVersion:ticket.version,reason:'Customer confirmed the tap is affected.'},at);
 reviewProtected(db,db.users[0],req,{stage:req.status,reviewedById:db.users[0].id,result:'Approve',note:'Verified with customer'},at);
 linkShopifyOrder(db,ticket.id,agent,{...values,baseVersion:ticket.version,lineId:'line-uk-1001-2',reason:'Customer confirmed the tap is affected.'},at);
 assert.equal(ticket.shopifyHistory.length,3);assert(ticket.shopifyHistory[1].after.invalidatedAt);assert.equal(ticket.shopifyHistory[2].after.lineId,'line-uk-1001-2');assert.equal(ticket.shopifyHistory[1].before.lineId,'line-uk-1001-1');
});
test('ambiguous and guest links need recorded identity evidence and never merge customers',()=>{
 const {db,ticket,agent,values}=fixture();ticket.customerId='CUS-520';const v={...values,customerId:'CUS-520',orderId:'shopify-demo-uk-1005',lineId:'line-uk-1005-1'};
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,v,at),/identity was checked/);
 const before=structuredClone(db.customers);linkShopifyOrder(db,ticket.id,agent,{...v,identityEvidence:'Customer confirmed their order and household recipient.'},at);assert.deepEqual(db.customers,before);
});
test('guest order requires evidence even with explicit identity checkboxes',()=>{
 const {db,ticket,agent,values}=fixture(),v={...values,orderId:'shopify-demo-uk-1004',lineId:'line-uk-1004-1'};
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,v,at),/identity was checked/);
 const before=structuredClone(db.customers);
 const result=linkShopifyOrder(db,ticket.id,agent,{...v,identityEvidence:'Checked the customer-provided guest receipt and confirmed this customer.'},at);
 assert.equal(result.link.sourceCustomerId,null);assert.deepEqual(db.customers,before);
});
test('redacted data cannot be linked by an order identifier alone',()=>{
 const {db,ticket,agent,values}=fixture();ticket.country='United States';ticket.customerId='CUS-309';
 assert.throws(()=>linkShopifyOrder(db,ticket.id,agent,{...values,storeId:'us',orderId:'shopify-demo-us-1003',lineId:'line-us-1003-1',customerId:'CUS-309'},at),/Customer data is unavailable/);
});
test('failed refresh retains last successful timestamp and does not fabricate fresh data',()=>{
 const {db,admin,agent}=fixture(),later='2026-12-11T10:00:00.000Z';
 const shop=refreshShopify(db,admin,'uk','unavailable',later);assert.equal(shop.lastCheckedAt,at);assert.equal(shop.lastAttemptAt,later);assert.equal(shop.refreshHistory.length,1);
 assert.equal(db.v7.orders[0].lastCheckedAt,at);assert.equal(searchShopify(db,agent,'#1001','uk').errors[0].code,'UNAVAILABLE');
 refreshShopify(db,admin,'uk','ready',later);assert.equal(db.v7.shops[0].lastCheckedAt,later);assert.equal(db.v7.orders[0].lastCheckedAt,later);assert.equal(db.v7.orders[0].sourceUpdatedAt,'2026-12-09T10:00:00.000Z');
});
test('only integration administrator changes simulation; reconnect does not invent live setup',()=>{
 const {db,admin,agent}=fixture();assert.throws(()=>refreshShopify(db,agent,'fr','ready',at),/integration administrator/);
 refreshShopify(db,admin,'fr','ready',at);assert.equal(searchShopify(db,agent,'#1001','fr').rows.length,1);
 assert.equal(db.v7.shops[2].canonicalHost,null);assert(!db.v7.shops[2].accessConfigured);
 refreshShopify(db,admin,'fr','redacted',at);assert.equal(searchShopify(db,agent,'#1001','fr').errors[0].code,'ACCESS_LIMITED');
 refreshShopify(db,admin,'fr','disconnected',at);assert.equal(searchShopify(db,agent,'#1001','fr').errors[0].code,'DISCONNECTED');
 assert.throws(()=>refreshShopify(db,admin,'eu','ready',at),/three configured/);
});
