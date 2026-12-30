// M15 Connections: mailbox and provider rehearsals, store outages and history, order lookup and links, roles and small screens.
const {suite,assert,noOverflow,DESK}=require('./harness.cjs');
suite('connections',async({signIn,check,shot})=>{
 let made='';
 const [admin,cs,uk,finance]=await Promise.all([signIn('U1'),signIn('U2'),signIn('U4'),signIn('U7')]);
 const text=(p,s='#main')=>p.locator(s).innerText();
 const has=(p,t,s='#modal')=>p.waitForFunction(([t,s])=>document.querySelector(s)?.innerText.includes(t),[t,s]);
 const toast=(p,t)=>p.waitForFunction(s=>document.querySelector('#toast.show')?.textContent.includes(s),t);
 const refused=(p,t)=>p.waitForFunction(s=>document.querySelector('#form-error')?.textContent.includes(s),t);
 const save=p=>p.click('#edit-form [type=submit]');
 const page=async p=>{await p.goto(DESK+'/connections');await p.waitForSelector('.v7-connection-grid');};
 const shop=(p,name)=>p.locator('.v7-connection-grid .card',{hasText:name});
 const store=async(p,name,action,then)=>{await shop(p,name).locator(`[data-act=${action}]`).click();await p.waitForFunction(([n,t])=>[...document.querySelectorAll('.v7-connection-grid .card')].find(c=>c.innerText.includes(n))?.innerText.includes(t),[name,then]);};
 const mailbox=async(p,id)=>{await page(p);await p.click(`[data-act=setup-gmail][data-arg=${id}]`);await p.waitForSelector('.v7-steps');};
 const step=async(p,name,fill,state)=>{await p.click('#modal [data-act=setup-gmail-'+name+']');await p.waitForSelector('#edit-form');await fill();await save(p);await p.waitForSelector('.v7-steps');await has(p,state,'#modal .fact-list');};
 const agree=p=>()=>p.check('[name=confirmed]');
 const finish=async(p,history='2026-12-01')=>{await step(p,'auth',agree(p),'Account confirmed');await step(p,'route',()=>p.fill('#historyStart',history),'Routing saved');await step(p,'test',()=>p.selectOption('#result','Pass all checks'),'Test passed');await step(p,'finish',agree(p),'Demo ready');};
 const ticket=async(p,id)=>{await p.goto(DESK+'/tickets/'+id);await p.waitForSelector('.v7-context');};
 const search=async(p,q,market)=>{await p.waitForSelector('#v7-shop-search');if(q!==undefined)await p.fill('#v7-shop-query',q);if(market)await p.selectOption('#v7-shop-market',market);const answer=p.waitForResponse(r=>r.url().includes('/v1/shopify/orders?'));await p.click('#v7-shop-search [type=submit]');await answer;await p.waitForFunction(()=>document.querySelector('#v7-shop-results table')&&!/Searching/.test(document.querySelector('#v7-shop-search').innerText));};
 const orders=p=>p.locator('#v7-shop-results tr[data-order]').evaluateAll(r=>r.map(x=>x.dataset.order));
 const sample=async(p,market)=>{await p.goto(DESK+'/inbox');await p.click('[data-act=v7-sample]');await p.waitForSelector('#mailboxId');await p.selectOption('#mailboxId',market);await save(p);};

 await check('the page names three separate stores, says nothing is live, and is kept to integration managers',async()=>{
  await page(admin);const seen=await text(admin);
  for(const t of ['support@phoenixwaterfilters.co.uk','hello@phoenixwaterfilters.com','soutien@phoenixwaterfilters.fr','RAMA domestic excluded','no live connections','Gmail onboarding · three separate accounts','AI provider setup · no model calls','CloudTalk calls','Integration activity'])assert(seen.includes(t),t);
  assert.equal(await admin.locator('input[type=password],input[name*=key i],input[name*=token i],input[name*=secret i]').count(),0);await shot(admin,'connections');
  for(const p of [cs,uk,finance]){await p.goto(DESK+'/connections');await p.waitForSelector('.callout.warn');assert((await text(p)).includes('separate integration-management permission'));assert.equal(await p.locator('[data-act^=setup-],[data-act^=v7-shop]').count(),0);assert.equal(await p.locator('[data-nav=connections]').count(),0);}
 });
 await check('the setup checklist and the plan open',async()=>{
  await page(admin);await shop(admin,'Phoenix France').locator('[data-act=v7-setup]').click();await has(admin,'Phoenix France · production setup');await has(admin,'secret store');await admin.click('#modal .modal-actions [data-act=close]');
  await admin.click('[data-act=v7-go]');await admin.waitForURL('**/v7-plan');
 });
 await check('C27 each mailbox is set up in four steps, and only then is it connected',async()=>{
  for(const id of ['uk','us','fr']){
   await mailbox(admin,id);assert.deepEqual(await admin.locator('#modal [data-act^=setup-gmail-]').evaluateAll(b=>b.map(x=>x.dataset.act)),['setup-gmail-auth']);
   await finish(admin);const seen=await text(admin,'#modal');assert(seen.includes('Connected')&&seen.includes('Gmail setup: finish'));
  }
  await shot(admin,'mailbox-ready');
 });
 await check('C27 a disconnected mailbox refuses new mail until its setup is finished again; the others go on',async()=>{
  await mailbox(admin,'uk');await step(admin,'disconnect',async()=>{},'Disconnected');
  await sample(cs,'uk');await refused(cs,'This mailbox is not connected');await sample(cs,'us');await toast(cs,'One email ticket created');
  await mailbox(admin,'uk');await step(admin,'auth',agree(admin),'Account confirmed');await sample(cs,'uk');await refused(cs,'This mailbox is not connected');
  await mailbox(admin,'uk');await step(admin,'route',async()=>{},'Routing saved');await step(admin,'test',()=>admin.selectOption('#result','Google access rejected'),'Test failed');await has(admin,'paused until checks pass');
  assert.equal(await admin.locator('#modal [data-act=setup-gmail-finish]').count(),0);
  await step(admin,'test',()=>admin.selectOption('#result','Pass all checks'),'Test passed');await step(admin,'finish',agree(admin),'Demo ready');await sample(cs,'uk');await toast(cs,'One email ticket created');
 });
 await check('a date ahead of today is stopped, and a setup changed elsewhere must be reopened',async()=>{
  await mailbox(admin,'fr');await admin.click('#modal [data-act=setup-gmail-route]');await admin.waitForSelector('#historyStart');const max=await admin.getAttribute('#historyStart','max');
  await admin.$eval('#historyStart',x=>x.removeAttribute('max'));await admin.fill('#historyStart',(Number(max.slice(0,4))+1)+max.slice(4));await save(admin);await refused(admin,'today or earlier');
  const other=await signIn('U1');await mailbox(other,'fr');await step(other,'pause',async()=>{},'Paused');await admin.fill('#historyStart',max);await save(admin);await refused(admin,'Setup changed. Reopen the latest setup');await other.context().close();
 });
 await check('AI provider preferences and checks are a rehearsal without a key',async()=>{
  await page(admin);assert.equal(await admin.locator('[data-act=setup-ai-test]').count(),0);await admin.click('[data-act=setup-ai]');await admin.waitForSelector('#provider');await admin.selectOption('#provider','Anthropic');await admin.selectOption('#modelPreset','Economy draft model (demo)');await admin.fill('#monthlyBudgetUSD','40.50');await save(admin);await toast(admin,'no model connected');
  await has(admin,'Preferences saved','#main');for(const [choice,state] of [['Credential rejected','Demo checks failed'],['Demo checks pass','Demo checks passed']]){await admin.click('[data-act=setup-ai-test]');await admin.waitForSelector('#result');await admin.selectOption('#result',choice);await save(admin);await toast(admin,'No model called');await has(admin,state,'#main');}
  await shot(admin,'provider');
 });
 await check('C35 #1001 is a different purchase in each store, and a UK manager sees only the UK one',async()=>{
  await page(admin);await store(admin,'Phoenix France','v7-shop-restore','Demo: Ready');
  await admin.goto(DESK+'/new');await admin.click('#main [data-act=v7-shopify]');await search(admin,'#1001');assert.deepEqual((await orders(admin)).sort(),['shopify-demo-fr-1001','shopify-demo-uk-1001','shopify-demo-us-1001']);await shot(admin,'three-stores');
  await uk.goto(DESK+'/new');await uk.click('#main [data-act=v7-shopify]');await search(uk,'#1001');assert.deepEqual(await orders(uk),['shopify-demo-uk-1001']);
  await uk.selectOption('#v7-shop-market','us');await uk.click('#v7-shop-search [type=submit]');await uk.waitForFunction(()=>document.querySelector('#modal .form-error')?.textContent.includes('outside your assigned market'));
 });
 await check('an outage and a short history are said, never shown as no purchase',async()=>{
  await page(admin);await store(admin,'Phoenix UK','v7-shop-outage','Demo: Unavailable');await cs.goto(DESK+'/new');await cs.click('#main [data-act=v7-shopify]');await search(cs,'maya.demo@example.com');assert.deepEqual(await orders(cs),[]);await has(cs,'Store lookup failed. Previously checked data may be stale.');await has(cs,'No match does not prove');
  await store(admin,'Phoenix UK','v7-shop-restore','Demo: Ready');await store(admin,'Phoenix UK','v7-shop-limited','Restore all demo history');await search(cs,'maya.demo@example.com');assert.deepEqual(await orders(cs),['shopify-demo-uk-1001']);await has(cs,'Last 60 days only');
  await store(admin,'Phoenix UK','v7-shop-all','Test 60-day access');await search(cs,'maya.demo@example.com');assert.deepEqual((await orders(cs)).sort(),['shopify-demo-uk-0900','shopify-demo-uk-1001']);
  await search(cs,'07700 900001');await has(cs,'We do not guess the country');await search(cs,'#1999');assert.deepEqual(await orders(cs),[]);await search(cs,'#1003');await has(cs,'Access limited','#v7-shop-results');await has(cs,'Guest / identity unavailable');
 });
 await check('an order starts a new query with its customer, history, number and product',async()=>{
  await cs.goto(DESK+'/new?fresh=1');await cs.fill('#intake-contact','maya.demo@example.com');await cs.waitForSelector('[data-act=intake-proceed]');await cs.click('#main [data-act=v7-shopify]');assert.equal(await cs.inputValue('#v7-shop-query'),'maya.demo@example.com');
  await search(cs,'#1002','uk');await cs.click('[data-act=v7-shop-order]');await cs.waitForSelector('#v7-line');await has(cs,'Existing CS customer: Oliver Reed');await cs.check('[name=identityConfirmed]');await cs.check('[name=productConfirmed]');await save(cs);await toast(cs,'Review past tickets first');
  await cs.waitForFunction(()=>document.querySelector('#intake-contact')?.value==='oliver.demo@example.com');await cs.click('[data-act=intake-proceed]');await cs.waitForSelector('#new-form');assert.equal(await cs.inputValue('#order'),'#1002');assert.equal(await cs.inputValue('#productId'),'SKU-2');
  await cs.selectOption('#channel','Call');await cs.locator('.qe-quick button',{hasText:'Cartridge compatibility'}).click();assert.equal(await cs.inputValue('#productId'),'SKU-2');await cs.click('#new-form button[value=open]');await cs.waitForURL('**/tickets/**');made=cs.url().split('/').pop();
  // Another item of an order for the same customer: the size belongs to the product chosen before, not to this one.
  await cs.goto(DESK+'/new?fresh=1');await cs.fill('#intake-contact','maya.demo@example.com');await cs.click('[data-act=intake-proceed]');await cs.selectOption('#productId','SKU-1');assert.equal(await cs.inputValue('#capacity'),'8 litres');await cs.click('[data-act=intake-change]');
  await cs.click('#main [data-act=v7-shopify]');await search(cs,'#1001','uk');await cs.click('[data-act=v7-shop-order]');await cs.selectOption('#v7-line',{index:1});await cs.check('[name=identityConfirmed]');await cs.check('[name=productConfirmed]');await save(cs);await cs.click('[data-act=intake-proceed]');await cs.waitForSelector('#new-form');
  assert.deepEqual([await cs.inputValue('#productId'),await cs.inputValue('#capacity')],['SKU-4','Not applicable']);
  await cs.goto(DESK+'/new?fresh=1');await cs.waitForFunction(()=>document.querySelector('#intake-contact')?.value==='');await cs.click('#main [data-act=v7-shopify]');await search(cs,'camille.demo@example.com');await cs.click('[data-act=v7-shop-order]');await has(cs,'No established CS identity link');assert.equal(await cs.locator('#edit-form [type=checkbox]').count(),0);await save(cs);await cs.waitForSelector('#modal',{state:'hidden'});
 });
 await check('a ticket links its order once, only the right market fits, and the ticket shows it',async()=>{
  await ticket(cs,'DEMO-803');await cs.click('[data-act=v7-shopify]');await cs.waitForSelector('#v7-shop-query');assert((await cs.inputValue('#v7-shop-query')).includes('@example.com'));
  await search(cs,'#1001');await cs.click('[data-act=v7-shop-order][data-arg="shopify-demo-uk-1001"]');await cs.waitForSelector('#v7-line');await cs.check('[name=identityConfirmed]');await cs.check('[name=productConfirmed]');await save(cs);await refused(cs,'The order store does not match this ticket brand and market.');
 });
 await check('Finance may look up an order but not link it',async()=>{
  await ticket(finance,'DEMO-104');await finance.click('[data-act=v7-shopify]');await search(finance,'#1001','uk');await finance.click('[data-act=v7-shop-order]');await finance.waitForSelector('#v7-line');const why=finance.locator('[name=reason]');if(await why.count())await why.fill('Check');await finance.check('[name=identityConfirmed]');await finance.check('[name=productConfirmed]');await save(finance);await refused(finance,'This role cannot attach an order to this ticket.');
 });
 await check('an outage makes a linked order historical, and the conversation offers the lookup',async()=>{
  assert(made);await ticket(cs,made);await cs.click('[data-act=v7-shopify]');await search(cs,'#1002','uk');await cs.click('[data-act=v7-shop-order]');await cs.waitForSelector('#v7-line');await cs.check('[name=identityConfirmed]');await cs.check('[name=productConfirmed]');await save(cs);await toast(cs,'Shopify source linked');await has(cs,'Order linked (demo)','#main');await shot(cs,'linked');
  const linked=await cs.evaluate(async id=>{const r=await fetch('/v1/tickets/'+id);const t=await r.json();return t.context.find(c=>c[0]==='Shopify context');},made);
  assert.equal(linked[1],'Order linked (demo)');await page(admin);await store(admin,'Phoenix UK','v7-shop-outage','Demo: Unavailable');await ticket(cs,made);await has(cs,'historical only','#main');await page(admin);await store(admin,'Phoenix UK','v7-shop-restore','Demo: Ready');await ticket(cs,made);await has(cs,'Order linked (demo)','#main');
  await cs.goto(DESK+'/inbox');await cs.locator('#main [data-act=v7-conversation]').first().click();await cs.waitForSelector('#modal [data-act=v7-shopify]');await cs.click('#modal [data-act=v7-shopify]');await search(cs);
 });
 await check('calls can be set up from here, and every change is in the activity list',async()=>{
  await page(admin);const seen=await text(admin);assert(seen.includes('Shopify demo refresh')&&seen.includes('Mapped agent: Rithika'));await admin.click('#main [data-act=ct-setup]');await admin.waitForSelector('#agentUserId');await admin.keyboard.press('Escape');await admin.click('#main [data-act=ct-go]');await admin.waitForURL('**/calls');
 });
 await check('one double click records one store check',async()=>{
  await page(admin);const count=()=>admin.evaluate(async()=>{const r=await fetch('/v1/connections');return (await r.json()).activity[0].at;});const before=await count();await shop(admin,'Phoenix USA').locator('[data-act=v7-shop-restore]').dblclick();await admin.waitForTimeout(600);const now=await count();assert.notEqual(before,now);
 });
 await check('phones, tablets and the keyboard',async()=>{
  for(const width of [360,390,768,1024]){
   const p=await signIn('U1',{width,height:800,touch:width<700});await page(p);await noOverflow(p);if(width===390)await shot(p,'connections-390');await p.locator('[data-act=setup-gmail]').first().focus();await p.keyboard.press('Enter');await p.waitForSelector('.v7-steps');await noOverflow(p);assert.equal(await p.evaluate(()=>{const b=document.querySelector('#modal .modal-body');return b.scrollWidth>b.clientWidth+1;}),false,'The setup is cut off at '+width);await p.keyboard.press('Escape');
   await ticket(p,'DEMO-104');await p.click('[data-act=v7-shopify]');await search(p,'#1001','all');await noOverflow(p);if(width===390)await shot(p,'orders-390');await p.context().close();
  }
 });
});
