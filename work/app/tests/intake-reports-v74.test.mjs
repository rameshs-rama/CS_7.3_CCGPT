import test from 'node:test';
import assert from 'node:assert/strict';
import {contactMatches} from '../dist/catalog.js';
import {refreshCategoryScope} from '../dist/question-insights.js';
import {emailIntake} from '../dist/manual-intake.js';
const customers=[{id:'uk',phone:'+44 7700 900001'},{id:'fr',phone:'+33 6 31 25 07 93'},{id:'us',phone:'+1 4155550123'}];
for(const [id,code,number] of [['uk','44','447700900001'],['uk','44','07700 900001'],['uk','44','0044 (0)7700 900001'],['fr','33','33631250793'],['us','1','14155550123'],['us','1','4155550123']]){
 test('Lookup with selected +'+code+' and '+number,()=>{
  assert.deepEqual(contactMatches({customers},number,code).matches.map(c=>c.id),[id]);
 });
}
test('Shared number remains a choice, never a silently selected identity',()=>{
 const shared=[customers[0],{...customers[0],id:'wife'}];
 assert.equal(contactMatches({customers:shared},'447700900001','44').matches.length,2);
});
test('Stable email channel identity still requires proof after relabelling',()=>{
 assert.equal(emailIntake({channel:'Email',channelId:'OTHER'}),true);
 assert.equal(emailIntake({channel:'Post',channelId:'QUE-1'}),true);
 assert.equal(emailIntake({channel:'Call',channelId:'QUE-2'}),false);
});
const db={categoryNodes:[{id:'a',queryTypeId:'one'},{id:'b',queryTypeId:'one'},{id:'c',parentId:'b',queryTypeId:'one',active:false}]};
test('An incompatible child clears the old hidden ID, drill and page',()=>{
 const f={parentId:'a',childId:'c',categoryId:'c',page:4,drill:'old'};
 assert.match(refreshCategoryScope(db,f),/category list changed/);
 assert.deepEqual(f,{parentId:'a',childId:'',categoryId:'',page:1,drill:null});
});
test('A compatible historic child can still be selected when archived',()=>{
 const f={parentId:'b',childId:'c',queryTypeId:'one'};
 assert.equal(refreshCategoryScope(db,f),'');assert.equal(f.childId,'c');
});
test('A different query type cannot hold a mismatched parent after reassignment',()=>{
 const f={parentId:'b',childId:'c',queryTypeId:'two'};
 assert.ok(refreshCategoryScope(db,f));assert.equal(f.childId,'');assert.equal(f.parentId,'');
});
