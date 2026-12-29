import {boot} from './desk-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const f=await boot(),rows=[],roles=f.data().roles;
for(const r of roles){
 const role=r.id;
 f.role('U1');f.nav('users');f.act('user-add');
 f.submit({name:'QA '+role,email:role+'-only@example.com',status:'Active',['role-'+role]:true});
 assert(!f.d.querySelector('dialog[open]'),'Role '+role+' '+(f.d.querySelector('#form-error')?.textContent??''));
 const id=f.roleIds().at(-1);assert.deepEqual(f.data().users.find(u=>u.id===id).roles,[role]);
 f.role(id);
 const menu=f.all('[data-nav]').map(o=>o.dataset.nav),limited=[];
 for(const k of menu){f.nav(k);assert(f.content('h1'));if(f.content().includes('Permission needed'))limited.push(k)}
 const can=p=>menu.includes(p)&&!limited.includes(p);
 assert.equal(can('new'),r.grants.includes('work'));
 assert.equal(can('exports'),r.grants.includes('export'));
 assert.equal(can('users'),r.grants.includes('users'));
 assert.equal(can('developer-tools'),r.grants.includes('developerTools'));
 assert.equal(can('ai-insights'),r.grants.includes('aiInsights'));
 assert.equal(can('automation'),r.grants.includes('automationManage'));
 if(role==='steward'){
  f.nav('customers');f.act('customer','CUS-EMAIL-1');f.act('merge');assert.ok(!f.content('dialog').includes('CUS-EMAIL-4'));f.dlg('close');
  f.nav('customers');f.act('import');f.dlg('import-publish');if(f.d.querySelector('dialog[open]'))f.dlg('close');
  assert(f.data().tickets.some(t=>t.ticket_id==='LEGACY-901'));
 }
 f.role('U1');f.nav('users');f.act('user-edit',id);f.submit({status:'Inactive'});assert(!f.roleIds().includes(id));
 rows.push({role,menu,limited,status:'pass'});console.log(role,menu.length,limited);
}
f.check();assert.equal(rows.length,8);fs.writeFileSync('single-role-results.json',JSON.stringify(rows,null,2));
