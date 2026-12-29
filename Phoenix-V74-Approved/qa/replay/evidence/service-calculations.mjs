import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
const api=file=>import(pathToFileURL(join(process.env.SUPPORT_DESK_SOURCE||process.cwd(),'dist',file+'.js')).href);
const {returnScope,returnBalance,returnOutstanding,inspectionSatisfied}=await api('rma-waivers');
const {checkedLines}=await api('operations');
const {seed}=await api('data');
const {initialiseCatalog}=await api('catalog');
const db=seed();initialiseCatalog(db);let count=0;
for(const expected of [1,2,3,4,5,10,100,999]){
 for(const received of Array.from(new Set([0,1,Math.floor(expected/2),expected-1,expected]))){
  for(const approved of Array.from(new Set([0,1,Math.floor(expected/2),expected-1,expected]))){
   for(const hold of ['', 'Revision pending']){
    const ret={id:'R1',requestId:'A1',items:[{lineId:'X',productId:'SKU-1',expected,received}],hold};
    const mk=quantity=>({status:'Approved',scope:returnScope(ret),actorId:'U5',decidedAt:'2026-12-23T00:00:00.000Z',lines:[{lineId:'X',quantity}]});
    ret.waivers=[mk(Math.floor(approved/2)),mk(approved-Math.floor(approved/2)),{...mk(expected),status:'Rejected'},{...mk(expected),scope:'old'}];
    const result=returnBalance(ret)[0];assert.equal(result.received,received);assert.equal(result.waived,Math.min(approved,expected-received));assert.equal(result.remaining,Math.max(0,expected-approved-received));assert.equal(result.remaining+result.waived+received,expected);assert.equal(returnOutstanding(ret),!!hold||result.remaining>0);
    assert.equal(inspectionSatisfied(ret),received===0);ret.condition='Inspected — acceptable';assert.equal(inspectionSatisfied(ret),true);
    count++;
   }
  }
 }
}
console.log('PASS | '+count+' return balance combinations, including two approved waivers, rejected and superseded scopes, physical arrivals after waiver, hold and inspection');
let lines=0;for(const n of [-1,0,0.5,1,2,998,999,1000,1e20,' ','bad']){const fn=()=>checkedLines(db,[{productId:'SKU-1',lineId:'X',expected:n}],'Phoenix Gravity Water Filters');if(Number.isInteger(n)&&n>0&&n<=999)assert.equal(fn()[0].expected,n);else assert.throws(fn);lines++;}
assert.throws(()=>checkedLines(db,[{productId:'SKU-1',lineId:'X',expected:1},{productId:'SKU-1',lineId:'Y',expected:2}],'Phoenix Gravity Water Filters'));
console.log('PASS | '+(lines+1)+' SKU quantity and duplicate boundaries');
