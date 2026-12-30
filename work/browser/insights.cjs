// M12 Insights: both reports, drill-downs, dates and filters carried between them, exact ticket search, missed follow-ups, roles and small screens.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('insights',async({signIn,check,shot})=>{
 const [admin,cs,head]=await Promise.all([signIn('U1'),signIn('U2'),signIn('U5')]);
 const text=(p,s='#main')=>p.locator(s).innerText(),flat=async(p,s)=>(await text(p,s)).replace(/\s+/g,' ');
 const has=(p,t,s='#main')=>p.waitForFunction(([t,s])=>(document.querySelector(s)?.innerText||'').replace(/\s+/g,' ').includes(t),[t,s]);
 const api=(p,method,path,body)=>p.evaluate(async([method,path,body])=>{const s=await(await fetch('/v1/session')).json(),r=await fetch('/v1'+path,{method,headers:{'content-type':'application/json','x-csrf-token':s.csrfToken||s.csrf||'','idempotency-key':crypto.randomUUID()},body:body&&JSON.stringify(body)});if(!r.ok)throw Error(path+' '+r.status+' '+await r.text());return r.json();},[method,path,body]);
 const open=async(p,q='')=>{await p.goto(DESK+'/insights'+q);await p.waitForSelector('[data-insight-view]');},questions=async(p,q='')=>{await open(p,'?view=questions'+q);await p.waitForSelector('#voc-dates');};
 const stat=(p,label)=>p.evaluate(label=>Number([...document.querySelectorAll('.stat')].find(s=>s.querySelector('label').textContent===label).querySelector('strong').textContent),label);
 const dates=p=>p.locator('.toolbar .badge.blue').first().innerText();

 await check('tickets: opens on the thirty days that ended yesterday with every figure labelled',async()=>{
  await cs.click('[data-nav=insights]');await has(cs,'Top 10 complaints · last 60 days');const seen=await flat(cs);
  for(const t of ['30 inclusive days','Tickets created','Resolved on time','Selected period · main category rollup','Selected period · child category breakdown','Resolution & friction','How category history is counted','Missed follow-ups'])assert(seen.includes(t),t);
  assert(!seen.includes('Today is partial'));assert(!seen.includes('Safety and quality'));await shot(cs,'tickets');
 });
 await check('a figure in a ranking opens exactly those tickets, and Back returns to the same report',async()=>{
  const more=cs.locator('.two-col [data-category-tickets]').first(),n=Number((await more.innerText()).match(/\d+/)[0]);await more.click();await cs.waitForURL('**/tickets?**');await has(cs,'Ticket creation date');
  await has(cs,n+' matching tickets');await cs.goBack();await has(cs,'Top 10 complaints');
 });
 await check('a main category narrows every ranking to its children and survives a refresh',async()=>{
  const main=cs.locator('.ranking-grid .card').first().locator('[data-category-drill]').first(),name=await main.innerText();await main.click();await has(cs,'Child categories for selected main category');assert((await dates(cs)).includes('7 inclusive days'));
  await cs.reload();await has(cs,'Child categories for selected main category');assert((await flat(cs,'#category-report-filters summary')).includes(name));
 });
 await check('Compare dates refuses a wrong or future period in the form, then compares the period before',async()=>{
  await cs.click('[data-act=date-range]');await cs.fill('#from','2026-12-20');await cs.fill('#to','2026-12-10');await cs.click('#edit-form [type=submit]');await has(cs,'The end date must be on or after the start date.','#form-error');
  await cs.fill('#to','2099-01-01');await cs.click('#edit-form [type=submit]');await has(cs,'Choose a date on or before today.','#form-error');await cs.fill('#from','2026-12-01');await cs.fill('#to','2026-12-07');await cs.click('#edit-form [type=submit]');
  await has(cs,'Compare 2026-11-24 to 2026-11-30');assert.equal(await cs.locator('#modal[open]').count(),0);
 });
 await check('MD-09 exact dates and shared filters move to Questions and back; Reset restores each default',async()=>{
  await cs.click('#ticket-period-reset');await has(cs,'30 inclusive days');await cs.click('#category-report-filters summary');await cs.selectOption('#category-insight-country','United Kingdom');await has(cs,'United Kingdom','#category-report-filters summary');
  await cs.click('[data-act=date-range]');await cs.fill('#from','2026-12-01');await cs.fill('#to','2026-12-07');await cs.click('#edit-form [type=submit]');await has(cs,'7 inclusive days');
  await cs.click('[data-insight-view=questions]');await cs.waitForSelector('#voc-dates');assert.deepEqual([await cs.inputValue('#voc-from'),await cs.inputValue('#voc-to')],['2026-12-01','2026-12-07']);assert((await flat(cs)).includes('United Kingdom'));
  await cs.click('[data-insight-view=tickets]');await has(cs,'2026-12-01 to 2026-12-07');await cs.click('#ticket-period-reset');await has(cs,'30 inclusive days');await cs.click('[data-insight-view=questions]');await has(cs,'Today is partial');
 });
 await check('before any question is recorded the page says so and never invents one',async()=>{
  await questions(cs);const seen=await flat(cs);assert(seen.includes('No questions captured in this demo session yet.'));assert.equal(await stat(cs,'Questions'),0);await shot(cs,'questions-empty');
 });
 const ids=['DEMO-800','DEMO-806'],now=new Date(Date.now()-60000+19800000).toISOString().slice(0,16);
 await check('three questions, two answered at once: 66.7% immediate and 33.3% pending',async()=>{
  for(const [i,id] of ids.entries()){
   let t=await api(admin,'GET','/tickets/'+id);await api(admin,'POST',`/tickets/${id}/work`,{version:t.version,start:true});t=await api(admin,'GET','/tickets/'+id);
   const f=await api(admin,'GET',`/tickets/${id}/forms/questions`),kids=f.choices.categories.filter(n=>n.parentId&&n.queryTypeId==='QUE-2').slice(0,3),products=f.choices.products.slice(0,2).map(x=>x.id);
   const q=(k,answered)=>({queryTypeId:k.queryTypeId,mainCategoryId:k.parentId,childCategoryId:k.id,productIds:products,text:'Synthetic question about '+k.name,status:answered?'Answered':'Follow-up',ownerId:answered?'':'U1',dueAt:answered?'':new Date(Date.now()+5*3600000+19800000).toISOString().slice(0,16)});
   await api(admin,'POST',`/tickets/${id}/questions`,{version:t.version,questions:i?[q(kids[0],true)]:[q(kids[0],true),q(kids[1],true),q(kids[2],false)],proof:{channel:'Email',at:now,reference:'MAIL-1'}});
  }
  await questions(cs,'&q=DEMO-800');assert.equal(await stat(cs,'Questions'),3);const seen=await flat(cs);assert(seen.includes('Immediate 2 · 66.7%'),seen.slice(0,600));assert(seen.includes('Follow-up pending 1 · 33.3%'));assert(seen.includes('Exact ticket only'));
 });
 await check('groups open their questions, focus moves to them, and unapplied edits are asked about first',async()=>{
  await questions(cs);assert.equal(await stat(cs,'Questions'),4);await shot(cs,'questions');const g=cs.locator('[data-voc-group=topics]').first(),name=await g.getAttribute('title');await g.click();await has(cs,'Clear selection');assert.equal(await cs.locator('#voc-matches h2').innerText(),name);
  await cs.waitForFunction(()=>document.activeElement.id==='voc-matches');await cs.fill('#voc-search','kettle');await cs.click('#voc-all');await has(cs,'Apply the edited search or dates before opening a result.','#voc-error');
  await cs.click('[data-voc-mode=Products]');await has(cs,'Most enquired products');await cs.waitForFunction(()=>new URLSearchParams(location.search).get('q')==='kettle');assert.equal(await stat(cs,'Questions'),0);await cs.click('#voc-clear');await has(cs,'Top 10 topics');assert.equal(await stat(cs,'Questions'),4);
 });
 await check('products compared, topics asked together, and rolling windows each explain their unit',async()=>{
  await cs.click('[data-voc-mode=Products]');await has(cs,'Products compared');assert(await cs.locator('[data-voc-group=comparisons]').count()>0);await cs.click('[data-voc-mode="Asked together"]');await has(cs,'topic pairs in the same conversation');assert.equal(await cs.locator('[data-voc-group=together]').count(),3);
  await cs.click('[data-voc-mode="7 / 30 / 60 days"]');await has(cs,'These windows end today in IST');await cs.click('[data-voc-kind=complaints]');await has(cs,'No matching complaints.');await cs.click('[data-voc-kind=enquiries]');await cs.locator('[data-voc-group="enquiries:7"]').first().click();await has(cs,'Clear selection');await shot(cs,'windows');
 });
 await check('MD-10 a ticket number returns that ticket; linked tickets are offered and never widen another search',async()=>{
  await questions(cs);assert(await cs.isHidden('#voc-related'));await cs.fill('#voc-search','demo-806');await cs.waitForSelector('#voc-links');await cs.check('#voc-links');await cs.click('#voc-dates [type=submit]');await has(cs,'Including linked tickets');
  await cs.fill('#voc-search','DEMO-800');assert(!await cs.isChecked('#voc-links'));await cs.keyboard.press('Enter');await has(cs,'Exact ticket only');assert.equal(await stat(cs,'Questions'),3);await cs.fill('#voc-search','Synthetic question');assert(await cs.isHidden('#voc-related'));await cs.keyboard.press('Enter');await cs.waitForFunction(()=>new URLSearchParams(location.search).get('q')==='Synthetic question');await cs.waitForFunction(()=>[...document.querySelectorAll('.stat')].some(x=>x.innerText.startsWith('Questions')&&x.querySelector('strong').textContent==='4'));
 });
 await check('wrong dates stay in the form with a reason; a status filter counts only those answers',async()=>{
  await cs.fill('#voc-from','2026-12-20');await cs.fill('#voc-to','2026-12-10');await cs.locator('#voc-dates [type=submit]').click();await has(cs,'The end date must be on or after the start date.','#voc-error');assert.equal(await cs.inputValue('#voc-to'),'2026-12-10');
  await cs.click('#voc-clear');await has(cs,'Today is partial');await cs.click('#voc-filters summary');await cs.selectOption('#voc-status','Follow-up');await cs.waitForFunction(()=>location.search.includes('status=Follow-up'));await has(cs,'1 distinct ticket');assert.equal(await stat(cs,'Questions'),1);
  await cs.click('[data-insight-view=tickets]');await has(cs,'Question search and answer status apply in Questions only.');
 });
 await check('missed follow-ups open the same list with the same filters, and managers see the safety summary',async()=>{
  await open(head);await has(head,'Safety and quality · manager review');await head.selectOption('#report-source','ticket');await head.waitForFunction(()=>location.search.includes('source=ticket'));const n=await stat(head,'Missed in selected period');
  await head.click('[data-act=task-view][data-arg="Missed in period"]');await head.waitForURL('**/tasks?**');await has(head,'First missed deadline');await has(head,n+' matching tasks');
 });
 const slow=async(p,ms)=>{await p.unroute('**/v1/insights/**').catch(()=>{});if(ms)await p.route('**/v1/insights/**',async r=>{await new Promise(d=>setTimeout(d,ms));await r.continue().catch(()=>{});});};
 await check('a second choice made before the first has loaded keeps both, and old figures cannot be opened meanwhile',async()=>{
  await open(cs);await has(cs,'Top 10 complaints');await cs.click('#ticket-period-reset');await has(cs,'30 inclusive days');if(!await cs.locator('#category-report-filters[open]').count())await cs.click('#category-report-filters summary');await slow(cs,900);
  await cs.selectOption('#category-insight-country','France');await has(cs,'Updating…');assert(await cs.locator('.report-figures[inert]').count()>0);await cs.selectOption('#category-insight-channel','Email');assert.equal(await cs.inputValue('#category-insight-country'),'France');
  await cs.click('[data-act=date-range]');await cs.fill('#from','2026-12-01');await cs.fill('#to','2026-12-20');await cs.click('#edit-form [type=submit]');await has(cs,'20 inclusive days');await cs.waitForFunction(()=>!document.querySelector('.report-figures[inert]'));await slow(cs);
  assert.deepEqual([await cs.inputValue('#category-insight-country'),await cs.inputValue('#category-insight-channel')],['France','Email']);const n=await stat(cs,'Tickets created'),r=await api(cs,'GET','/insights/tickets?from=2026-12-01&to=2026-12-20&country=France&channel=Email');assert.equal(n,r.metrics.tickets);await cs.click('#ticket-period-reset');await has(cs,'30 inclusive days');
 });
 await check('a category that moved leaves the filter with a notice, and the next ranking still opens exactly its own questions',async()=>{
  const list=await api(admin,'GET','/insights/questions'),topic=list.groups.topics[0],gone='child-that-moved';await questions(cs,'&childId='+gone);await has(cs,'The category list changed.');
  await cs.locator(`[data-voc-group=topics][data-id="${topic.id}"]`).click();await has(cs,'Clear selection');await cs.waitForFunction(n=>document.querySelector('#voc-matches h2')?.textContent===n,topic.name);assert((await flat(cs,'#voc-matches')).includes(topic.questions+(topic.questions===1?' question':' questions')));
 });
 await check('Reset also drops what was typed but never applied, and the keyboard stays on the pressed control',async()=>{
  await questions(cs);await cs.click('#voc-clear');await cs.waitForFunction(()=>!document.querySelector('.report-figures[inert]'));const from=await cs.inputValue('#voc-from');await cs.fill('#voc-search','half typed');await cs.fill('#voc-from','2026-12-02');await cs.click('[data-voc-mode=Products]');await cs.waitForFunction(()=>location.search.includes('q=half'));await cs.click('#voc-clear');await cs.waitForFunction(()=>!location.search.includes('q='));
  await cs.fill('#voc-search','again');await cs.fill('#voc-from','2026-12-03');await cs.click('#voc-clear');await cs.waitForFunction(()=>document.querySelector('#voc-search').value==='');assert.equal(await cs.inputValue('#voc-from'),from);
  await cs.route('**/v1/insights/questions?*',async r=>{await new Promise(d=>setTimeout(d,400));await r.continue().catch(()=>{});});
  await cs.focus('[data-voc-mode="Asked together"]');await cs.keyboard.press('Enter');await cs.waitForSelector('.report-figures[inert]');await cs.waitForSelector('.report-figures:not([inert])');await cs.waitForFunction(()=>document.activeElement?.dataset.vocMode==='Asked together');await cs.unroute('**/v1/insights/questions?*');await cs.click('[data-voc-mode=Topics]');
 });
 await check('a report that could not be read never traps the person: the other report opens and Try again works',async()=>{
  await cs.route('**/v1/insights/questions?**',r=>r.fulfill({status:503,contentType:'application/json',body:'{"error":{"code":"unavailable","message":"The desk cannot reach its database."}}'}));await questions(cs).catch(()=>{});
  await has(cs,'The desk cannot reach its database.');await cs.unroute('**/v1/insights/questions?**');await cs.click('[data-act=insights-again]');await cs.waitForSelector('#voc-dates');
  await cs.goto(DESK+'/insights?view=questions&from=2026-12-20&to=2026-12-01');await cs.waitForSelector('[data-act=voc-clear]');await cs.click('[data-insight-view=tickets]');await has(cs,'30 inclusive days');await questions(cs,'&page=abc');
 },{breaks:true});
 await check('the menu returns to the same address, and focus stays on the chosen report and its figures',async()=>{
  await open(cs,'?from=2026-12-01&to=2026-12-07');await has(cs,'7 inclusive days');await cs.click('[data-nav=tasks]');await cs.click('[data-nav=insights]');await cs.waitForURL('**/insights?**from=2026-12-01**');await cs.reload();await has(cs,'7 inclusive days');
  await cs.focus('[data-insight-view=questions]');await cs.keyboard.press('Enter');await cs.waitForSelector('#voc-dates');await cs.waitForFunction(()=>document.activeElement.dataset.insightView==='questions');await cs.click('[data-insight-view=tickets]');await has(cs,'7 inclusive days');await cs.click('#ticket-period-reset');await has(cs,'30 inclusive days');
  await cs.locator('.two-col [data-category-drill]').first().press('Enter');await cs.waitForFunction(()=>document.activeElement.classList.contains('report-figures'));
 });
 await check('a choice that no longer exists is named instead of hidden, and the earliest years are answered',async()=>{
  await open(cs,'?productId=GONE&source=gone');await has(cs,'Removed from the list','#category-report-filters summary');assert.equal(await cs.inputValue('#report-source'),'gone');for(const from of ['1000-01-01','1500-01-01'])for(const path of ['/insights/tickets','/insights/questions'])assert((await api(cs,'GET',`${path}?from=${from}&to=2026-12-01`)).metrics,path);
 });
 await check('Logistics and Finance keep their permitted view; a person without the grant is told why',async()=>{
  for(const id of ['U6','U7']){const p=await signIn(id),item=await p.locator('[data-nav=insights]').count();await p.goto(DESK+'/insights');await p.waitForSelector('#main h1');const seen=await text(p);assert(item?seen.includes('Voice of the Customer'):seen.includes('not available for your current role'),id);await p.context().close();}
 });
 await check('both reports fit 390 and 320 pixels, and every control has a name',async()=>{
  for(const width of [390,320]){const p=await signIn('U5',{width,height:844,touch:true});await open(p);await has(p,'Missed follow-ups');await p.click('#category-report-filters summary');await noOverflow(p);await shot(p,'tickets-'+width);await questions(p);await has(p,'Matching questions');await noOverflow(p);await shot(p,'questions-'+width);
   const unnamed=await p.evaluate(()=>[...document.querySelectorAll('#main button,#main select,#main input')].filter(e=>e.offsetParent&&!(e.innerText||e.getAttribute('aria-label')||e.labels?.length)).map(e=>e.outerHTML.slice(0,120)));assert.deepEqual(unnamed,[]);await p.context().close();}
 });
});
