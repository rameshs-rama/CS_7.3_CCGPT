import {boot} from '../replay/evidence/desk-fixture.mjs';
import assert from 'node:assert/strict';
const f=await boot();f.role('U1');
f.nav('product-shortcut');f.act('product-add');f.submit({name:'Base limited',sku:'TEST-A3',capacity:'12 litres'});const prod=f.all('[data-act=product-delete]').at(-1).dataset.arg;
f.nav('category-shortcut');f.act('category-add-main');f.submit({name:'Base specific',queryTypeId:'QUE-2'});const cat=f.all('[data-act=category-edit]').at(-1).dataset.arg;
f.nav('knowledge');f.act('ai-kb-edit','');f.submit({title:'Scoped QA',body:'Synthetic test article for the single demo model only.',productId:prod,categoryId:cat});const id='KB-V7-NEW-1';f.dlg('ai-kb-publish',id);
assert(f.content('dialog').includes('Base limited'));assert(f.content('dialog').includes('Base specific'));
f.click('dialog input[type=checkbox]');f.submit();f.dlg('close');
f.nav('product-shortcut');f.act('product-delete',prod);f.dlg('product-archive',prod);
f.nav('category-shortcut');f.act('category-delete',cat);f.dlg('category-archive-tree',cat);
f.nav('knowledge');f.act('ai-kb-edit',id);
assert.equal(f.get('dialog #categoryId').value,cat);assert.equal(f.get('dialog #productId').value,prod);assert.equal(f.get('#kb-wider').hidden,true);
f.submit({title:'New Title'});assert.match(f.content('#form-error'),/active product/);
f.submit({categoryId:'',productId:''});assert.equal(f.get('#kb-wider').hidden,false);assert.match(f.content('#form-error'),/confirm the wider scope/i);
f.submit({confirmBroaderScope:true});assert(f.content('dialog').includes('Published version'));f.dlg('close');
const k=f.data().knowledge.at(-1);
assert.equal(k.status,'Draft');assert.equal(k.productId,'');assert.equal(k.publishedSnapshot.productId,prod);assert.equal(k.publishedSnapshot.categoryId,cat);
console.log('Passed. Scope preserved through archive, title-only edit blocked, wider access requires explicit checkbox; published snapshot stays unchanged.');
process.exit(0)
