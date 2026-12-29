import test from 'node:test';
import assert from 'node:assert/strict';
import {seed,GRANTS} from '../dist/data.js';
import {assertChildParent,categoryUsage,categoryReferences,initialiseCatalog,knowledgeReferences} from '../dist/catalog.js';
import {assertRoleAccessChange,recordResetReview,resetIdentity,roleChangeLog,staffMatches} from '../dist/admin.js';
import {productInUse} from '../dist/operations.js';
import {initKnowledge,publishKnowledge,publishedKnowledge,saveKnowledgeDraft} from '../dist/knowledge-v7.js';
const now='2026-12-24T15:00:00Z';
function setup(){
 const db=seed();
 initialiseCatalog(db);
 db.roles.find(r=>r.id==='super').grants.push('kbRead','kbEdit','kbPublish');
 initKnowledge(db,now);
 return {db,actor:db.users[0]};
}
test('UAT-12 final approval is immutable after deactivation, reactivation, email change and repeated review',()=>{
 const {db,actor}=setup(),u=db.users[1],request={id:'RESET-TEST',requesterId:u.id,email:u.email,status:'Pending verification'};
 db.resets.push(request);
 assert(recordResetReview(db,request,actor,now).eligible);
 const frozen=structuredClone(request);
 for(const status of ['Inactive','Active']){
  u.status=status;
  if(status==='Active')u.email='updated@example.com';
  assert.equal(resetIdentity(db,request).final,true);
  for(const reviewer of [actor,actor])assert.equal(recordResetReview(db,request,reviewer,now).eligible,false);
  assert.deepEqual(request,frozen);
 }
 const fresh={id:'RESET-NEW',requesterId:u.id,email:u.email,status:'Pending verification'};
 db.resets.push(fresh);
 assert(recordResetReview(db,fresh,actor,now).eligible);
 assert.deepEqual(request,frozen);
});
test('UAT-12 reviewed inactive account requires a new request after reactivation',()=>{
 const {db,actor}=setup(),u=db.users[1],request={requesterId:u.id,email:u.email,status:'Pending verification'};
 db.resets.push(request);u.status='Inactive';
 assert.equal(recordResetReview(db,request,actor,now).eligible,false);
 u.status='Active';
 assert.equal(recordResetReview(db,request,actor,now).eligible,false);
 assert.equal(request.reviewHistory.length,1);
 assert.match(request.status,/account not active/);
});
test('UAT-13 child create checks current parent state on save, including parent archived after form opened',()=>{
 const {db}=setup(),p=db.categoryNodes.find(n=>n.id==='MAIN-7'),q=p.queryTypeId;
 assert.equal(assertChildParent(db,p.id,q),p);
 for(const id of ['',undefined,'QCAT-1','missing'])assert.throws(()=>assertChildParent(db,id,q),/active main category/);
 assert.throws(()=>assertChildParent(db,p.id,'other'),/active main category/);
 p.active=false;
 assert.throws(()=>assertChildParent(db,p.id,q),/active main category/);
 assert.equal(assertChildParent(db,p.id,q,p.id),p);
 p.deleted=true;
 assert.throws(()=>assertChildParent(db,p.id,q,p.id),/active main category/);
});
test('UAT-14 draft, published, historical and child references protect both parents and products',()=>{
 const {db,actor}=setup();
 const root={id:'CAT-A',name:'Tank',active:true,queryTypeId:'QUE-2'},child={...root,id:'CAT-B',name:'Stand',parentId:root.id};
 const product={id:'SKU-UAT',name:'Stand',active:true,sku:'STAND'};
 db.categoryNodes.push(root,child);db.masters.Products.push(product);
 assert.equal(categoryUsage(db,root.id),0);
 assert.equal(productInUse(db,product.id),false);
 const check=()=>{
  assert.equal(categoryUsage(db,root.id),1);
  assert.equal(categoryReferences(db,child.id).articles,1);
  assert.equal(knowledgeReferences(db,'productId',[product.id]),1);
  assert.equal(productInUse(db,product.id),true);
 };
 const draft=saveKnowledgeDraft(db,actor,{title:'Restricted',body:'Test guidance',productId:product.id,categoryId:child.id,reviewDueAt:'2027-01-20'},now);check();
 const first=publishKnowledge(db,actor,draft.id,draft.version,now);check();
 const next=saveKnowledgeDraft(db,actor,{id:first.id,baseVersion:first.version,productId:'SKU-1',categoryId:'CAT-12'},now);check();
 publishKnowledge(db,actor,next.id,next.version,now);check();
});
test('UAT-14 title edit cannot silently publish archived guidance to all products and categories',()=>{
 const {db,actor}=setup();
 const k=db.v7.knowledge.find(x=>x.id==='KB-V7-DIMENSIONS'),first=structuredClone(k);
 const input={id:k.id,baseVersion:k.version,title:'Updated title'};
 db.masters.Products.find(p=>p.id===k.productId).active=false;
 db.categoryNodes.find(n=>n.id===k.categoryId).active=false;
 assert.throws(()=>saveKnowledgeDraft(db,actor,input,now),/active product/);
 assert.throws(()=>saveKnowledgeDraft(db,actor,{...input,productId:'',categoryId:''},now),/wider scope/);
 assert.deepEqual(k,first);
 const opts={storeId:'uk',language:'English',at:now};
 const appears=()=>publishedKnowledge(db,opts).some(s=>s.id===k.id);
 assert(!appears());
 const draft=saveKnowledgeDraft(db,actor,{...input,productId:'',categoryId:'',confirmBroaderScope:true},now);
 assert(!appears());
 publishKnowledge(db,actor,draft.id,draft.version,now);
 assert(appears());
});
test('UAT-16 work-only permissions are rejected without enabling shared access automatically',()=>{
 const {db}=setup(),grants=['work'];
 assert.throws(()=>assertRoleAccessChange(db,null,{grants}),/Read shared/);
 assert.deepEqual(grants,['work']);
 for(const allowed of [['masters'],['users'],['developerTools'],['read','work']])assert.doesNotThrow(()=>assertRoleAccessChange(db,null,{grants:allowed}));
});
test('UAT-17 staff search matches full, partial and current role labels and exact work email',()=>{
 const {db}=setup(),matches=term=>db.users.filter(u=>staffMatches(db,u,term));
 for(const term of ['CS Executive',' cS  EXECuTive ', 'execu'])assert.equal(matches(term).length,4);
 assert.equal(matches('Country Manager + CS Executive').length,1);
 assert.equal(matches('RITHIKA.DEMO@EXAMPLE.COM').length,1);
 db.roles.find(r=>r.id==='cs').name='Contact Agent';
 assert.equal(matches('CS Executive').length,0);
 assert.equal(matches('contact agent').length,4);
});
test('UAT-18 permissions audit records the actual difference even when counts are equal',()=>{
 const {actor}=setup(),before={id:'TEST',name:'Desk',grants:['read','work']},after={id:'TEST',name:'Analysis',grants:['read','export']};
 const row=roleChangeLog(before,after,actor,now,GRANTS);
 assert.equal(row.actorId,actor.id);assert.equal(row.at,now);
 assert.deepEqual(row.before,before);assert.deepEqual(row.after,after);
 assert.match(row.text,/Desk.*Analysis.*TEST.*Added permissions: Export.*Removed permissions: Create/);
 after.grants.length=0;before.grants.push('finance');
 assert.deepEqual(row.before.grants,['read','work']);assert.deepEqual(row.after.grants,['read','export']);
});
