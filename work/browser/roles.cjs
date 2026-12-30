// The 8 roles alone and the 8 staff profiles against the 24 modules: 384 menu outcomes through real sign-ins, each hidden page also tried by its address,
// its data asked for directly, and the 27 permissions compared with the approved role table (the one in the approved package's own role check).
const fs=require('node:fs'),path=require('node:path');
const {suite,assert,DESK,PASSWORD,EMAIL}=require('./harness.cjs');
const MAIL=process.env.PHOENIX_MAIL||path.join(__dirname,'../var/mail/test');
const ALL='read work assign correction merge importPreview importPublish logistics finance dispute insights export masters accounts users roles kbRead kbEdit kbPublish aiDraft aiInsights automationManage developerTools emailSend shopifyRead reviewSend integrationsManage'.split(' ');
const ROLES={super:ALL,...Object.fromEntries(Object.entries({
 cs:'read work assign insights shopifyRead emailSend reviewSend kbRead kbEdit aiDraft',cm:'read work assign insights export shopifyRead emailSend reviewSend kbRead kbEdit aiDraft aiInsights',
 head:'read work assign insights export shopifyRead emailSend reviewSend kbRead kbEdit aiDraft kbPublish aiInsights',logistics:'read logistics insights shopifyRead kbRead',
 finance:'read finance dispute insights export shopifyRead kbRead',steward:'read correction merge importPreview importPublish shopifyRead kbRead',developer:'developerTools kbRead'}).map(([k,v])=>[k,v.split(' ')]))};
const SEEDED={U1:['super'],U2:['cs'],U3:['cs'],U4:['cm','cs'],U5:['head','cs'],U6:['logistics'],U7:['finance'],'U-DEVELOPER':['developer']};
// module, route, address, what the page asks the server for
const MODULES=[['M01','dashboard','/work'],['M02','inbox','/inbox'],['M03','calls','/calls'],['M04','customers','/customers'],['M05','new','/intake/CUS-104'],['M06','tickets','/tickets'],['M07','requests','/requests'],['M08','tasks','/tasks'],['M09','logistics','/returns'],['M10','reviews','/reviews'],
 ['M11','knowledge','/knowledge'],['M12','insights','/insights/tickets'],['M13','ai-insights','/ai-insights'],['M14','exports','/exports'],['M15','connections','/connections'],['M16','automation','/automation'],['M17','developer-tools','/developer'],['M18','v7-plan',''],['M19','masters','/masters/products'],
 ['M20','category-shortcut','/masters/categories'],['M21','product-shortcut','/masters/products'],['M22','users','/admin/users'],['M23','resets','/admin/resets'],['M24','profile','/me']];
const ADDRESS={'category-shortcut':'masters/categories','product-shortcut':'masters/products'};
const rule=(set,page)=>{
 if(['profile','v7-plan'].includes(page))return 'Open';
 const key={'developer-tools':'developerTools',knowledge:'kbRead','ai-insights':'aiInsights',connections:'integrationsManage',automation:'automationManage','category-shortcut':'masters','product-shortcut':'masters',users:'users',resets:'accounts'}[page];
 if(key)return set.has(key)?'Open':'Hidden';
 if(!set.has('read'))return 'Hidden';
 const need={new:'work',exports:'export',insights:'insights'}[page];
 return need&&!set.has(need)?'Denied':'Open';
};
// The approved heading of every page, read from the reference package's own role check.
const HEADINGS={};
for(const line of fs.readFileSync(path.join(__dirname,'../../Phoenix-V74-Approved/evidence/oversight/Menu-evidence.csv'),'utf8').split(/\r?\n/).slice(1)){const c=line.slice(1,-1).split('","');if(c[9])(HEADINGS[c[6]]||=[]).push(c[9]);}
const REFUSED=/not available for your current role|does not have permission for this section|require the separate integration-management permission/;
suite('roles',async({signIn,open,check,shot,out})=>{
 const rows=[['Test class','Identity','Role IDs','Module ID','Route','Expected','Observed','Heading','Server answer','Address tried directly','Evidence type']],grants=[],labels={};
 const stamp=Date.now().toString(36),boss=await signIn('U1');
 const api=(p,method,url,body)=>p.evaluate(async([method,url,body])=>{const s=await(await fetch('/v1/session')).json(),r=await fetch('/v1'+url,{method,headers:{'content-type':'application/json','x-csrf-token':s.csrfToken,'idempotency-key':crypto.randomUUID()},body:body&&JSON.stringify(body)});return {...await r.json().catch(()=>({})),status:r.status};},[method,url,body]);
 // A page shows its heading before the server's answer. Read it only after every question to the server has been answered and drawn.
 const asked=new WeakMap(),watch=p=>{if(asked.has(p))return;const going=new Set(),x={going,last:Date.now()},done=r=>{if(going.delete(r))x.last=Date.now();};asked.set(p,x);
  p.on('request',r=>{if(r.url().includes('/v1/')){going.add(r);x.last=Date.now();}});p.on('requestfinished',done);p.on('requestfailed',done);};
 const settled=async p=>{watch(p);await p.waitForFunction(()=>document.querySelector('#main h1')&&!/^Loading/.test(document.querySelector('#main').innerText.trim()));
  const x=asked.get(p);for(const end=Date.now()+8000;x.going.size||Date.now()-x.last<120;){if(Date.now()>end)throw Error('The page is still waiting for the server.');await p.waitForTimeout(20);}};
 const exercise=async(p,kind,id,roles)=>{
  watch(p);const set=new Set(roles.flatMap(r=>ROLES[r])),menu=await p.$$eval('[data-nav]',x=>x.map(e=>e.dataset.nav)),wrong=[];
  assert.deepEqual([...menu].sort(),MODULES.map(m=>m[1]).filter(r=>rule(set,r)!=='Hidden').sort(),'menu');
  for(const [module,page,data] of MODULES){
   const expected=rule(set,page);let seen='Hidden',heading='',direct='';
   const look=async()=>{await settled(p);const t=await p.innerText('#main');heading=(await p.innerText('#main h1')).trim();return REFUSED.test(t)?'Denied':'Open';};
   if(menu.includes(page)){await p.click(`[data-nav="${page}"]`);await p.waitForURL('**/'+(ADDRESS[page]||page)+'*');
    await p.waitForFunction(x=>x.includes(document.querySelector('#main h1')?.innerText.trim()),HEADINGS[page]);seen=await look();}
   else{await p.goto(DESK+'/'+(ADDRESS[page]||page));direct=await look();}
   const answer=data?(await api(p,'GET',data)).status:'';
   rows.push([kind,id,roles.join(' + '),module,page,expected,seen,seen==='Hidden'?'':heading,answer,direct,seen==='Hidden'?'Menu entry absent, address and server tried':'Clicked menu entry in Chromium']);
   if(seen!==expected)wrong.push(`${module} ${seen} not ${expected}`);
   // Category and Product Management are shortcuts to Master data, which every reader may look at.
   const may=expected==='Open'||page.endsWith('-shortcut')&&set.has('read');
   if(direct&&(direct==='Open')!==may)wrong.push(`${module} by address ${direct}`);
   if(data&&(answer===200)!==may)wrong.push(`${module} server answered ${answer}`);
   if(data&&!may&&answer!==403)wrong.push(`${module} refusal was ${answer}`);
   for(const s of ['.brand img','.desk-mobile-logo'])assert.equal(await p.getAttribute(s,'alt'),'Phoenix Gravity');
   assert.equal((await p.textContent('.desk-owner')).trim(),'© Owned by RAMA Pure Water Pvt Ltd');
  }
  await p.click('[data-nav=profile]');await p.click('[data-act=my-permissions]');await p.waitForSelector('#modal[open] li');
  const shown=await p.$$eval('#modal li',x=>x.map(e=>e.textContent)),me=await api(p,'GET','/me');
  if(id==='U1')for(const x of me.permissions)labels[x.key]=x.label;
  assert.deepEqual([...shown].sort(),[...set].map(g=>labels[g]).sort(),'effective permissions');
  assert.equal((await p.innerText('#modal')).includes(roles.some(r=>['super','head','cm'].includes(r))?'Eligible within operational scope':'Not granted'),true,'final decisions');
  if(kind==='Isolated role')grants.push([roles[0],set]);
  assert.deepEqual(wrong,[]);return `${MODULES.length} modules, ${set.size} permissions`;
 };
 for(const [id,roles] of Object.entries(SEEDED))await check(`A10 profile ${id} (${roles.join(' + ')}): menu, pages, addresses, server and permissions`,async()=>{
  const p=id==='U1'?boss:await signIn(id);const seen=await exercise(p,'Seeded profile',id,roles);if(id!=='U1')await p.context().close();return seen;});
 for(const role of Object.keys(ROLES))await check(`A10 ${role} alone, a new account through its own invitation: menu, pages, addresses, server and permissions`,async()=>{
  const email=`${role}.${stamp}@example.com`,made=await api(boss,'POST','/admin/users',{name:'Audit '+role,email,scope:'All markets',status:'Invited',roles:[role]});assert.equal(made.status,200,JSON.stringify(made));
  const link=JSON.parse(fs.readFileSync(path.join(MAIL,`INVITE-${made.id}.json`),'utf8')).path,p=await open(DESK+link);
  await p.fill('#password',PASSWORD);await p.fill('#again',PASSWORD);await p.click('[type=submit]');await p.waitForSelector('text=An administrator must activate your account');
  const row=(await api(boss,'GET','/admin/users')).users.find(u=>u.id===made.id);assert.equal((await api(boss,'PUT','/admin/users/'+made.id,{revision:row.revision,name:row.name,email,scope:row.scope,status:'Active',roles:[role]})).status,200);await p.click('text=Go to sign in');
  EMAIL[email]=email;await p.fill('#email',email);await p.fill('#password',PASSWORD);await p.click('button[type=submit]');await p.waitForSelector('.nav-item',{state:'attached'});
  const seen=await exercise(p,'Isolated role',made.id,[role]);await shot(p,'permissions-'+role);await p.context().close();return seen;});
 await check('384 menu outcomes were taken and 27 permissions exist',async()=>{assert.equal(rows.length-1,384);assert.equal(Object.keys(labels).length,27);assert.deepEqual(Object.keys(labels).sort(),[...ALL].sort());
  const n=k=>rows.slice(1).filter(r=>r[6]===k).length;return `${n('Open')} open, ${n('Denied')} refused, ${n('Hidden')} hidden`;});
 const csv=(name,x)=>fs.writeFileSync(path.join(out,name),'\uFEFF'+x.map(r=>r.map(c=>'"'+String(c).replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n');
 csv('menu.csv',rows);csv('permissions.csv',[['Permission','Shown as',...Object.keys(ROLES)],...ALL.map(g=>[g,labels[g],...Object.keys(ROLES).map(r=>grants.find(x=>x[0]===r)?.[1].has(g)?'Yes':'No')])]);
});
