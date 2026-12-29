import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const root=process.env.DESK_REPO||process.env.SUPPORT_DESK_SOURCE||resolve('../snapshot');
const app=n=>import(pathToFileURL(join(root,'dist',n+'.js')).href);
const {seed}=await app('data'),{initialiseCatalog}=await app('catalog'),{initialiseOperations}=await app('operations'),{prepareV7}=await app('v7-bootstrap'),{initAIAccess}=await app('access-v7');
const {approveScope,serviceDecisionSnapshot,REPLACEMENT_PATHS,scopeKey}=await app('replacements');
const {serviceIdentity}=await app('service-identity');
const {requestReturnWaiver,decideReturnWaiver,waiverDecisionToken,returnBalance}=await app('rma-waivers');
const {initialiseFinance,requestRefund,decideRefund,verifyRefundSource,refundDecisionToken}=await app('finance');
const at='2026-12-23T09:00:00.000Z',dueAt='2026-12-24T09:00:00.000Z';
const db0=seed();initialiseCatalog(db0);initialiseOperations(db0,at);prepareV7(db0,at);initialiseFinance(db0);initAIAccess(db0,at);
const identities=['U1','U2','U3','U4','U5','U6','U7','U-DEVELOPER','LOCAL-CM','INACTIVE-CM'];
const rows=[];
for(const [country,currency] of [['United Kingdom','GBP'],['United States','USD'],['France','EUR']]){
 for(const check of ['Cancellation','Return',...REPLACEMENT_PATHS,'Partial RMA waiver','Refund allocation']){
  for(const identity of identities){
   const db=structuredClone(db0),mgr=db.users.find(u=>u.id==='U4'),cs=db.users.find(u=>u.id==='U2');
   db.users.push({...mgr,id:'LOCAL-CM',scope:country,name:'Synthetic local manager'},{...mgr,id:'INACTIVE-CM',scope:country,status:'Inactive',name:'Synthetic inactive manager'});
   const actor=db.users.find(u=>u.id===identity),t={...db.tickets.find(x=>x.id==='DEMO-520'),id:'SCOPE-TEST',events:[],country,status:'In progress',order:'TEST-ORDER'};
   assert.ok(actor);db.tickets.push(t);
   const expected=['U1','U5','LOCAL-CM'].includes(identity)||identity==='U4'&&country==='United Kingdom';
   const line={productId:'SKU-1',lineId:'TEST-LINE',name:'8 L',expected:2,sku:'SKU-1'};
   const req={id:'TEST-REQUEST',requesterId:cs.id,ticketId:t.id,status:'Pending decision',kind:REPLACEMENT_PATHS.includes(check)?'Replacement':check==='Partial RMA waiver'?'Return':check,final:false,revision:1,itemLines:check===REPLACEMENT_PATHS[2]?[]:[line],replacementLines:REPLACEMENT_PATHS.includes(check)?[{...line,lineId:'OUT'}]:[],condition:check,orderSnapshot:serviceIdentity(db,t),reason:'Checked order',exceptionReason:check===REPLACEMENT_PATHS[2]?'Cracked tap, unsafe to return':''};
   req.submittedScope=scopeKey(req);let target,run,verify;
   if(check==='Refund allocation'){
    const r=requestRefund(db,cs,{ticketId:t.id,goods:10,shipping:0,currency,reason:'Small item return',evidence:'Order proof',approverId:'U5',at});
    verifyRefundSource(db,r,db.users.find(u=>u.id==='U7'),{goods:100,shipping:10,proof:'Invoice and previous payments verified',at});target=r;run=()=>decideRefund(db,r,actor,{decision:'Approve',note:'Proof checked',checkedBalance:true,decisionToken:refundDecisionToken(r),at});verify=()=>{assert.equal(r.status,'Approved');assert.equal(r.authorization.actorId,actor.id)};
   }else if(check==='Partial RMA waiver'){
    req.status='Approved';req.final=true;db.requests.push(req);
    const ret={id:'TEST-RMA',ticketId:t.id,requestId:req.id,rma:'RMA-1',warehouse:country,items:[{...line,received:1}],condition:'Inspected — acceptable',waivers:[]};db.returns.push(ret);
    const w=requestReturnWaiver(db,ret,cs,{id:'TEST-W',lines:[{lineId:line.lineId,quantity:1}],reason:'Unsafe to return balance',evidence:'Photo',ownerId:'U5',dueAt,at});
    target=ret;run=()=>decideReturnWaiver(db,ret,w,actor,{result:'Approve',note:'Photo checked',confirmed:true,decisionToken:waiverDecisionToken(w),at});
    verify=()=>{assert.equal(w.status,'Approved');assert.equal(w.actorId,actor.id);assert.equal(ret.items[0].received,1);assert.equal(returnBalance(ret)[0].remaining,0)};
   }else{
    db.requests.push(req);target=req;
    run=()=>approveScope(db,req,actor,{reason:'Reviewed item scope',expectedSnapshot:serviceDecisionSnapshot(req),waiverConfirmed:check===REPLACEMENT_PATHS[2],at});
    verify=()=>{assert.equal(req.approvedScope,req.submittedScope);if(check===REPLACEMENT_PATHS[2])assert.equal(req.waiver?.actorId,actor.id)};
   }
   const before=structuredClone(target);
   let error;try{run()}catch(e){error=e}
   let failure='';
   try{
    if(expected){assert.equal(error,undefined);verify()}
    else {assert.ok(error);assert.match(error.message,/eligible|permit|active|market|authority/i);assert.deepEqual(target,before)}
   }catch(e){failure=e.message.slice(0,380)}
   rows.push({country,check,identity,roles:actor.roles,scope:actor.scope,expected:expected?'allow':'deny',actual:error?'deny':'allow',reason:error?.message||'',result:failure?'FAIL':'PASS',failure});
  }
 }
}
const result={mode:'V7.4 in-memory approval functions, synthetic fixtures, no UI. LOCAL-CM and INACTIVE-CM are added controls with local market scope.',total:rows.length,allowed:rows.filter(r=>r.actual==='allow').length,denied:rows.filter(r=>r.actual==='deny').length,failed:rows.filter(r=>r.result==='FAIL').length,rows};
writeFileSync(new URL('./approval-scope-results.json',import.meta.url),JSON.stringify(result,null,2));
console.log({...result,rows:rows.filter(r=>r.result==='FAIL').slice(0,2)});process.exitCode=result.failed?1:0;
