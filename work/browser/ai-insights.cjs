// M13 AI insights: recorded activity by store and period, late answers, and the download of exactly what is on screen.
const fs=require('node:fs');
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('ai-insights',async({signIn,check,shot})=>{
 const [head,cs]=await Promise.all([signIn('U5'),signIn('U2')]);
 const flat=async(p,s='#main')=>(await p.locator(s).innerText()).replace(/\s+/g,' ');
 const has=(p,t,s='#main')=>p.waitForFunction(([t,s])=>(document.querySelector(s)?.innerText||'').replace(/\s+/g,' ').includes(t),[t,s]);
 const api=(p,method,path,body)=>p.evaluate(async([method,path,body])=>{const s=await(await fetch('/v1/session')).json(),r=await fetch('/v1'+path,{method,headers:{'content-type':'application/json','x-csrf-token':s.csrfToken,'idempotency-key':crypto.randomUUID()},body:body&&JSON.stringify(body)});const x=await r.json();if(!r.ok)throw Error(path+' '+r.status+' '+JSON.stringify(x).slice(0,300));return x;},[method,path,body]);
 const stat=(p,label)=>p.evaluate(label=>Number([...document.querySelectorAll('.stat')].find(s=>s.querySelector('label').textContent===label).querySelector('strong').textContent),label),status=(p,t)=>has(p,t,'#activity-status');
 const open=async(q='')=>{await head.goto(DESK+'/ai-insights'+q);await head.waitForSelector('#activity-status');};
 const drafted=async(n,mailbox)=>{const e=await api(cs,'POST','/events/gmail',{mailboxId:mailbox,id:'ai-'+n,threadId:'ai-t-'+n,from:`trial${n}@example.com`,fromName:'Trial',subject:'Filter dimensions',text:'What are the dimensions of the 8 litre filter?'}),id=e.ticketId;let t=await api(cs,'GET','/tickets/'+id);await api(cs,'POST',`/tickets/${id}/work`,{version:t.version,start:true});
  const f=await api(cs,'GET',`/tickets/${id}/forms/questions`);await api(cs,'POST',`/tickets/${id}/questions`,{version:f.version,messageId:f.message.id,callId:'',proof:null,questions:f.suggested.map(q=>({...q,ownerId:f.choices.ownerId,dueAt:f.choices.dueAt}))});const c=await api(cs,'GET',`/tickets/${id}/ai-drafts`);return (await api(cs,'POST',`/tickets/${id}/ai-drafts`,{version:c.version,language:'English'})).id;};

 await check('before any action every figure is zero, and a download says there is nothing to export',async()=>{
  await head.click('[data-nav=ai-insights]');await status(head,'No activity for this selection.');assert.equal(await stat(head,'Drafts generated'),0);await head.click('[data-act=ai-report-export]');await has(head,'There are no matching rows to export.','body');assert.equal(await head.locator('#modal[open]').count(),0);assert((await flat(head)).includes('This mockup does not invent these measures.'));
 });
 await check('drafts are counted per store, and a store applies at once',async()=>{
  await drafted(1,'uk');await drafted(2,'uk');await drafted(3,'us');await open();await status(head,'Results ready');assert.equal(await stat(head,'Drafts generated'),3);await shot(head,'activity');
  await head.selectOption('#ai-store','us');await has(head,'First record – today IST','#activity-scope');await status(head,'Results ready');await head.waitForFunction(()=>location.search.includes('store=us'));await head.waitForFunction(()=>document.querySelectorAll('.report-figures [data-act=ticket]').length===1);assert.equal(await stat(head,'Drafts generated'),1);
 });
 await check('MD-08 a late answer for an earlier store is never shown, and downloading waits',async()=>{
  await open();await status(head,'Results ready');await head.route('**/v1/ai-insights?*',async r=>{await new Promise(d=>setTimeout(d,r.request().url().includes('store=uk')?1500:300));await r.continue().catch(()=>{});});
  await head.selectOption('#ai-store','uk');await status(head,'Refreshing the selection…');assert(await head.isDisabled('[data-act=ai-report-export]'));assert.equal(await head.locator('.report-figures[inert]').count(),1);await head.selectOption('#ai-store','fr');await status(head,'No activity for this selection.');
  await head.waitForTimeout(1600);assert.equal(await stat(head,'Drafts generated'),0);assert.equal(await head.inputValue('#ai-store'),'fr');await head.unroute('**/v1/ai-insights?*');
 });
 await check('dates wait for Apply; reversed dates keep the last results and explain',async()=>{
  await open();await status(head,'Results ready');await head.fill('#ai-from','2026-12-20');await status(head,'Apply valid dates before downloading.');assert(await head.isDisabled('[data-act=ai-report-export]'));await head.fill('#ai-to','2026-12-01');await head.click('#ai-report-form [type=submit]');await status(head,'Choose an end date on or after the start date.');assert(!head.url().includes('from='));
  await head.fill('#ai-to','2099-12-31');await head.click('#ai-report-form [type=submit]');await status(head,'Results ready');assert(head.url().includes('from=2026-12-20'));await head.click('[data-act=ai-report-reset]');await has(head,'First record – today IST');assert.equal(await head.inputValue('#ai-from'),'');
 });
 await check('a date typed halfway blocks the download, and Clear empties it',async()=>{
  await open();await status(head,'Results ready');await head.focus('#ai-from');await head.keyboard.type('12');await status(head,'Apply valid dates before downloading.');assert(await head.isDisabled('[data-act=ai-report-export]'));await head.click('[data-act=ai-report-reset]');await status(head,'Results ready');assert(await head.locator('#ai-from').evaluate(e=>!e.validity.badInput));assert(await head.isEnabled('[data-act=ai-report-export]'));
 });
 await check('the menu returns to the chosen store and dates; a store seen before waits for its fresh figures',async()=>{
  await open();await status(head,'Results ready');await head.selectOption('#ai-store','us');await head.waitForFunction(()=>location.search.includes('store=us'));await status(head,'Results ready');await head.click('[data-nav=tasks]');await head.click('[data-nav=ai-insights]');await head.waitForFunction(()=>location.search.includes('store=us'));await has(head,'Phoenix USA','#activity-scope');
  await head.route('**/v1/ai-insights?*',async r=>{await new Promise(d=>setTimeout(d,900));await r.continue().catch(()=>{});});await head.selectOption('#ai-store','all');await status(head,'Refreshing the selection…');assert(await head.isDisabled('[data-act=ai-report-export]'));await status(head,'Results ready');await head.unroute('**/v1/ai-insights?*');await head.click('[data-act=ai-report-reset]');
 });
 await check('the file holds the rows on screen; activity recorded since asks for a second look first',async()=>{
  await open('?store=uk');await status(head,'Results ready');await head.click('[data-act=ai-report-export]');await head.waitForSelector('#modal .download-link');const [d]=await Promise.all([head.waitForEvent('download'),head.click('#modal .download-link')]);assert.equal(d.suggestedFilename(),'ai-demo-activity.csv');assert.equal(fs.readFileSync(await d.path(),'utf8').trim().split('\r\n').length,3);await head.keyboard.press('Escape');
  await drafted(4,'uk');await head.click('[data-act=ai-report-export]');await has(head,'Activity changed. Review the updated report before downloading.','body');await head.waitForFunction(()=>document.querySelectorAll('.report-figures [data-act=ticket]').length===3);await status(head,'Results ready');await head.click('[data-act=ai-report-export]');await head.waitForSelector('#modal .download-link');assert((await flat(head,'#modal')).includes('3 rows'));await head.keyboard.press('Escape');
 });
 await check('a failed refresh shows no old figures, blocks the download and can be tried again',async()=>{
  await open();await status(head,'Results ready');await head.route('**/v1/ai-insights?*',r=>r.fulfill({status:503,contentType:'application/json',body:'{"error":{"code":"unavailable","message":"Try again shortly."}}'}));await head.selectOption('#ai-store','us');await head.waitForSelector('[data-act=ai-again]');assert.equal(await head.locator('.stat').count(),0);assert.equal(await head.locator('[data-act=ai-report-export]:enabled').count(),0);await head.unroute('**/v1/ai-insights?*');await head.click('[data-act=ai-again]');await status(head,'Results ready');
 },{breaks:true});
 await check('a one-market manager sees only their store; others are told why; it fits small screens',async()=>{
  for(const id of ['U4','U6','U7','U-DEVELOPER']){const p=await signIn(id),item=await p.locator('[data-nav=ai-insights]').count();await p.goto(DESK+'/ai-insights');await p.waitForSelector('#main h1');if(item){await p.waitForSelector('.stat');if(id==='U4'){assert.equal(await p.locator('#ai-store option').count(),1);assert((await flat(p,'#activity-scope')).startsWith('Phoenix UK · '));assert(!(await flat(p)).includes('All three stores'));}}else assert((await flat(p)).includes('not available for your current role'),id);}
  for(const width of [390,320]){const p=await signIn('U5',{width,height:844,touch:true});await p.goto(DESK+'/ai-insights');await status(p,'Results ready');await noOverflow(p);await shot(p,'activity-'+width);}
 });
});
