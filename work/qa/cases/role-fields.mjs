import {boot} from '../replay/evidence/desk-fixture.mjs';
import fs from 'node:fs';import assert from 'node:assert/strict';
const rows=[],destinations=new Set();
for(let u of ['U1','U2','U3','U4','U5','U6','U7','U-DEVELOPER']){
 const f=await boot();f.role(u);const menu=f.all('[data-nav]').map(o=>[o.dataset.nav,o.textContent.trim()]);const role=f.get('#demo-user').selectedOptions[0].textContent;
 for(const [key,name] of menu){
  f.nav(key);f.check();const heading=f.content('h1');assert(heading);destinations.add(key);
  const fields=f.all('main input,main select,main textarea').map(el=>({name:el.name||el.id||el.getAttribute('aria-label')||el.getAttribute('placeholder')||el.dataset.act||'',type:el.type,required:el.required,disabled:el.disabled,choices:el.options?.length||0,placeholder:el.getAttribute('placeholder')||'',min:el.min||'',max:el.max||'',hasLabel:!!(el.labels?.length||el.getAttribute('aria-label')||el.getAttribute('aria-labelledby'))}));
  const controls=[...new Set(f.all('main button').map(el=>el.dataset.act||el.name||el.textContent.trim().replace(/\d+/g,'#').slice(0,40)))];
  rows.push({u,role,key,name,heading,restricted:f.content().includes('Permission needed'),fields,controls});
 }
 f.w.close();
}
assert.equal(destinations.size,24);assert.equal(rows.length,126);assert.equal(rows.filter(x=>x.restricted).length,5);
fs.writeFileSync('evidence/role-fields.json',JSON.stringify(rows,null,2));console.log(rows.length,rows.flatMap(x=>x.fields).length,rows.flatMap(x=>x.fields).filter(x=>!x.hasLabel).length,rows.filter(x=>x.u==='U1').map(x=>x.key+' '+x.fields.length));
process.exit();
