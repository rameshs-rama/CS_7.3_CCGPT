// M17 Developer tools and M18 Version 7.4 plan: totals without records, a plan that changes nothing, and the demonstration's sample journeys.
const {suite,assert,noOverflow,DESK,DEMO}=require('./harness.cjs');
suite('developer',async({open,signIn,check,shot})=>{
 const [dev,admin,cs]=await Promise.all([signIn('U-DEVELOPER'),signIn('U1'),signIn('U2')]);
 const flat=async(p,s='#main')=>(await p.locator(s).innerText()).replace(/\s+/g,' ');
 const has=(p,t,s='#main')=>p.waitForFunction(([t,s])=>(document.querySelector(s)?.innerText||'').replace(/\s+/g,' ').includes(t),[t,s]);
 const total=(p,name)=>p.evaluate(n=>Number([...document.querySelectorAll('td')].find(c=>c.textContent===n)?.nextElementSibling.textContent),name);

 await check('a developer starts on Developer tools with four screens and no customer search',async()=>{
  await has(dev,'Aggregate demo records');assert(dev.url().endsWith('/developer-tools'));assert.deepEqual(await dev.locator('.nav-item').evaluateAll(b=>b.map(x=>x.dataset.nav)),['knowledge','developer-tools','v7-plan','profile']);assert(await dev.isDisabled('#global-search'));assert.equal(await dev.locator('#reminders,[data-act=reminders]').count(),0);
  const text=await flat(dev);for(const t of ['Version 7.4 · revision 18','PostgreSQL on this computer','Live provider calls Disabled','Gmail Not connected','CloudTalk Not connected','Background worker Ready','Developer access'])assert(text.includes(t),t);assert.equal(await total(dev,'Tickets'),68);assert(!/@example|CUS-|DEMO-/.test(text));await shot(dev,'tools');
 });
 await check('QA17: a new sample email raises the total to 69 while nothing of it is shown',async()=>{
  await cs.click('[data-nav=inbox]');await cs.click('[data-act=v7-sample]');await cs.waitForSelector('#scenario');await cs.click('#edit-form [type=submit]');await cs.waitForFunction(()=>!document.querySelector('#modal[open] #scenario'));
  await dev.click('[data-act=developer-again]');await dev.waitForFunction(()=>[...document.querySelectorAll('td')].find(c=>c.textContent==='Tickets')?.nextElementSibling.textContent==='69');assert(!/@example|DEMO-/.test(await flat(dev)));
 });
 await check('A02, QA18: the plan opens for everyone, changes nothing, and its inbox button respects each role',async()=>{
  for(const p of [dev,cs,admin]){await p.click('[data-nav=v7-plan]');await has(p,'Version 7.4 · evaluation and delivery plan');}
  const text=await flat(dev);for(const t of ['Changes in Version 7.4','Approved controls in this demo','Recommendation','Agent journey','Production sequence','Confirmed sources and decisions still needed','API evidence and limits','Verification and limits','revision 18'])assert(text.includes(t),t);await shot(dev,'plan');
  assert(await dev.locator('#main a').evaluateAll(l=>l.length>7&&l.every(a=>a.target==='_blank'&&a.rel.includes('noopener')&&a.href.startsWith('https://'))));
  await dev.click('[data-act=v7-go]');await has(dev,'Your current role does not have this permission. Permission needed');await has(dev,'not available for your current role');assert(!/@example/.test(await flat(dev)));await cs.click('[data-act=v7-go]');await has(cs,'Country mailboxes keep the reply address correct.');
  await dev.click('[data-nav=developer-tools]');await has(dev,'Aggregate demo records');await dev.click('[data-act=developer-again]');assert.equal(await total(dev,'Tickets'),69);
 });
 await check('Developer tools stays closed to other roles, in the menu and by address; Super Admin may open it',async()=>{
  await admin.click('[data-nav=developer-tools]');await has(admin,'Aggregate demo records');
  for(const id of ['U2','U4','U5','U6','U7']){const p=await signIn(id);assert.equal(await p.locator('[data-nav=developer-tools]').count(),0,id);await p.goto(DESK+'/developer-tools');await has(p,'does not have permission');assert.equal(await p.locator('td').count(),0);await p.context().close();}
 });
 await check('a developer who types a customer address sees the restriction, never a record',async()=>{
  for(const path of ['inbox','tickets','tickets/DEMO-804','customers/CUS-104','calls','tasks','requests','logistics','logistics/refunds','reviews','insights','ai-insights','exports','connections','automation','users','resets','masters/categories','dashboard','new','nowhere']){
   await dev.goto(DESK+'/'+path);await dev.waitForSelector('#main h1');await dev.waitForTimeout(120);const text=await flat(dev);assert(/not available for your current role|permission|Super Admin|administrator|Page not found/i.test(text),path+': '+text.slice(0,160));assert(!/@example|Maya|CUS-104/.test(text),path);}
 });
 await check('a check that fails says so and keeps the last figures',async()=>{
  await dev.goto(DESK+'/developer-tools');await has(dev,'Aggregate demo records');await dev.route('**/v1/developer',r=>r.fulfill({status:503,contentType:'application/json',body:'{"error":{"code":"unavailable","message":"The database is not answering."}}'}));await dev.click('[data-act=developer-again]');await has(dev,'The database is not answering. The figures below are from the last successful check.');assert.equal(await total(dev,'Tickets'),69);await dev.unroute('**/v1/developer');await dev.click('[data-act=developer-again]');await dev.waitForFunction(()=>!document.querySelector('.callout.error'));
 },{breaks:true});
 await check('both screens fit 390 and 320 pixels',async()=>{
  for(const width of [390,320]){const p=await signIn('U-DEVELOPER',{width,height:844,touch:true});await has(p,'Aggregate demo records');await noOverflow(p);await shot(p,'tools-'+width);await p.goto(DESK+'/v7-plan');await has(p,'Production sequence');await noOverflow(p);await shot(p,'plan-'+width);}
 });
 await check('Sample journeys: the signed-in desk has none; in the demonstration each shortcut opens its named sample in its role',async()=>{
  assert.equal(await cs.locator('[data-act=help]').count(),0);if(!process.env.PHOENIX_DEMO)return 'demonstration part not run: no demo desk given';
  const p=await open(DEMO+'/');await p.waitForSelector('.top-help');
  for(const [act,arg,who,title] of [['journey-approval','AR-208','Naveen','AR-208'],['journey-return','RET-104','Logistics','DEMO-104'],['journey-return','RET-611','Logistics','DEMO-611'],['journey-refund','RF-410','Finance','RF-410']]){
   await p.click('.top-help');await p.waitForSelector('#modal[open] .callout.good');if(arg==='AR-208')await shot(p,'journeys');await p.click(`#modal [data-act="${act}"][data-arg="${arg}"]`);
   await p.waitForFunction(w=>(document.querySelector('.demo-role-summary')?.textContent||'').includes(w),who);await p.waitForFunction(t=>(document.querySelector('#modal[open]')?.innerText||'').includes(t),title);await p.keyboard.press('Escape');await p.waitForFunction(()=>!document.querySelector('#modal[open]'));
  }
  await p.reload();await p.waitForSelector('.top-help');await p.waitForTimeout(500);assert.equal(await p.locator('#modal[open]').count(),0);
  await p.click('.top-help');await p.click('#modal [data-act=customer]');await p.waitForURL('**/customers/CUS-104');await p.click('.top-help');await p.click('#modal [data-act=insights]');await p.waitForURL('**/insights**');assert((await p.locator('.demo-role-summary').textContent()).includes('Finance'));
  await p.click('.top-help');await p.click('#modal [data-act=journey-admin]');await p.waitForURL('**/users');await p.waitForFunction(()=>/Ramesh/.test(document.querySelector('.demo-role-summary')?.textContent||''));
 });
 await check('an unknown address says so to everyone, and does not blame the role',async()=>{
  for(const p of [dev,admin]){await p.goto(DESK+'/nowhere');await has(p,'There is no page at this address.');assert(!/current role/.test(await flat(p)));}
 });
 await check('an open Developer tools or Exports page does not keep an unattended desk signed in; opening it or pressing Check again does',async()=>{
  const sent=[];for(const p of [dev,admin])p.on('request',r=>{if(/\/v1\/(developer|exports)$/.test(r.url()))sent.push([new URL(r.url()).pathname.split('/').pop(),!!r.headers()['x-background']]);});
  await dev.clock.install();await dev.goto(DESK+'/developer-tools');await has(dev,'Aggregate demo records');await dev.clock.runFor(31000);await dev.waitForTimeout(400);await dev.click('[data-act=developer-again]');await dev.waitForTimeout(400);
  await admin.clock.install();await admin.goto(DESK+'/exports');await has(admin,'Your downloads');await admin.clock.runFor(61000);await admin.waitForTimeout(400);
  assert.deepEqual(sent,[['developer',false],['developer',true],['developer',false],['exports',false],['exports',true]]);
 });
 await check('the menu marks Master data for people without its shortcuts, and the shortcut for those with them',async()=>{
  const marked=p=>p.locator('[aria-current=page]').evaluateAll(x=>x.map(e=>e.dataset.nav));
  for(const [p,want] of [[cs,['masters','masters','masters']],[admin,['category-shortcut','category-shortcut','product-shortcut']]]){const seen=[];for(const path of ['masters','masters/categories','masters/products']){await p.goto(DESK+'/'+path);await p.waitForSelector('#main h1');await p.waitForSelector('[aria-current=page]');seen.push(...await marked(p));}assert.deepEqual(seen,want);}
 });
 await check('choosing the page already open returns to its top, also from the menu on a phone',async()=>{
  await cs.goto(DESK+'/tickets');await cs.waitForSelector('#main tbody tr');await cs.evaluate(()=>scrollTo(0,400));assert(await cs.evaluate(()=>scrollY)>100);await cs.click('[data-nav=tickets]');await cs.waitForFunction(()=>scrollY===0);
  const p=await signIn('U2',{width:390,height:844,touch:true});await p.waitForSelector('#main h1');await p.click('[data-act=menu]');await p.click('[data-nav=dashboard]');await p.waitForTimeout(300);assert.equal(await p.evaluate(()=>scrollY),0);await p.context().close();
 });
 await check('after a button leads to another page or a dialog closes without its opener, the keyboard carries on from the page',async()=>{
  await cs.goto(DESK+'/v7-plan');await cs.waitForSelector('[data-act=v7-go]');await cs.focus('[data-act=v7-go]');await cs.keyboard.press('Enter');await cs.waitForURL('**/inbox');await cs.waitForFunction(()=>document.activeElement.id==='main');
  if(!process.env.PHOENIX_DEMO)return 'demonstration part not run: no demo desk given';
  const p=await open(DEMO+'/');await p.waitForSelector('.top-help');await p.focus('.top-help');await p.keyboard.press('Enter');await p.focus('#modal [data-arg="RET-104"]');await p.keyboard.press('Enter');await p.waitForFunction(()=>(document.querySelector('#modal[open]')?.innerText||'').includes('DEMO-104'));await p.keyboard.press('Escape');await p.waitForFunction(()=>document.activeElement.id==='main');await p.context().close();
 });
 await check('on a slow line the last demo choice wins, and no dialog stays open under the next person',async()=>{
  if(!process.env.PHOENIX_DEMO)return 'not run: no demo desk given';
  const p=await open(DEMO+'/');await p.waitForSelector('.top-help');const who=w=>p.waitForFunction(w=>(document.querySelector('.demo-role-summary')?.textContent||'').includes(w),w),shut=()=>p.waitForFunction(()=>!document.querySelector('#modal[open]'));
  await p.route('**/v1/demo/session',async r=>{await new Promise(d=>{setTimeout(d,900);});await r.continue();});
  const step=async(act,arg)=>{await p.click('.top-help');await p.click(`#modal [data-act="${act}"][data-arg="${arg}"]`);},shows=t=>p.waitForFunction(t=>(document.querySelector('#modal[open]')?.innerText||'').includes(t),t);
  await step('journey-approval','AR-208');await p.selectOption('#demo-user','U7');await who('Finance');await p.waitForTimeout(1300);await shut();await who('Finance');
  await p.selectOption('#demo-user','U4');await who('Naveen');await p.click('[data-nav=requests]');await p.waitForSelector('#main [data-arg=AR-208]');await p.selectOption('#demo-user','U6');await p.locator('#main [data-arg=AR-208]').first().click();await who('Logistics');await p.waitForTimeout(500);await shut();
  await p.selectOption('#demo-user','U4');await who('Naveen');await p.selectOption('#demo-user','U6');await step('journey-approval','AR-208');await shows('AR-208');await p.waitForTimeout(1300);await who('Naveen');await shows('AR-208');await p.keyboard.press('Escape');
  await p.selectOption('#demo-user','U6');await who('Logistics');await step('journey-approval','AR-208');await step('journey-return','RET-104');await shows('DEMO-104');await p.waitForTimeout(1300);await who('Logistics');await shows('DEMO-104');await p.keyboard.press('Escape');
  await p.selectOption('#demo-user','U2');await who('Rithika');await step('journey-approval','AR-208');await step('journey-return','RET-104');await step('journey-refund','RF-410');await who('Finance');await shows('RF-410');await p.waitForTimeout(1300);await shows('RF-410');await p.context().close();
 });
});
