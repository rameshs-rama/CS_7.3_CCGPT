// Run from an extracted V7.4 developer pack using Node 22 and jsdom 26.1.
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {existsSync} from 'node:fs';
import assert from 'node:assert/strict';
process.env.DESK_REPO=resolve(process.argv[2]||(existsSync('../app')?'../app':'project/.sites-checkout'));
const {seed}=await import(pathToFileURL(resolve(process.env.DESK_REPO,'dist/data.js')).href);
const testCount=seed().tickets.filter(t=>t.test).length;
const {boot}=await import(pathToFileURL(resolve('replay/evidence/desk-fixture.mjs')).href);
const journeys=[],windows=[];
const run=async(id,test)=>{
 const f=await boot();
 try{
   const evidence=test(f);f.check();
   journeys.push({id,result:'Pass',evidence});
 }catch(error){console.error(id,error);process.exitCode=1;}
 finally{windows.push(f.w)}
};
await run('QA17',f=>{
 f.role('U2');f.start();f.input('#channel','Call');f.qtopic(0);f.input('#description','QA17 synthetic callback details','input');
 const id=f.save();assert.match(id,/^DEMO-/);const count=f.data().tickets.length;
 f.role('U-DEVELOPER');f.nav('developer-tools');
 const body=f.content();
 const ticketRow=f.all('main tr').find(x=>x.cells[0].textContent==='Tickets');assert.ok(ticketRow,body);
 assert.equal(Number(ticketRow.cells[1].textContent),count+testCount);
 for(const s of [id,'Maya Rao','maya.demo@example.com','QA17 synthetic callback details'])assert(!body.includes(s));
 for(const p of ['tickets','customers','requests','users','exports','connections'])assert(!f.d.querySelector('[data-nav="'+p+'"]'));
 return {operationalTickets:count,diagnosticTickets:count+testCount,seededTests:testCount,visibleCustomerFields:0,hiddenMenus:6};
});
await run('QA18',f=>{
 f.role('U2');f.nav('v7-plan');const plan=f.content();assert.match(plan,/Version 7.4/);assert.match(plan,/Refunds/);
 f.act('v7-go','inbox');assert.equal(f.content('h1'),'Email inbox');
 f.role('U-DEVELOPER');f.nav('v7-plan');f.act('v7-go','inbox');assert.match(f.content(),/Permission needed/);
 return {agent:'Email inbox',developer:'Permission needed'};
});
await run('QA20',f=>{
 f.role('U1');f.nav('category-shortcut');f.act('category-add-main');f.submit({name:'QA20 unlinked group',queryTypeId:'QUE-2'});
 const identify=name=>f.all('main [data-act=category-edit]').find(e=>e.closest('tr').textContent.includes(name))?.dataset.arg;
 const root=identify('QA20 unlinked group');assert(root);
 for(const label of ['QA20 single','QA20 cascading']){
   f.act('category-add-child',root);f.submit({name:label});
   const child=identify(label);assert.ok(child&&child!==root);
   const key=label.endsWith('single')?child:root;
   f.act('category-delete',key);assert.match(f.content('dialog'),new RegExp(label));
   f.dlg('category-delete-confirm',key);assert.equal(identify(label),undefined);
   assert.equal(Boolean(identify('QA20 unlinked group')),key===child);
 }
 assert(identify('Available sizes'));
 return {unusedChildRemoved:true,unusedTreeRemoved:true,existingSizesPreserved:true};
});
await run('QA21',f=>{
 f.role('U1');f.nav('product-shortcut');f.act('product-add');f.submit({name:'QA21 sample',sku:'QA21-TRIAL',capacity:'12 litres'});
 const key=f.all('[data-act=product-delete]').find(e=>e.closest('tr').textContent.includes('QA21-TRIAL'))?.dataset.arg;
 assert(key);
 const exists=()=>{f.role('U2');f.start();return Boolean(f.d.querySelector('#productId option[value="'+key+'"]'))};
 const action=name=>{f.role('U1');f.nav('product-shortcut');f.act(name,key)};
 assert(exists());action('product-toggle');assert(!exists());action('product-toggle');assert(exists());
 action('product-delete');f.dlg('product-delete-confirm',key);assert(!exists());
 return {selectableAfterCreate:true,archived:false,restored:true,deleted:false};
});
assert.equal(journeys.length,4);
// A toast may retain a reference to its document until its timer runs.
await new Promise(done=>setTimeout(done,4800));
for(const window of windows) window.close();
console.log(JSON.stringify(journeys,null,2));
