// QA lead cross-check. No external providers. Uses synthetic in-memory accounts.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
const out=fileURLToPath(new URL('.',import.meta.url)), root=resolve(out,'..');
const pack=resolve(process.argv[2]||root), site=resolve(process.argv[3]||join(root,'../app'));
process.env.DESK_REPO=site;
const {boot}=await import(pathToFileURL(join(pack,'replay/evidence/desk-fixture.mjs')).href);
const f=await boot();
const roles={super:'*',cs:'read work assign insights shopifyRead emailSend reviewSend kbRead kbEdit aiDraft',cm:'read work assign insights export shopifyRead emailSend reviewSend kbRead kbEdit aiDraft aiInsights',head:'read work assign insights export shopifyRead emailSend reviewSend kbRead kbEdit aiDraft kbPublish aiInsights',logistics:'read logistics insights shopifyRead kbRead',finance:'read finance dispute insights export shopifyRead kbRead',steward:'read correction merge importPreview importPublish shopifyRead kbRead',developer:'kbRead developerTools'};
const grants='read work assign correction merge importPreview importPublish logistics finance dispute insights export masters accounts users roles kbRead kbEdit kbPublish aiDraft aiInsights automationManage developerTools emailSend shopifyRead reviewSend integrationsManage'.split(' ');
const expected=role=>roles[role]==='*'?grants:[...roles[role].split(' ')];
const data=f.data();
assert.deepEqual(data.roles.map(r=>r.id),Object.keys(roles));
for(const r of data.roles)assert.deepEqual([...r.grants].sort(),[...expected(r.id)].sort(),r.name);
const modules='dashboard inbox calls customers new tickets requests tasks logistics reviews knowledge insights ai-insights exports connections automation developer-tools v7-plan masters category-shortcut product-shortcut users resets profile'.split(' ');
const ids=modules.map((_,i)=>'M'+String(i+1).padStart(2,'0'));
const legacy=JSON.parse(readFileSync(join(pack,'evidence/role-fields.json'),'utf8'));
const base=legacy.filter(row=>row.u==='U1');
assert.deepEqual(base.map(row=>row.key),modules);
const isGranted=(set,route)=> {
 if(['profile','v7-plan'].includes(route))return 'Open';
 const key={'developer-tools':'developerTools',knowledge:'kbRead','ai-insights':'aiInsights',connections:'integrationsManage',automation:'automationManage','category-shortcut':'masters','product-shortcut':'masters',users:'users',resets:'accounts'}[route];
 if(key)return set.has(key)?'Open':'Hidden';
 if(!set.has('read'))return 'Hidden';
 const need={new:'work',exports:'export',insights:'insights'}[route];
 return need&&!set.has(need)?'Denied':'Open';
};
const menus=[['Test class','Identity','Role IDs','Scope','Module ID','Module','Route','Expected','Observed','Heading','Evidence type']];
const controls=[['Test class','Identity','Module ID','Tag','Displayed text','Attributes','Disabled']];
const csv=(name,rows)=>writeFileSync(join(out,name),'\uFEFF'+rows.map(r=>r.map(c=>'"'+String(c).replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n');
const labels={};
function exercise(id,kind,roleIds,scope) {
 f.role(id);
 const set=new Set(roleIds.flatMap(expected));
 const menu=f.all('[data-nav]').map(x=>x.dataset.nav);
 assert.deepEqual([...menu].sort(),modules.filter(key=>isGranted(set,key)!=='Hidden').sort(),id);
 for(const [i,key] of modules.entries()){
  let outcome='Hidden',heading='';
  if(menu.includes(key)){
   f.nav(key);
   heading=f.content('h1');assert.ok(heading);
   outcome=f.content().includes('Permission needed')?'Denied':'Open';
   assert.equal(f.content('.desk-owner'),'© Owned by RAMA Pure Water Pvt Ltd');
   for(const selector of ['.brand img','.desk-mobile-logo']){
    const img=f.get(selector);
    assert.equal(img.alt,'Phoenix Gravity');
    assert.ok(existsSync(join(site,'dist',img.getAttribute('src'))));
   }
   for(const el of f.all('main button, main a, main [data-act], main summary, main input, main select, main textarea')){
    const key=[...el.attributes].filter(a=>a.name.startsWith('data-')||['id','name','type','aria-label'].includes(a.name)).map(a=>a.name+'='+a.value).join(' | ');
    const label=el.tagName==='SELECT'?el.selectedOptions[0]?.textContent||'':el.textContent.trim().replace(/\s+/g,' ');
    controls.push([kind,id,ids[i],el.tagName,/^\s*[+=@-]/.test(label)?"'"+label:label,key,Boolean(el.disabled)]);
   }
  }
  const decision=isGranted(set,key);
  assert.equal(outcome,decision,id+' '+key);
  if(kind==='Seeded profile'){
   const old=legacy.find(r=>r.u===id&&r.key===key);
   assert.equal(outcome,!old?'Hidden':old.restricted?'Denied':'Open');
   if(old&&key==='masters'){
    const section=f.get('#master-select').value;
    assert.equal(heading,({Categories:'Category Management',Products:'Product Management'})[section]||'Master data');
   }else if(old)assert.equal(heading,old.heading);
  }
  menus.push([kind,id,roleIds.join(' + '),scope,ids[i],base[i].name.slice(1),key,decision,outcome,heading,outcome==='Hidden'?'Menu absent. No direct access test':'Clicked rendered menu in jsdom']);
 }
 f.nav('profile');f.act('my-permissions');
 const shown=f.all('dialog[open] li').map(el=>el.textContent);
 if(id==='U1'){assert.equal(shown.length,grants.length);grants.forEach((g,i)=>labels[g]=shown[i]);}
 assert.deepEqual([...shown].sort(),[...set].map(g=>labels[g]).sort(),id+' effective permissions');
 assert.ok(f.content('dialog[open]').includes(roleIds.some(r=>['super','head','cm'].includes(r))?'Eligible within operational scope':'Not granted'),id);
 f.dlg('close');f.check();
}
for(const u of data.users)exercise(u.id,'Seeded profile',u.roles,u.scope);
for(const role of Object.keys(roles)){
 f.role('U1');f.nav('users');f.act('user-add');
 f.submit({name:'Audit '+role,email:'check-'+role+'@example.com',status:'Active',['role-'+role]:true});
 assert.ok(!f.d.querySelector('dialog[open]'));
 const id=f.roleIds().at(-1), u=f.data().users.find(x=>x.id===id);
 assert.deepEqual(u.roles,[role]);
 exercise(id,'Isolated role',u.roles,u.scope);
 f.role('U1');f.nav('users');f.act('user-edit',id);f.submit({status:'Inactive'});
 assert.ok(!f.roleIds().includes(id));
}
f.check();
assert.equal(menus.length,385);
csv('Menu-evidence.csv',menus);
csv('Rendered-controls.csv',controls);
console.log('Rendered control observations',controls.length-1);
csv('Grants.csv',[['Internal grant','My permissions label',...data.roles.map(r=>r.name)],...grants.map(key=>[key,labels[key],...Object.keys(roles).map(r=>expected(r).includes(key)?'Yes':'No')])]);
const stats={};
for(const kind of ['Seeded profile','Isolated role']){
 stats[kind]=Object.fromEntries(['Open','Denied','Hidden'].map(v=>[v,menus.filter(r=>r[0]===kind&&r[8]===v).length]));
}
console.log(stats);
// Run upstream synthetic approval assertions from this directory so the original evidence remains untouched.
const test=readFileSync(join(pack,'replay/evidence/approval-scope.mjs'),'utf8');
const child=spawnSync(process.execPath,['--input-type=module','--eval',test],{cwd:out,env:process.env,encoding:'utf8'});
assert.equal(child.status,0,child.stderr);
const report=JSON.parse(readFileSync(join(out,'approval-scope-results.json'),'utf8'));
const dimensions=new Set(report.rows.map(r=>[r.identity,r.country,r.check].join('|')));
assert.equal(dimensions.size,210);assert.equal(report.rows.length,210);
for(const row of report.rows){
 const ok=['U1','U5','LOCAL-CM'].includes(row.identity)||row.identity==='U4'&&row.country==='United Kingdom';
 assert.equal(row.actual,ok?'allow':'deny');assert.equal(row.result,'PASS');
}
// Let the application's 4.5 second UI notice expire before destroying the document.
await new Promise(s=>setTimeout(s,4600));
f.check();f.w.close();
console.log('PASS. Eight isolated roles, eight named profiles, 27 grants, 24 menu positions. Approval decisions:',report.total,report.allowed,report.denied);
