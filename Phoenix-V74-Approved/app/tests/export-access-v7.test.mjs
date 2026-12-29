import test from 'node:test';
import assert from 'node:assert/strict';
import {seed} from '../dist/data.js';
import {exportHistoryVisible} from '../dist/export-access-v7.js';
test('complete JSON download history stays restricted after switching to another export role',()=>{const db=seed(),row={format:'json',audience:'super'},admin=db.users.find(u=>u.id==='U1');assert.equal(exportHistoryVisible(db,admin,row),true);for(const u of db.users.filter(u=>u.id!==admin.id))assert.equal(exportHistoryVisible(db,u,row),false);const cs=db.users.find(u=>u.id==='U2');assert.equal(exportHistoryVisible(db,{...cs,roles:['super']},row),false);admin.status='Inactive';assert.equal(exportHistoryVisible(db,{...admin,status:'Active'},row),false);});
test('knowledge-bearing CSV history rechecks current grants instead of generator permissions',()=>{const db=seed(),u=db.users.find(u=>u.id==='U7'),role=db.roles.find(r=>r.id==='finance'),row={format:'csv',requiredGrants:['kbRead']};role.grants.push('kbRead');assert.equal(exportHistoryVisible(db,u,row),true);role.grants=role.grants.filter(g=>g!=='kbRead');assert.equal(exportHistoryVisible(db,u,row),false);assert.equal(exportHistoryVisible(db,u,{format:'csv'}),true);role.grants=role.grants.filter(g=>g!=='export');assert.equal(exportHistoryVisible(db,u,{format:'csv'}),false);});

test('cached AI activity still requires AI insights after role changes',()=>{const db=seed(),u=db.users.find(u=>u.id==='U7'),role=db.roles.find(r=>r.id==='finance'),row={format:'csv',requiredGrants:['aiInsights']};role.grants.push('kbRead');assert.equal(exportHistoryVisible(db,u,row),false);role.grants.push('aiInsights');assert.equal(exportHistoryVisible(db,u,row),true);role.grants=role.grants.filter(g=>g!=='aiInsights');assert.equal(exportHistoryVisible(db,u,row),false);});

test('CSV and JSON downloads are private even between two active Super Admins with the same name',()=>{
 const db=seed(),owner=db.users.find(u=>u.id==='U1'),peer={...owner,id:'U1-PEER'};
 db.users.push(peer);
 for(const format of ['csv','json']){
  const row={format,url:'blob:sample',actorId:owner.id,accessScope:'All markets'};
  assert.equal(exportHistoryVisible(db,owner,row),true);
  assert.equal(exportHistoryVisible(db,peer,row),false);
  assert.equal(exportHistoryVisible(db,owner,{...row,actorId:undefined}),false);
  assert.equal(exportHistoryVisible(db,owner,{...row,accessScope:'France'}),false);
 }
});
