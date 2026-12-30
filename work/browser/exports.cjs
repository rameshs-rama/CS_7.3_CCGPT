// M14 Exports: every download button, what the file holds, who may open it, and what happens when access changes while a link waits.
const fs=require('node:fs');
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('exports',async({signIn,check,shot})=>{
 const [admin,head,manager,finance]=await Promise.all([signIn('U1'),signIn('U5'),signIn('U4'),signIn('U7')]);
 const flat=async(p,s='#main')=>(await p.locator(s).innerText()).replace(/\s+/g,' ');
 const has=(p,t,s='#main')=>p.waitForFunction(([t,s])=>(document.querySelector(s)?.innerText||'').replace(/\s+/g,' ').includes(t),[t,s]);
 const api=(p,method,path,body)=>p.evaluate(async([method,path,body])=>{const s=await(await fetch('/v1/session')).json(),r=await fetch('/v1'+path,{method,headers:{'content-type':'application/json','x-csrf-token':s.csrfToken,'idempotency-key':crypto.randomUUID()},body:body&&JSON.stringify(body)});return {status:r.status,...await r.json().catch(()=>({}))};},[method,path,body]);
 const open=async(p,path='/exports')=>{await p.goto(DESK+path);await p.waitForSelector('#main h1');};
 // A spreadsheet's reading of the file, quotes and line breaks included.
 const parse=text=>{assert(text.startsWith('\ufeff'));const rows=[[]];let cell='',quoted=false;for(let i=1;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else quoted=false;}else cell+=c;}else if(c==='"')quoted=true;else if(c===','){rows.at(-1).push(cell);cell='';}else if(c==='\n'){rows.at(-1).push(cell);cell='';rows.push([]);}else if(c!=='\r')cell+=c;}if(cell||rows.at(-1).length)rows.at(-1).push(cell);else rows.pop();const [names,...rest]=rows;assert(rest.every(r=>r.length===names.length));return rest.map(r=>Object.fromEntries(names.map((n,i)=>[n,r[i]])));};
 const take=async(p,press)=>{await press();await p.waitForFunction(()=>/ready/.test(document.querySelector('#modal[open] #modal-title')?.textContent||''));const [d]=await Promise.all([p.waitForEvent('download'),p.click('#modal .download-link')]),n=Number((await p.locator('#modal-title').innerText()).match(/\d+/)[0]),name=d.suggestedFilename(),text=fs.readFileSync(await d.path(),'utf8'),rows=parse(text);assert.equal(rows.length,n,name);return {name,rows,text};};
 const shut=p=>p.click('#modal [data-act=close]');

 await check('Super Admin downloads each dataset that has records and reads it back as a spreadsheet',async()=>{
  await admin.click('[data-nav=exports]');await has(admin,'Full review access');await shot(admin,'exports');const names=await admin.locator('#dataset option').allInnerTexts();assert.equal(names.length,12);let files=0;
  for(const name of names){await admin.selectOption('#dataset',name);await admin.click('#export-form [type=submit]');await admin.waitForFunction(()=>document.querySelector('#modal[open]')||/no matching rows/.test(document.querySelector('#toast')?.textContent||'')).catch(async e=>{throw Error(name+': '+await admin.locator('#toast').innerText()+' '+e.message);});
   if(!await admin.locator('#modal[open]').count()){await admin.waitForFunction(()=>!/no matching/.test(document.querySelector('#toast').textContent));continue;}
   const f=await take(admin,()=>{});files++;assert.equal(f.name,'support-'+name.toLowerCase().replaceAll(' ','-')+'.csv');assert(await admin.inputValue('#export-csv'));if(files===1)await shot(admin,'ready');await shut(admin);}
  assert(files>=7,'files: '+files);assert.equal(await admin.locator('#main tbody .download-link').count(),files);
 });
 await check('a search narrows the file, the choice stays, and a search without a match says so',async()=>{
  await admin.selectOption('#dataset','Tickets');await admin.fill('#q','maya');const f=await take(admin,()=>admin.keyboard.press('Enter'));assert(f.rows.length>0&&f.rows.length<67);assert((await flat(admin,'#modal')).includes('Tickets · Search maya'));await shut(admin);
  await admin.click('[data-nav=tasks]');await admin.click('[data-nav=exports]');await admin.waitForSelector('#q');assert.deepEqual([await admin.inputValue('#dataset'),await admin.inputValue('#q')],['Tickets','maya']);
  await admin.fill('#q','nothing like this');await admin.click('#export-form [type=submit]');await has(admin,'There are no matching rows to export.','body');assert.equal(await admin.locator('#modal[open]').count(),0);
 });
 await check('MD-10 linked tickets are offered only for one exact ticket under Questions',async()=>{
  await admin.fill('#q','DEMO-806');assert(await admin.isHidden('#export-links'));await admin.selectOption('#dataset','Questions');await admin.waitForSelector('#include-linked');assert((await flat(admin,'#export-links')).includes('Exact ticket only'));await admin.check('#include-linked');
  assert((await flat(admin,'#export-links')).includes('This ticket and authorised linked tickets'));await admin.fill('#q','DEMO-800');await admin.waitForSelector('#include-linked');assert(!await admin.isChecked('#include-linked'));await admin.fill('#q','filter');await admin.waitForFunction(()=>document.querySelector('#export-links').hidden);
 });
 await check('Copy CSV copies the whole file, and a second press never makes a second file',async()=>{
  await admin.context().grantPermissions(['clipboard-read','clipboard-write']);await admin.selectOption('#dataset','Customers');await admin.fill('#q','');const before=await admin.locator('#main tbody tr').count();await admin.locator('#export-form [type=submit]').dblclick();await admin.waitForSelector('#modal[open]');
  await admin.click('[data-act=copy-csv]');await has(admin,'Complete CSV copied.','#modal');assert((await admin.evaluate(()=>navigator.clipboard.readText())).includes('"id"'));await shut(admin);await admin.waitForTimeout(400);assert.equal(await admin.locator('#main tbody tr').count(),before+1);
 });
 await check('the complete review file lists 33 datasets and 21 relations; only Super Admin is offered it',async()=>{
  await admin.click('[data-act=export-demo-package]');await admin.waitForSelector('#demo-data-json');assert.equal(await admin.locator('#modal tbody tr').count(),33);await shot(admin,'package');const [d]=await Promise.all([admin.waitForEvent('download'),admin.click('#modal .download-link')]),x=JSON.parse(fs.readFileSync(await d.path(),'utf8'));
  assert.equal(d.suggestedFilename(),'support-v7-complete-demo-data.json');assert.deepEqual([x.manifest.length,Object.keys(x.datasets).length,x.relations.length],[33,33,21]);for(const m of x.manifest)assert.equal(x.datasets[m.dataset].length,m.rows,m.dataset);await shut(admin);await open(head);await has(head,'Permitted fields only');assert.equal(await head.locator('[data-act=export-demo-package]').count(),0);
 });
 await check('Finance is offered finance files only, with no personal details; staff without the grant see why',async()=>{
  await open(finance);await has(finance,'Choose a dataset');assert.deepEqual(await finance.locator('#dataset option').allInnerTexts(),['Tickets','Refunds','Disputes']);const f=await take(finance,()=>finance.click('#export-form [type=submit]'));for(const k of ['customer','email','phone','subject'])assert(!(k in f.rows[0]),k);await shut(finance);
  for(const id of ['U2','U6','U-DEVELOPER']){const p=await signIn(id);await open(p);assert((await flat(p)).includes('not available for your current role'));}
 });
 await check('All Tickets, Follow-ups and Calls download exactly the list on screen',async()=>{
  await open(head,'/tickets?country=France');await has(head,'matching tickets');let n=Number((await flat(head,'.table-footer')).match(/(\d+) matching/)[1]);let f=await take(head,()=>head.click('[data-act=export-filter]'));assert.equal(f.rows.length,n);assert.equal(f.name,'filtered-tickets.csv');assert(f.rows.every(r=>r.country==='France'));await shut(head);
  await open(head,'/tasks?view=Overdue');await has(head,'matching tasks');n=Number((await flat(head,'.table-footer')).match(/(\d+) matching/)[1]);f=await take(head,()=>head.click('[data-act=tasks-export]'));assert.equal(f.rows.length,n);assert.equal(f.name,'follow-ups.csv');await shut(head);await open(head,'/calls');assert.equal(await head.locator('[data-act=ct-export]').count(),1);
 });
 await check('a search typed a moment before Export is in the file, by mouse, keyboard and touch',async()=>{
  const touch=await signIn('U5',{width:390,height:844,touch:true}),said=async p=>{await p.waitForSelector('#modal[open]');const rows=await flat(p,'#modal');assert(rows.includes('Search applied'),rows.slice(0,200));await shut(p);};
  for(const [path,box,button] of [['/tickets','#ticket-search','[data-act=export-filter]'],['/tasks','#task-search','[data-act=tasks-export]']])for(const how of ['click','slow','keys','tap']){const p=how==='tap'?touch:head;await open(p,path);await p.waitForSelector(button);await p.waitForSelector('#main tbody tr');await p.fill(box,'maya');
   if(how==='click')await p.click(button);else if(how==='slow')await p.click(button,{delay:80});else if(how==='tap')await p.tap(button);else{await p.focus(button);await p.keyboard.press('Enter');}await said(p);}
 });
 await check('a slow file says so until it is ready, also after leaving the page; a refused copy marks the link',async()=>{
  await open(head,'/tickets');await has(head,'matching tickets');await head.route('**/v1/exports/tickets*',async r=>{await new Promise(d=>setTimeout(d,5200));await r.continue().catch(()=>{});});await head.click('[data-act=export-filter]');await head.waitForTimeout(4800);await has(head,'Preparing the file…','#toast');await head.click('[data-nav=tasks]');await has(head,'Your file is ready · filtered-tickets.','#toast');assert.equal(await head.locator('#modal[open]').count(),0);await head.unroute('**/v1/exports/tickets*');
  await open(head);await head.selectOption('#dataset','Tickets');await head.click('#export-form [type=submit]');await head.waitForSelector('#modal[open]');await head.route('**/file?copy=true',r=>r.fulfill({status:403,contentType:'application/json',body:'{"error":{"code":"denied","message":"Access has changed. Run a new authorised export."}}'}));await head.click('[data-act=copy-csv]');await has(head,'no longer available','#modal');assert.equal(await head.locator('#modal [data-act=copy-csv]').count(),0);await head.unroute('**/file?copy=true');await shut(head);
 });
 await check('MD-09, MD-11 report files follow the applied dates and filters; unapplied edits are asked about first',async()=>{
  const now=new Date(Date.now()-60000+19800000).toISOString().slice(0,16);let t=await api(admin,'GET','/tickets/DEMO-800');await api(admin,'POST','/tickets/DEMO-800/work',{version:t.version,start:true});t=await api(admin,'GET','/tickets/DEMO-800');const form=await api(admin,'GET','/tickets/DEMO-800/forms/questions'),kid=form.choices.categories.find(c=>c.parentId&&c.queryTypeId==='QUE-2');
  await api(admin,'POST','/tickets/DEMO-800/questions',{version:t.version,questions:[{queryTypeId:kid.queryTypeId,mainCategoryId:kid.parentId,childCategoryId:kid.id,productIds:[],text:'=1+1 is text',status:'Answered',ownerId:'',dueAt:''}],proof:{channel:'Email',at:now,reference:'MAIL-1'}});
  await open(admin,'/insights');await has(admin,'Top 10 complaints');const stat=async(p,l)=>Number(await p.locator('.stat',{hasText:l}).first().locator('strong').innerText());let f=await take(admin,()=>admin.click('[data-act=insight-export]'));assert.equal(f.rows.length,await stat(admin,'Tickets created'));assert.equal(f.name,'insights-created-cohort.csv');await shut(admin);
  if(await stat(admin,'Missed in selected period')){f=await take(admin,()=>admin.click('[data-act=report-export]'));assert.equal(f.rows.length,await stat(admin,'Missed in selected period'));await shut(admin);}
  await open(admin,'/insights?view=questions');await has(admin,'Matching questions');f=await take(admin,()=>admin.click('[data-voc-export=questions]'));assert.equal(f.rows.length,await stat(admin,'Questions'));assert(!f.rows.some(r=>r.question_text.startsWith('=')));await shut(admin);await take(admin,()=>admin.click('[data-voc-export=summary]'));await shut(admin);
  await admin.locator('[data-voc-group=topics]').first().click();await admin.waitForSelector('[data-voc-export=selection]');await take(admin,()=>admin.click('[data-voc-export=selection]'));await shut(admin);await admin.click('[data-voc-mode="7 / 30 / 60 days"]');await admin.waitForSelector('[data-voc-export=rankings]');f=await take(admin,()=>admin.click('[data-voc-export=rankings]'));assert(f.name.startsWith('voc-top-enquiries-through-'));await shut(admin);
  await admin.fill('#voc-search','edited');await admin.click('[data-voc-export=questions]');await has(admin,'Apply your changes before downloading.','#voc-error');assert.equal(await admin.locator('#modal[open]').count(),0);
 });
 await check('MD-11 a manager’s waiting link stops as soon as their download markets change',async()=>{
  await open(manager);await has(manager,'Download scope · United Kingdom');const f=await take(manager,()=>manager.click('#export-form [type=submit]'));assert(f.rows.every(r=>r.country==='United Kingdom'));const address=DESK+await manager.getAttribute('#modal .download-link','href');
  const u=(await api(admin,'GET','/admin/users')).users.find(x=>x.id==='U4');assert.equal((await api(admin,'PUT','/admin/users/U4/download-markets',{markets:['France'],revision:u.revision})).status,200);
  await manager.click('#modal .download-link');await has(manager,'Access has changed. Run a new authorised export.','#modal');await has(manager,'no longer available','#modal');await shot(manager,'link-stopped');await shut(manager);const direct=await manager.evaluate(async u=>(await fetch(u)).status,address);assert.equal(direct,403);
  await manager.reload();await has(manager,'Download scope · United Kingdom, France');assert.equal(await manager.locator('#main tbody .download-link').count(),0);const again=await take(manager,()=>manager.click('#export-form [type=submit]'));assert(new Set(again.rows.map(r=>r.country)).has('France'));await shut(manager);
  const v=(await api(admin,'GET','/admin/users')).users.find(x=>x.id==='U4');await api(admin,'PUT','/admin/users/U4/download-markets',{markets:[],revision:v.revision});
 });
 await check('a lost connection leaves the form as it was, and the next press works',async()=>{
  await open(head);await has(head,'Choose a dataset');await head.fill('#q','leak');head.expectDrop=true;await head.route('**/v1/exports/datasets',r=>r.abort());await head.click('#export-form [type=submit]');await has(head,'The desk could not be reached.','body');assert.equal(await head.inputValue('#q'),'leak');await head.unroute('**/v1/exports/datasets');await take(head,()=>head.click('#export-form [type=submit]'));await shut(head);
 });
 await check('Exports fits 390 and 320 pixels and works by keyboard alone',async()=>{
  for(const width of [390,320]){const p=await signIn('U5',{width,height:844,touch:true});await open(p);await has(p,'Your downloads');await noOverflow(p);await p.focus('#q');await p.keyboard.press('Enter');await p.waitForSelector('#modal[open]');await noOverflow(p);await shot(p,'ready-'+width);await p.keyboard.press('Escape');await p.waitForFunction(()=>!document.querySelector('#modal[open]'));}
 });
});
